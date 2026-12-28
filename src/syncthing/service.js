/* =============================================================================================================
	SyncthingServiceController
================================================================================================================

	systemd service control - unit file management, enable/disable/start/stop
	and active/enabled detection for the syncthing service.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Gio from "gi://Gio";
import GLib from "gi://GLib";

import * as Utils from "../utils.js";
import { Signal, State } from "./items.js";
import { Error, ServiceState, CONNECTION_RETRY_DELAY } from "./http.js";

const LOG_PREFIX = "syncthing-indicator-service:";
const SYSTEMD_COMMAND = "systemctl";
const SYSTEMD_RETRIES = 3;
const SYSTEMD_RETRY_DELAY = 2000;

const Service = {
  NAME: "syncthing",
};

export class ServiceController {
  #active = false;
  #enabled = false;
  #userMode = true;
  #config;
  #extensionPath;
  #http;
  #manager;

  constructor(config, extensionPath, http, manager) {
    this.#config = config;
    this.#extensionPath = extensionPath;
    this.#http = http;
    this.#manager = manager;
  }

  get active() {
    return this.#active;
  }

  async enable() {
    await this.#writeUnit(true);
    await this.#command("enable");
    this.isEnabled();
  }

  async disable() {
    await this.#command("disable");
    this.isEnabled();
  }

  async start() {
    await this.#writeUnit();
    await this.#command("start");
    await Utils.sleep(CONNECTION_RETRY_DELAY);
    this.isActive();
  }

  async stop() {
    await this.#command("stop");
    this.isActive();
  }

  async #writeUnit(force = false) {
    const syncthingBinary = await this.#resolveBinary();
    let systemDConfigPath = GLib.get_user_config_dir() + "/systemd/user";
    let systemDConfigFile = Service.NAME + ".service";
    let systemDConfigFileTo = Gio.File.new_for_path(
      systemDConfigPath + "/" + systemDConfigFile,
    );
    if (force || !systemDConfigFileTo.query_exists(null)) {
      let systemDConfigFileFrom = Gio.File.new_for_path(
        this.#extensionPath + "/" + systemDConfigFile,
      );
      let systemdConfigDirectory = Gio.File.new_for_path(systemDConfigPath);
      if (!systemdConfigDirectory.query_exists(null)) {
        systemdConfigDirectory.make_directory_with_parents(null);
      }
      try {
        let [, template] = await new Promise((resolve, reject) => {
          systemDConfigFileFrom.load_contents_async(null, (file, result) => {
            try {
              resolve(file.load_contents_finish(result));
            } catch (error) {
              reject(error);
            }
          });
        });
        let content = new TextDecoder().decode(template);
        content = content.replace(
          /^ExecStart=.*$/m,
          "ExecStart=" +
            syncthingBinary +
            " serve --no-browser --no-restart --logflags=0",
        );
        let written = systemDConfigFileTo.replace_data(
          null,
          new TextEncoder().encode(content),
          Gio.FileCreateFlags.NONE,
          null,
          null,
        );
        if (written) {
          console.info(
            LOG_PREFIX,
            "systemd configuration file written to " +
              systemDConfigFileTo +
              " (ExecStart " +
              syncthingBinary +
              ")",
          );
        } else {
          console.debug(
            LOG_PREFIX,
            "couldn't write systemd configuration file to " +
              systemDConfigFileTo,
          );
        }
      } catch (error) {
        console.warn(
          LOG_PREFIX,
          "couldn't write systemd configuration file to " + systemDConfigFileTo,
          error.message,
        );
      }
    }
  }

  async isActive() {
    let active = false,
      error = false,
      command = "api";
    if (this.#config.useSystemD) {
      const command = await this.#command("is-active", this.#userMode);
      active = command == "active";
      error = command == "failed" || command == "error";
      if (error) {
        console.info(
          LOG_PREFIX,
          "systemd call failed, switching to API only mode",
        );
        this.#config.useSystemD = !error;
      }
    }
    if (!this.#config.useSystemD) {
      try {
        const result = await this.#http.call("GET", "/rest/system/ping");
        active = result["ping"] == "pong";
      } catch (pingError) {
        console.debug(
          LOG_PREFIX,
          "ping failed, service not reachable",
          pingError.message,
        );
        active = false;
      }
    }
    if (error) {
      console.error(LOG_PREFIX, Error.DAEMON, Service.NAME);
      this.#manager.emit(Signal.ERROR, { type: Error.DAEMON });
    }
    console.info(
      LOG_PREFIX,
      "service active",
      command,
      this.#userMode,
      this.#active,
    );
    if (active != this.#active) {
      this.#active = active;
      if (this.#userMode) {
        this.#manager.emit(
          Signal.SERVICE_CHANGE,
          active ? ServiceState.USER_ACTIVE : ServiceState.USER_STOPPED,
        );
      } else {
        this.#manager.emit(
          Signal.SERVICE_CHANGE,
          active ? ServiceState.SYSTEM_ACTIVE : ServiceState.SYSTEM_STOPPED,
        );
      }
      if (this.#manager.host)
        this.#manager.host.state = active ? State.IDLE : State.DISCONNECTED;
    }
    return active;
  }

  async isEnabled(user = true) {
    if (!this.#config.useSystemD)
      return (this.#userMode = this.#enabled = false);
    let command = await this.#command("is-enabled", user),
      enabled = command == "enabled";
    if (!enabled && user) {
      return await this.isEnabled(false);
    }
    console.debug(
      LOG_PREFIX,
      "service enabled",
      command,
      user,
      this.#userMode,
      this.#enabled,
    );
    if (enabled != this.#enabled) {
      this.#userMode = user;
      this.#enabled = enabled;
      if (this.#userMode) {
        this.#manager.emit(
          Signal.SERVICE_CHANGE,
          enabled ? ServiceState.USER_ENABLED : ServiceState.USER_DISABLED,
        );
      } else {
        this.#manager.emit(
          Signal.SERVICE_CHANGE,
          enabled ? ServiceState.SYSTEM_ENABLED : ServiceState.SYSTEM_DISABLED,
        );
      }
    }
    return enabled;
  }

  async #command(command, user = true) {
    let args = [SYSTEMD_COMMAND, command];
    if (user) {
      args.push(Service.NAME);
      args.push("--user");
    } else {
      args.push(Service.NAME + "@" + GLib.get_user_name());
    }
    let result;
    for (let i = 1; i <= SYSTEMD_RETRIES; i++) {
      console.debug(LOG_PREFIX, "calling systemd", user, args.toString());
      try {
        let proc = Gio.Subprocess.new(
          args,
          Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
        );
        const [stdout] = await proc.communicate_utf8_async(null, null);
        result = (stdout || "").trim();
        break;
      } catch (error) {
        result = "error";
        await Utils.sleep(SYSTEMD_RETRY_DELAY);
      }
    }
    return result;
  }

  async #resolveBinary() {
    try {
      let proc = Gio.Subprocess.new(
        ["which", "syncthing"],
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
      );
      const [stdout] = await proc.communicate_utf8_async(null, null);
      const path = (stdout || "").trim();
      if (path.length > 0) return path;
    } catch (error) {
      console.debug(LOG_PREFIX, "which syncthing failed", error.message);
    }
    const candidates = [
      GLib.get_bin_dir() + "/syncthing",
      "/usr/bin/syncthing",
      "/run/current-system/sw/bin/syncthing",
    ];
    for (const candidate of candidates) {
      if (new Gio.File.new_for_path(candidate).query_exists(null)) {
        return candidate;
      }
    }
    return "/usr/bin/syncthing";
  }
}
