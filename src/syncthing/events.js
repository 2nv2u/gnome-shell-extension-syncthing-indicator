/* =============================================================================================================
	SyncthingEventStream
================================================================================================================

	Syncthing event stream - the /rest/events long-poll, event dispatch,
	and pending device/folder request tracking.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import * as Utils from "../utils.js";
import { Signal, State } from "./items.js";
import { Error } from "./http.js";

const LOG_PREFIX = "syncthing-indicator-events:";
const REFRESH_RETRY_DELAY = 1000;

const EventType = {
  CONFIG_SAVED: "ConfigSaved",
  DEVICE_CONNECTED: "DeviceConnected",
  DEVICE_DISCONNECTED: "DeviceDisconnected",
  DEVICE_DISCOVERED: "DeviceDiscovered",
  DEVICE_PAUSED: "DevicePaused",
  DEVICE_REJECTED: "DeviceRejected",
  DEVICE_RESUMED: "DeviceResumed",
  DOWNLOAD_PROGRESS: "DownloadProgress",
  FAILURE: "Failure",
  FOLDER_COMPLETION: "FolderCompletion",
  FOLDER_ERRORS: "FolderErrors",
  FOLDER_PAUSED: "FolderPaused",
  FOLDER_REJECTED: "FolderRejected",
  FOLDER_RESUMED: "FolderResumed",
  FOLDER_SCAN_PROGRESS: "FolderScanProgress",
  FOLDER_SUMMARY: "FolderSummary",
  FOLDER_WATCH_STATE_CHANGED: "FolderWatchStateChanged",
  ITEM_FINISHED: "ItemFinished",
  ITEM_STARTED: "ItemStarted",
  LISTEN_ADDRESSES_CHANGED: "ListenAddressesChanged",
  LOCAL_CHANGE_DETECTED: "LocalChangeDetected",
  LOCAL_INDEX_UPDATED: "LocalIndexUpdated",
  LOGIN_ATTEMPT: "LoginAttempt",
  PENDING_DEVICES_CHANGED: "PendingDevicesChanged",
  PENDING_FOLDERS_CHANGED: "PendingFoldersChanged",
  REMOTE_CHANGE_DETECTED: "RemoteChangeDetected",
  REMOTE_DOWNLOAD_PROGRESS: "RemoteDownloadProgress",
  REMOTE_INDEX_UPDATED: "RemoteIndexUpdated",
  STARTING: "Starting",
  STARTUP_COMPLETE: "StartupComplete",
  STATE_CHANGED: "StateChanged",
};

export class EventStream {
  #generation = 0;
  #lastEventID = 1;
  #lastPendingCount = 0;
  #http;
  #state;
  #manager;

  constructor(http, state, manager) {
    this.#http = http;
    this.#state = state;
    this.#manager = manager;
  }

  stop() {
    this.#generation++;
  }

  resetLastEventID() {
    this.#lastEventID = 1;
  }

  start(options, generation = ++this.#generation) {
    if (this.#manager.destroyed || generation != this.#generation) {
      console.debug(
        LOG_PREFIX,
        "retiring stale event chain",
        generation,
        this.#generation,
      );
      return;
    }
    this.#http.open(
      "GET",
      "/rest/events?" + options,
      (events) => {
        if (this.#manager.destroyed || generation != this.#generation) return;
        for (let i = 0; i < events.length; i++) {
          this.process({
            type: events[i].type,
            data: events[i].data,
            id: events[i].id,
          });
        }
        this.start("since=" + this.#lastEventID, generation);
      },
      (error) => {
        if (this.#manager.destroyed || generation != this.#generation) return;
        if (!this.#manager.serviceActive) return;
        console.debug(
          LOG_PREFIX,
          "events request failed, retrying in 1s",
          error.message,
        );
        Utils.Timer.run(REFRESH_RETRY_DELAY, () => {
          this.start("limit=1", generation);
        });
      },
    );
  }

  async process(event) {
    console.debug(LOG_PREFIX, "processing event", event.type, event.data);
    try {
      switch (event.type) {
        case EventType.STARTUP_COMPLETE:
          await this.#state.callConfig();
          break;
        case EventType.CONFIG_SAVED:
          await this.#state.processConfig(event.data);
          await this.#state.checkRestartRequired();
          break;
        case EventType.LOGIN_ATTEMPT:
          if (event.data.success) {
            this.#manager.emit(Signal.LOGIN, event.data.username);
          } else {
            this.#manager.emit(Error.LOGIN, event.data.username);
          }
          break;
        case EventType.FOLDER_ERRORS:
          if (this.#manager.folders.exists(event.data.folder)) {
            this.#manager.folders.get(event.data.folder).state =
              State.ERRONEOUS;
          }
          break;
        case EventType.FOLDER_COMPLETION:
          if (
            this.#manager.folders.exists(event.data.folder) &&
            this.#manager.devices.exists(event.data.device)
          ) {
            let device = this.#manager.devices.get(event.data.device);
            if (device.folders.exists(event.data.folder)) {
              device.folders
                .get(event.data.folder)
                .setCompletion(event.data.completion);
            }
          }
          break;
        case EventType.FOLDER_SUMMARY:
          if (this.#manager.folders.exists(event.data.folder)) {
            this.#manager.folders.get(event.data.folder).state =
              this.#state.mapState(event.data.summary.state);
          }
          break;
        case EventType.FOLDER_PAUSED:
          if (this.#manager.folders.exists(event.data.id)) {
            this.#manager.folders.get(event.data.id).state = State.PAUSED;
          }
          break;
        case EventType.FOLDER_RESUMED:
          if (this.#manager.folders.exists(event.data.id)) {
            this.#manager.folders.get(event.data.id).state = State.IDLE;
          }
          break;
        case EventType.FOLDER_WATCH_STATE_CHANGED:
          if (this.#manager.folders.exists(event.data.folder)) {
            const folder = this.#manager.folders.get(event.data.folder);
            if (event.data.error) {
              folder.state = State.ERRONEOUS;
            } else if (folder.state === State.ERRONEOUS) {
              this.#state.scheduleRefresh();
            }
          }
          break;
        case EventType.FOLDER_SCAN_PROGRESS:
          if (this.#manager.folders.exists(event.data.folder)) {
            this.#manager.folders.get(event.data.folder).state =
              State.SCANNING;
          }
          break;
        case EventType.STATE_CHANGED:
          if (this.#manager.folders.exists(event.data.folder)) {
            this.#manager.folders.get(event.data.folder).state =
              this.#state.mapState(event.data.to);
          }
          if (
            event.data.from === "scanning" &&
            this.#state.mapState(event.data.to) === State.IDLE
          ) {
            this.#state.scheduleRefresh();
          }
          break;
        case EventType.LOCAL_INDEX_UPDATED:
          this.#state.scheduleRefresh();
          break;
        case EventType.DEVICE_RESUMED:
          if (this.#manager.devices.exists(event.data.device)) {
            this.#manager.devices.get(event.data.device).state =
              State.DISCONNECTED;
          }
          break;
        case EventType.DEVICE_PAUSED:
          if (this.#manager.devices.exists(event.data.device)) {
            this.#manager.devices.get(event.data.device).state = State.PAUSED;
          }
          break;
        case EventType.DEVICE_CONNECTED:
          if (this.#manager.devices.exists(event.data.id)) {
            const device = this.#manager.devices.get(event.data.id);
            if (!device.isBusy()) {
              device.state = State.IDLE;
            }
          }
          this.#state.scheduleRefresh();
          break;
        case EventType.DEVICE_DISCONNECTED:
          if (this.#manager.devices.exists(event.data.id)) {
            this.#manager.devices.get(event.data.id).state =
              State.DISCONNECTED;
          }
          this.#state.scheduleRefresh();
          break;
        case EventType.FAILURE: {
          const message =
            typeof event.data === "string"
              ? event.data
              : (event.data?.Description ?? JSON.stringify(event.data));
          console.error(LOG_PREFIX, Error.SERVICE, message);
          if (typeof event.data !== "string") {
            this.#manager.emit(Signal.ERROR, {
              type: Error.SERVICE,
              message,
            });
          }
          break;
        }
        case EventType.PENDING_DEVICES_CHANGED:
          if (!event.data.added && !event.data.removed) {
            this.#manager.devices.destroy();
            await this.#state.callConfig();
            await this.checkPendingRequests();
          }
          break;
        case EventType.PENDING_FOLDERS_CHANGED:
          if (!event.data.added && !event.data.removed) {
            this.#manager.folders.destroy();
            await this.#state.callConfig();
            await this.checkPendingRequests();
          }
          break;
      }
      if (event.id) {
        this.#lastEventID = event.id;
      }
    } catch (error) {
      console.debug(LOG_PREFIX, "event processing failed", error.message);
    }
  }

  async checkPendingRequests() {
    try {
      const devices = await this.#http.call(
        "GET",
        "/rest/cluster/pending/devices",
      );
      const folders = await this.#http.call(
        "GET",
        "/rest/cluster/pending/folders",
      );
      const deviceCount = Object.keys(devices || {}).length;
      const folderCount = Object.keys(folders || {}).length;
      const totalPending = deviceCount + folderCount;
      if (totalPending > 0 && totalPending > this.#lastPendingCount) {
        const messages = [];
        if (deviceCount > 0) {
          const deviceLabel = deviceCount === 1 ? "device" : "devices";
          messages.push(`${deviceCount} ${deviceLabel}`);
        }
        if (folderCount > 0) {
          const folderLabel = folderCount === 1 ? "folder" : "folders";
          messages.push(`${folderCount} ${folderLabel}`);
        }
        this.#manager.emit(Signal.PENDING_REQUEST, {
          devices: devices,
          folders: folders,
          message: messages.join(", "),
        });
      }
      this.#lastPendingCount = totalPending;
    } catch (error) {
      console.debug(
        LOG_PREFIX,
        "failed to check pending requests",
        error.message,
      );
    }
  }
}
