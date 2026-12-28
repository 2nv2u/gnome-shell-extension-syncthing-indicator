/* =============================================================================================================
	SyncthingModel
================================================================================================================

	Syncthing domain model - items, collections, devices and folders, plus the
	core state and signal vocabulary the rest of the package speaks.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import * as Utils from "../utils.js";

const LOG_PREFIX = "syncthing-indicator-model:";

const ITEM_STATE_DELAY = 50;
const DEVICE_STATE_DELAY = 50;

export const Signal = {
  LOGIN: "login",
  ADD: "add",
  DESTROY: "destroy",
  NAME_CHANGE: "nameChange",
  SERVICE_CHANGE: "serviceChange",
  HOST_ADD: "hostAdd",
  FOLDER_ADD: "folderAdd",
  DEVICE_ADD: "deviceAdd",
  STATE_CHANGE: "stateChange",
  ERROR: "error",
  PENDING_REQUEST: "pendingRequest",
};

export const State = {
  UNKNOWN: "unknown",
  IDLE: "idle",
  SCANNING: "scanning",
  SYNCING: "syncing",
  PAUSED: "paused",
  ERRONEOUS: "erroneous",
  DISCONNECTED: "disconnected",
};

class Item extends Utils.Emitter {
  #name;
  #state;
  #stateEmitted = State.UNKNOWN;
  #stateTimer = new Utils.Timer(ITEM_STATE_DELAY);
  #destroyed = false;

  constructor(data, manager) {
    super();
    this.#state = State.UNKNOWN;
    this.id = data.id;
    this.#name = data.name;
    this._manager = manager;
  }

  isBusy() {
    return this.state === State.SYNCING || this.state === State.SCANNING;
  }

  set state(state) {
    if (state.length > 0 && this.#state !== state) {
      this.#stateTimer.cancel();
      console.info(LOG_PREFIX, "state change", this.#name, state);
      this.#state = state;
      this.#stateTimer.run(() => {
        if (this.#destroyed) return;
        if (this.#stateEmitted !== this.#state) {
          console.debug(
            LOG_PREFIX,
            "emit state change",
            this.#name,
            this.#state,
          );
          this.#stateEmitted = this.#state;
          this.emit(Signal.STATE_CHANGE, this.#state);
        }
      });
    }
  }

  get state() {
    return this.#state;
  }

  set name(name) {
    if (name.length > 0 && this.#name != name) {
      console.info(LOG_PREFIX, "emit name change", this.#name, name);
      this.#name = name;
      this.emit(Signal.NAME_CHANGE, this.#name);
    }
  }

  get name() {
    return this.#name;
  }

  destroy() {
    this.#destroyed = true;
    this.#stateTimer.destroy();
    this.emit(Signal.DESTROY);
  }
}

export class ItemCollection extends Utils.Emitter {
  #collection = {};

  constructor() {
    super();
  }

  add(item) {
    if (item instanceof Item) {
      console.info(LOG_PREFIX, "add", item.constructor.name, item.name);
      this.#collection[item.id] = item;
      item.connect(Signal.DESTROY, (_item) => {
        delete this.#collection[_item.id];
      });
      this.emit(Signal.ADD, item);
    }
  }

  get ids() {
    return Object.keys(this.#collection);
  }

  destroy(id) {
    if (id) {
      let item = this.#collection[id];
      delete this.#collection[id];
      item.destroy();
      this.emit(Signal.DESTROY, item);
    } else {
      this.foreach((_item) => {
        this.destroy(_item.id);
      });
    }
  }

  get(id) {
    return this.#collection[id];
  }

  exists(id) {
    return id in this.#collection;
  }

  foreach(handler) {
    Object.values(this.#collection).forEach(handler);
  }
}

export class Device extends Item {
  #determineTimer = new Utils.Timer(DEVICE_STATE_DELAY);
  #folderAddSignal;
  #folderStateSignals = new Map();

  constructor(data, manager) {
    super(data, manager);
    this.folders = new ItemCollection();
    this.#folderAddSignal = this.folders.connect(
      Signal.ADD,
      (collection, folder) => {
        this.#folderStateSignals.set(
          folder,
          folder.connect(
            Signal.STATE_CHANGE,
            this.determineStateDelayed.bind(this),
          ),
        );
      },
    );
  }

  isOnline() {
    return this.state != State.DISCONNECTED && this.state != State.PAUSED;
  }

  determineStateDelayed() {
    this.#determineTimer.run(this.determineState.bind(this));
  }

  determineState() {
    if (this.isOnline() && !this.isBusy()) {
      this.state = State.PAUSED;
      this.folders.foreach((folder) => {
        if (!this.isBusy()) {
          console.info(
            LOG_PREFIX,
            "determine device state",
            this.name,
            folder.name,
            folder.state,
          );
          this.state = folder.state;
        }
      });
    }
  }

  pause() {
    this._manager.pause(this);
  }

  resume() {
    this._manager.resume(this);
  }

  destroy() {
    for (const [folder, id] of this.#folderStateSignals) {
      folder.disconnect(id);
    }
    this.#folderStateSignals.clear();
    this.folders.disconnect(this.#folderAddSignal);
    this.#determineTimer.destroy();
    super.destroy();
  }
}

export class HostDevice extends Device {
  #deviceAddSignal;
  #deviceStateSignals = new Map();

  constructor(data, manager) {
    super(data, manager);
    this.#deviceAddSignal = this._manager.connect(
      Signal.DEVICE_ADD,
      (manager, device) => {
        this.#deviceStateSignals.set(
          device,
          device.connect(
            Signal.STATE_CHANGE,
            this.determineStateDelayed.bind(this),
          ),
        );
      },
    );
    this._manager.devices.foreach((device) => {
      this.#deviceStateSignals.set(
        device,
        device.connect(
          Signal.STATE_CHANGE,
          this.determineStateDelayed.bind(this),
        ),
      );
    });
    this.determineState();
  }

  destroy() {
    for (const [device, id] of this.#deviceStateSignals) {
      device.disconnect(id);
    }
    this.#deviceStateSignals.clear();
    this._manager.disconnect(this.#deviceAddSignal);
    super.destroy();
  }

  determineState() {
    this.state = State.PAUSED;
    this._manager.devices.foreach((device) => {
      if (this != device && !this.isBusy() && device.isOnline()) {
        console.info(
          LOG_PREFIX,
          "determine host device state",
          this.name,
          device.name,
          device.state,
        );
        this.state = device.state;
      }
    });
    if (!this.isBusy()) {
      super.determineState();
    }
  }
}

export class Folder extends Item {
  constructor(data, manager) {
    super(data, manager);
    this.path = data.path;
    this.devices = new ItemCollection();
  }

  rescan() {
    this._manager.rescan(this);
  }
}

export class FolderCompletionProxy extends Folder {
  #folder;
  #device;

  constructor(data) {
    super(data.folder);
    this.#folder = data.folder;
    this.#device = data.device;
  }

  setCompletion(percentage) {
    if (percentage < 100) {
      this.state = State.SYNCING;
    } else {
      this.state = State.IDLE;
    }
  }

  get name() {
    return this.#folder.name + " (" + this.#device.name + ")";
  }
}
