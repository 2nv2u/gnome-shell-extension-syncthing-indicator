/* =============================================================================================================
	SyncthingHttpClient
================================================================================================================

	Syncthing REST transport - the Soup session, request/response handling,
	connection-state tracking and the error taxonomy raised from the wire.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Soup from "gi://Soup";

import * as Utils from "../utils.js";
import { Signal } from "./items.js";

const LOG_PREFIX = "syncthing-indicator-http:";
export const CONNECTION_RETRY_DELAY = 1000;
const HTTP_ERROR_RETRIES = 3;

export const Error = {
  LOGIN: "Login attempt failed",
  DAEMON: "Service failed to start",
  SERVICE: "Service reported error",
  STREAM: "Stream parsing error",
  CONNECTION: "Connection status error",
  CONFIG: "Config not found",
};

export const ServiceState = {
  USER_ACTIVE: "userActive",
  USER_STOPPED: "userStopped",
  USER_ENABLED: "userEnabled",
  USER_DISABLED: "userDisabled",
  SYSTEM_ACTIVE: "systemActive",
  SYSTEM_STOPPED: "systemStopped",
  SYSTEM_ENABLED: "systemEnabled",
  SYSTEM_DISABLED: "systemDisabled",
  CONNECTED: "connected",
  DISCONNECTED: "disconnected",
  ERROR: "error",
};

export class HttpClient {
  #session = new Soup.Session();
  #aborting = false;
  #errorCount = 0;
  #connected = false;
  #config;
  #manager;

  constructor(config, manager) {
    this.#config = config;
    this.#manager = manager;
  }

  call(method, path) {
    return new Promise((resolve, reject) => {
      this.open(method, path, resolve, reject);
    });
  }

  async open(method, path, callback, errorCallback) {
    if (this.#manager.destroyed) {
      if (errorCallback)
        errorCallback(new globalThis.Error("manager destroyed"));
      return;
    }
    try {
      if (await this.#config.exists()) {
        let msg = Soup.Message.new(method, this.#config.URI + path);
        msg.connect("accept-certificate", () => {
          return true;
        });
        msg.request_headers.append("X-API-Key", this.#config.APIKey);
        this.#openMessage(msg, path, callback, errorCallback);
      } else if (errorCallback) {
        errorCallback(new globalThis.Error(Error.CONFIG));
      }
    } catch (error) {
      if (errorCallback) errorCallback(error);
      else console.debug(LOG_PREFIX, "open connection error", error);
    }
  }

  async #openMessage(msg, path, callback, errorCallback) {
    if (this.#manager.destroyed) return;
    try {
      console.debug(
        LOG_PREFIX,
        "opening connection",
        msg.method + ":" + msg.uri.get_path(),
      );
      this.#session.send_and_read_async(
        msg,
        GLib.PRIORITY_DEFAULT,
        null,
        (session, result) => {
          if (this.#manager.destroyed) return;
          let connected = false;
          let errorReported = false;
          if (msg.status_code == Soup.Status.OK) {
            connected = true;
            this.#errorCount = 0;
            let response;
            try {
              response = new TextDecoder("utf-8").decode(
                session.send_and_read_finish(result).get_data(),
              );
            } catch (error) {
              if (error.code == Gio.IOErrorEnum.TIMED_OUT) {
                console.info(
                  LOG_PREFIX,
                  error.message,
                  "will retry",
                  msg.method + ":" + msg.uri.get_path(),
                );
                Utils.Timer.run(CONNECTION_RETRY_DELAY, () => {
                  this.open(msg.method, path, callback, errorCallback);
                });
                return;
              }
              if (errorCallback) {
                errorCallback(error);
                errorReported = true;
              }
            }
            try {
              if (response && response.length > 0) {
                console.debug(
                  LOG_PREFIX,
                  "callback",
                  msg.method + ":" + msg.uri.get_path(),
                  response,
                );
                const parsed = JSON.parse(response);
                if (callback) callback(parsed);
              } else if (errorCallback && !errorReported) {
                errorCallback(new globalThis.Error("empty response"));
                errorReported = true;
              }
            } catch (error) {
              console.debug(
                LOG_PREFIX,
                Error.STREAM,
                msg.method + ":" + msg.uri.get_path(),
                error.message,
                response,
              );
              this.#manager.emit(Signal.ERROR, {
                type: Error.STREAM,
                message: msg.method + ":" + msg.uri.get_path(),
              });
              if (errorCallback && !errorReported) {
                errorCallback(error);
                errorReported = true;
              }
            }
          } else if (!this.#aborting) {
            this.#errorCount++;
            if (this.#errorCount >= HTTP_ERROR_RETRIES) {
              this.#errorCount = 0;
              connected = false;
              this.#manager.emit(Signal.SERVICE_CHANGE, ServiceState.ERROR);
              this.#manager.recheckService().catch((error) =>
                console.debug(
                  LOG_PREFIX,
                  "service recheck failed",
                  error.message,
                ),
              );
            }
            console.error(
              LOG_PREFIX,
              Error.CONNECTION,
              msg.reason_phrase,
              msg.method + ":" + msg.get_uri().get_path(),
              msg.status_code,
              this.#errorCount,
            );
            this.#manager.emit(Signal.ERROR, {
              type: Error.CONNECTION,
              message:
                msg.reason_phrase +
                " - " +
                msg.method +
                ":" +
                msg.get_uri().get_path(),
            });
            if (errorCallback) {
              errorCallback(
                new globalThis.Error(
                  Error.CONNECTION +
                    " " +
                    msg.status_code +
                    " " +
                    msg.method +
                    ":" +
                    msg.get_uri().get_path(),
                ),
              );
              errorReported = true;
            }
          } else if (this.#aborting && errorCallback) {
            errorCallback(new globalThis.Error("aborted"));
            errorReported = true;
          }
          if (!this.#aborting && connected != this.#connected) {
            this.#connected = connected;
            this.#manager.emit(
              Signal.SERVICE_CHANGE,
              connected ? ServiceState.CONNECTED : ServiceState.DISCONNECTED,
            );
          }
        },
      );
    } catch (error) {
      if (errorCallback) errorCallback(error);
      else console.debug(LOG_PREFIX, "open connection message error", error);
    }
  }

  abort() {
    this.#session.abort();
  }

  dispose() {
    // Dispose is needed to detach the queue source from the main loop, otherwise it will accumulate on each screen lock
    this.#session.run_dispose();
  }

  resetErrorCount() {
    this.#errorCount = 0;
  }

  get connected() {
    return this.#connected;
  }

  set connected(value) {
    this.#connected = value;
  }

  get aborting() {
    return this.#aborting;
  }

  set aborting(value) {
    this.#aborting = value;
  }
}
