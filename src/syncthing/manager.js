/* =============================================================================================================
	SyncthingManager
================================================================================================================

	Syncthing manager - composes the HTTP, service, state and event controllers,
	owns the item collections and lifecycle, and exposes the public API.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import * as Utils from "../utils.js";
import { Signal, ItemCollection, HostDevice } from "./items.js";
import { Error, ServiceState, HttpClient } from "./http.js";
import { ServiceController } from "./service.js";
import { StateManager } from "./state.js";
import { EventStream } from "./events.js";

const LOG_PREFIX = "syncthing-indicator-manager:";

export class Manager extends Utils.Emitter {
  #destroyed = false;
  #extensionConfig;
  #extensionPath;
  #http;
  #service;
  #state;
  #events;

  constructor(extensionConfig, extensionPath) {
    super();
    this.folders = new ItemCollection();
    this.devices = new ItemCollection();
    this.folders.connect(Signal.ADD, (collection, folder) => {
      this.emit(Signal.FOLDER_ADD, folder);
    });
    this.devices.connect(Signal.ADD, (collection, device) => {
      if (device instanceof HostDevice) {
        this.host = device;
        this.emit(Signal.HOST_ADD, this.host);
      } else {
        this.emit(Signal.DEVICE_ADD, device);
      }
    });
    this.#extensionConfig = extensionConfig;
    this.#extensionPath = extensionPath;
    this.#http = new HttpClient(extensionConfig, this);
    this.#service = new ServiceController(
      extensionConfig,
      extensionPath,
      this.#http,
      this,
    );
    this.#state = new StateManager(this.#http, this);
    this.#events = new EventStream(this.#http, this.#state, this);
    this.connect(Signal.SERVICE_CHANGE, async (manager, state) => {
      try {
        switch (state) {
          case ServiceState.USER_ACTIVE:
          case ServiceState.SYSTEM_ACTIVE:
            const status = await this.#http.call("GET", "/rest/system/status");
            this.#state.hostID = status.myID;
            await this.#state.callConfig();
            this.#events.start("limit=1");
            this.#state.scheduleRefresh();
            await this.#events.checkPendingRequests();
            break;
          case ServiceState.USER_STOPPED:
          case ServiceState.SYSTEM_STOPPED:
            this.#reset();
            this.#events.resetLastEventID();
            this.#http.resetErrorCount();
            if (this.#http.connected) {
              this.#http.connected = false;
              this.emit(Signal.SERVICE_CHANGE, ServiceState.DISCONNECTED);
            }
            break;
        }
      } catch (error) {
        console.debug(LOG_PREFIX, "service change error", error);
      }
    });
  }

  get destroyed() {
    return this.#destroyed;
  }

  get serviceActive() {
    return this.#service.active;
  }

  recheckService() {
    return this.#service.isActive();
  }

  async #attach() {
    if (!(await this.#extensionConfig.exists())) {
      console.error(LOG_PREFIX, Error.CONFIG);
      this.emit(Signal.SERVICE_CHANGE, ServiceState.ERROR);
      this.emit(Signal.ERROR, { type: Error.CONFIG });
    } else {
      console.info(
        LOG_PREFIX,
        "attach manager",
        await this.#service.isEnabled(),
        await this.#service.isActive(),
      );
    }
  }

  #reset() {
    this.#state.cancelRefresh();
    this.#events.stop();
    this.#extensionConfig.destroy();
    this.folders.destroy();
    this.devices.destroy();
  }

  destroy() {
    this.#destroyed = true;
    this.#reset();
    this.#state.destroyRefresh();
    this.#http.aborting = true;
    this.#http.abort();
    this.#http.dispose();
  }

  attach() {
    this.#attach().catch((error) => {
      console.debug(LOG_PREFIX, "attach manager error", error);
    });
  }

  enableService() {
    return this.#service.enable();
  }

  disableService() {
    return this.#service.disable();
  }

  startService() {
    return this.#service.start();
  }

  async stopService() {
    this.#http.aborting = true;
    this.#events.stop();
    this.#http.abort();
    await this.#service.stop();
    this.#http.aborting = false;
  }

  get serviceURI() {
    return this.#extensionConfig.URI;
  }

  rescan(folder) {
    if (folder) {
      this.#http.open("POST", "/rest/db/scan?folder=" + folder.id);
    } else {
      this.#http.open("POST", "/rest/db/scan");
    }
  }

  resume(device) {
    if (device) {
      this.#http.open("POST", "/rest/system/resume?device=" + device.id);
    }
  }

  pause(device) {
    if (device) {
      this.#http.open("POST", "/rest/system/pause?device=" + device.id);
    }
  }
}
