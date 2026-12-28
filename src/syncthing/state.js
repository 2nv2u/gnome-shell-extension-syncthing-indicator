/* =============================================================================================================
	SyncthingStateManager
================================================================================================================

	Syncthing configuration and state - turning the REST config into the item
	model, the periodic refresh cycle, and the Syncthing-state mapping.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import * as Utils from "../utils.js";
import {
  Signal,
  State,
  Folder,
  Device,
  HostDevice,
  FolderCompletionProxy,
} from "./items.js";
import { Error } from "./http.js";

const LOG_PREFIX = "syncthing-indicator-state:";
const REFRESH_INTERVAL = 10000;

const SYNCTHING_STATE_MAP = {
  idle: State.IDLE,
  starting: State.IDLE,
  scanning: State.SCANNING,
  "scan-waiting": State.IDLE,
  "sync-waiting": State.IDLE,
  "sync-preparing": State.SYNCING,
  syncing: State.SYNCING,
  cleaning: State.SYNCING,
  "clean-waiting": State.IDLE,
  error: State.ERRONEOUS,
  unknown: State.UNKNOWN,
  paused: State.PAUSED,
  outofsync: State.ERRONEOUS,
  faileditems: State.ERRONEOUS,
  unshared: State.PAUSED,
};

export class StateManager {
  #refreshTimer = null;
  #refreshing = false;
  #hostID = "";
  #lastErrorTime = Date.now();
  #http;
  #manager;

  constructor(http, manager) {
    this.#http = http;
    this.#manager = manager;
  }

  get hostID() {
    return this.#hostID;
  }

  set hostID(value) {
    this.#hostID = value;
  }

  cancelRefresh() {
    if (this.#refreshTimer) this.#refreshTimer.cancel();
  }

  destroyRefresh() {
    if (this.#refreshTimer) this.#refreshTimer.destroy();
  }

  async callConfig() {
    const config = await this.#http.call("GET", "/rest/config");
    await this.processConfig(config);
    return config;
  }

  async processConfig(config) {
    const existingFolderIDs = new Set(this.#manager.folders.ids);
    const existingDeviceIDs = new Set(this.#manager.devices.ids);
    const usedDevices = {};
    for (let i = 0; i < config.folders.length; i++) {
      const folderID = config.folders[i].id;
      existingFolderIDs.delete(folderID);

      let name = config.folders[i].label;
      if (name.length == 0) name = folderID;
      if (!this.#manager.folders.exists(folderID)) {
        const folder = new Folder(
          {
            id: folderID,
            name: name,
            path: config.folders[i].path,
          },
          this.#manager,
        );
        this.#manager.folders.add(folder);
      } else {
        this.#manager.folders.get(folderID).name = name;
      }
      if (config.folders[i].paused) {
        this.#manager.folders.get(folderID).state = State.PAUSED;
      } else {
        Utils.Timer.run(i * 25, () => {
          const folder = this.#manager.folders.get(folderID);
          if (folder) {
            this.#http.open(
              "GET",
              "/rest/db/status?folder=" + folderID,
              (data) => {
                folder.state = this.mapState(data.state);
              },
            );
          }
        });
      }
      for (let j = 0; j < config.folders[i].devices.length; j++) {
        let deviceID = config.folders[i].devices[j].deviceID;
        if (!(deviceID in usedDevices)) {
          usedDevices[deviceID] = [];
        }
        usedDevices[deviceID].push(this.#manager.folders.get(folderID));
      }
    }

    for (const folderID of existingFolderIDs) {
      this.#manager.folders.destroy(folderID);
    }

    for (let i = 0; i < config.devices.length; i++) {
      let deviceID = config.devices[i].deviceID;
      existingDeviceIDs.delete(deviceID);

      if (deviceID in usedDevices) {
        let device;
        if (!this.#manager.devices.exists(deviceID)) {
          if (this.#hostID == deviceID) {
            device = new HostDevice(
              {
                id: deviceID,
                name: config.devices[i].name,
              },
              this.#manager,
            );
          } else {
            device = new Device(
              {
                id: deviceID,
                name: config.devices[i].name,
              },
              this.#manager,
            );
          }
          this.#manager.devices.add(device);
          for (
            let j = 0;
            j < usedDevices[deviceID].length;
            j++
          ) {
            let folder = usedDevices[deviceID][j];
            if (device != this.#manager.host) {
              const proxy = new FolderCompletionProxy({
                folder: folder,
                device: device,
              });
              folder = proxy;
            }
            device.folders.add(folder);
          }
        } else {
          device = this.#manager.devices.get(deviceID);
          device.name = config.devices[i].name;
          this.#syncDeviceFolders(device, usedDevices[deviceID]);
        }
      } else if (this.#manager.devices.exists(deviceID)) {
        this.#manager.devices.destroy(deviceID);
      }
    }

    for (const deviceID of existingDeviceIDs) {
      this.#manager.devices.destroy(deviceID);
    }

    await this.#refreshConnectionStats();
  }

  #syncDeviceFolders(device, folderList) {
    const sharedIDs = new Set(folderList.map((folder) => folder.id));
    for (const folderID of device.folders.ids) {
      if (!sharedIDs.has(folderID)) {
        device.folders.destroy(folderID);
      }
    }
    for (const folder of folderList) {
      if (!device.folders.exists(folder.id)) {
        device.folders.add(
          device == this.#manager.host
            ? folder
            : new FolderCompletionProxy({ folder: folder, device: device }),
        );
      }
    }
    device.determineState();
  }

  mapState(state) {
    return SYNCTHING_STATE_MAP[state] || state;
  }

  async checkRestartRequired() {
    try {
      const data = await this.#http.call("GET", "/rest/config/restart-required");
      console.debug(LOG_PREFIX, "restart required:", data.requiresRestart);
    } catch (error) {
      console.debug(LOG_PREFIX, "restart-required check failed", error.message);
    }
  }

  scheduleRefresh() {
    if (this.#refreshTimer) {
      this.#refreshTimer.cancel();
    }
    this.#refreshTimer = new Utils.Timer(REFRESH_INTERVAL, true);
    this.#refreshTimer.run(this.#performRefresh.bind(this));
  }

  async #performRefresh() {
    if (this.#refreshing) return;
    this.#refreshing = true;
    try {
      await Promise.all([
        this.#refreshSystem(),
        this.#refreshConnectionStats(),
        this.#refreshDiscoveryCache(),
        this.#refreshErrors(),
      ]);
    } catch (error) {
      console.debug(LOG_PREFIX, "refresh error", error.message);
    }
    this.#refreshing = false;
  }

  async #refreshSystem() {
    const data = await this.#http.call("GET", "/rest/system/status");
    this.#hostID = data.myID;
    const connectionServiceStatus = data.connectionServiceStatus || {};
    console.debug(
      LOG_PREFIX,
      "system status",
      data.myID,
      Object.keys(connectionServiceStatus).length,
      "listeners",
    );
  }

  async #refreshConnectionStats() {
    const data = await this.#http.call("GET", "/rest/system/connections");
    const devices = data.connections;
    for (const deviceID in devices) {
      if (this.#manager.devices.exists(deviceID) && deviceID != this.#hostID) {
        if (devices[deviceID].connected) {
          const device = this.#manager.devices.get(deviceID);
          if (!device.isBusy()) {
            device.state = State.IDLE;
          }
          await this.#refreshDeviceCompletion(deviceID);
        } else if (devices[deviceID].paused) {
          this.#manager.devices.get(deviceID).state = State.PAUSED;
        } else {
          this.#manager.devices.get(deviceID).state = State.DISCONNECTED;
        }
      }
    }
  }

  async #refreshDeviceCompletion(deviceID) {
    try {
      const data = await this.#http.call(
        "GET",
        "/rest/db/completion?device=" + deviceID,
      );
      const device = this.#manager.devices.get(deviceID);
      if (!device || !device.isOnline()) return;
      device.state = data.completion < 100 ? State.SYNCING : State.IDLE;
    } catch (error) {
      console.debug(
        LOG_PREFIX,
        "device completion refresh failed",
        error.message,
      );
    }
  }

  async #refreshDiscoveryCache() {
    const data = await this.#http.call("GET", "/rest/system/discovery");
    for (const device in data) {
      for (let i = 0; i < data[device].addresses.length; i++) {
        data[device].addresses[i] = data[device].addresses[i].replace(
          /\/\?.*/,
          "",
        );
      }
    }
    console.debug(LOG_PREFIX, "discovery cache refreshed");
  }

  async #refreshErrors() {
    const data = await this.#http.call("GET", "/rest/system/error");
    const errors = data.errors;
    if (errors) {
      for (let i = 0; i < errors.length; i++) {
        const errorTime = new Date(errors[i].when);
        if (errorTime > this.#lastErrorTime) {
          this.#lastErrorTime = errorTime;
          console.debug(LOG_PREFIX, Error.SERVICE, errors[i]);
          this.#manager.emit(Signal.ERROR, {
            type: Error.SERVICE,
            message: errors[i].message,
          });
        }
      }
    }
  }
}
