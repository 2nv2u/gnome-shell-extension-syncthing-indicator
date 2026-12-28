/* =============================================================================================================
	SyncthingMenuItems
================================================================================================================

	Menu item widgets - the switch base and the concrete folder, device,
	service, autostart, separator and not-connected items.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Gio from "gi://Gio";
import GObject from "gi://GObject";
import St from "gi://St";

import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { gettext } from "resource:///org/gnome/shell/extensions/extension.js";

import { Signal, State } from "../syncthing/items.js";
import { Error, ServiceState } from "../syncthing/http.js";
import * as Utils from "../utils.js";
import { StateIcon, STATE_ICON_SIZE } from "./icons.js";

const SwitchMenuItem = GObject.registerClass(
  class SwitchMenuItem extends PopupMenu.PopupSwitchMenuItem {
    _init(title, active, menu) {
      super._init(title, active, menu);
      this._switchSignalID = 0;
      this._pending = false;
    }

    setSensitive(sensitive) {
      super.setSensitive(sensitive);
      this._switch.sensitive = sensitive;
    }

    activate(event) {
      if (this._switch.mapped) this.toggle();
    }

    settlePending(online) {
      if (!this._pending || this._switch.state !== online) return;
      this._pending = false;
      if (online) this._switch.add_style_pseudo_class("checked");
    }

    _attachSwitchSignal() {
      this._switchSignalID = this.connect("toggled", (event, state) => {
        this._pending = true;
        this._switch.remove_style_pseudo_class("checked");
        this._process(event, state);
      });
    }

    _detachSwitchSignal() {
      if (this._switchSignalID > 0) {
        this.disconnect(this._switchSignalID);
        this._switchSignalID = 0;
      }
    }

    _process(event, state) {}
  },
);

export const FolderMenuItem = GObject.registerClass(
  class FolderMenuItem extends PopupMenu.PopupBaseMenuItem {
    _init(folder, iconPath) {
      super._init();
      this._folder = folder;
      let gicon;
      this.file = Gio.File.new_for_path(this._folder.path.replace("~/", ""));
      try {
        gicon = this.file
          .query_info("standard::symbolic-icon", 0, null)
          .get_symbolic_icon();
      } catch (e) {
        if (e instanceof Gio.IOErrorEnum) {
          if (!this.file.is_native()) {
            gicon = new Gio.ThemedIcon({
              name: "folder-remote-symbolic",
            });
          } else {
            gicon = new Gio.ThemedIcon({ name: "folder-symbolic" });
          }
        } else {
          throw e;
        }
      }

      this.icon = new St.Icon({
        gicon,
        icon_size: STATE_ICON_SIZE,
        style_class: "popup-menu-icon",
      });
      this._stateIcon = new StateIcon(this.icon, folder.state, iconPath);
      this.actor.add_child(this._stateIcon);

      this.label = new St.Label({
        text: folder.name,
        style_class: "syncthing-state-label",
      });
      this.actor.add_child(this.label);
      this.actor.label_actor = this.label;

      this._folderSignals = [
        this._folder.connect(Signal.STATE_CHANGE, (folder, state) => {
          this._stateIcon.setState(state);
        }),
        this._folder.connect(Signal.NAME_CHANGE, (folder, name) => {
          this.label.text = name;
        }),
        this._folder.connect(Signal.DESTROY, (folder) => {
          this.destroy();
        }),
      ];

      this.connect("destroy", () => {
        if (!this._folder) return;
        this._folderSignals.forEach((id) => this._folder.disconnect(id));
        this._folder = null;
      });
    }

    activate(event) {
      Gio.AppInfo.launch_default_for_uri(this.file.get_uri(), null);
      super.activate(event);
    }
  },
);

export const DeviceMenuItem = GObject.registerClass(
  class DeviceMenuItem extends SwitchMenuItem {
    _init(device, iconPath) {
      super._init(device.name, false, null);
      this._device = device;
      let icon = new Gio.ThemedIcon({ name: "network-server-symbolic" });
      this.icon = new St.Icon({
        gicon: icon,
        icon_size: STATE_ICON_SIZE,
        style_class: "popup-menu-icon",
      });
      this._stateIcon = new StateIcon(this.icon, device.state, iconPath);
      this.actor.insert_child_at_index(this._stateIcon, 1);

      this.label.style_class = "syncthing-state-label";

      this.setSensitive(false);

      const stateId = this._device.connect(
        Signal.STATE_CHANGE,
        (device) => {
          let state = device.state;
          this._detachSwitchSignal();
          switch (state) {
            case State.DISCONNECTED:
              this.setSensitive(false);
              break;
            case State.PAUSED:
              this.setSensitive(true);
              this.setToggleState(false);
              break;
            default:
              this.setSensitive(true);
              this.setToggleState(true);
              this.settlePending(true);
              break;
          }
          this._attachSwitchSignal();
          this._stateIcon.setState(state);
        },
      );

      const nameId = this._device.connect(
        Signal.NAME_CHANGE,
        (device, name) => {
          this.label.text = name;
        },
      );

      const destroyId = this._device.connect(Signal.DESTROY, () => {
        this.destroy();
      });

      this.connect("destroy", () => {
        if (!this._device) return;
        [stateId, nameId, destroyId].forEach((id) =>
          this._device.disconnect(id),
        );
        this._device = null;
      });
    }

    _process(event, state) {
      this.setSensitive(false);
      if (state) {
        this._device.resume();
      } else {
        this._device.pause();
      }
    }
  },
);

export const DevicesMenuSeparator = GObject.registerClass(
  class DevicesMenuSeparator extends PopupMenu.PopupMenuItem {
    _init(extension) {
      this._i18n = new Utils.I18N(extension, gettext);
      super._init(this._i18n._("devices"), {
        can_focus: false,
        hover: false,
        reactive: false,
        style_class: "separator",
      });
      this.visible = false;
      this.icon = new St.Icon({
        gicon: new Gio.ThemedIcon({
          name: "network-workgroup-symbolic",
        }),
        style_class: "popup-menu-icon syncthing-state-icon",
      });
      this.actor.insert_child_at_index(this.icon, 1);
    }
  },
);

export const NotConnectedItem = GObject.registerClass(
  class NotConnectedItem extends PopupMenu.PopupMenuItem {
    _init(extension) {
      this._i18n = new Utils.I18N(extension, gettext);
      super._init(this._i18n._("not-connected"), {
        can_focus: false,
        hover: false,
        reactive: false,
      });

      extension.manager.connect(
        Signal.SERVICE_CHANGE,
        (manager, state) => {
          switch (state) {
            case ServiceState.CONNECTED:
              this.visible = false;
              break;
            case ServiceState.DISCONNECTED:
              this.visible = true;
              break;
          }
        },
      );
    }
  },
);

export const ServiceSwitchMenuItem = GObject.registerClass(
  class ServiceSwitchMenuItem extends SwitchMenuItem {
    _init(extension) {
      this._i18n = new Utils.I18N(extension, gettext);
      super._init(this._i18n._("service"), false);
      this.extension = extension;
      this.visible = false;

      extension.manager.connect(
        Signal.SERVICE_CHANGE,
        (manager, state) => {
          this._detachSwitchSignal();
          switch (state) {
            case ServiceState.USER_ACTIVE:
              this.setSensitive(true);
              this.setToggleState(true);
              this.settlePending(true);
              break;
            case ServiceState.SYSTEM_ACTIVE:
              this.setSensitive(false);
              this.setToggleState(true);
              this.settlePending(true);
              break;
            case ServiceState.USER_STOPPED:
              this.setSensitive(true);
              this.setToggleState(false);
              break;
            case ServiceState.SYSTEM_STOPPED:
              this.setSensitive(false);
            case ServiceState.ERROR:
              this.setToggleState(false);
              break;
          }
          this._attachSwitchSignal();
        },
      );

      extension.manager.connect(Signal.ERROR, (manager, error) => {
        this._detachSwitchSignal();
        switch (error.type) {
          case Error.DAEMON:
            this.setSensitive(true);
            this.setToggleState(false);
            break;
        }
        this._attachSwitchSignal();
      });
    }

    _process(event, state) {
      this.setSensitive(false);
      if (state) {
        this.extension.manager.startService();
      } else {
        this.extension.manager.stopService();
      }
    }
  },
);

export const AutoSwitchMenuItem = GObject.registerClass(
  class AutoSwitchMenuItem extends SwitchMenuItem {
    _init(extension) {
      this._i18n = new Utils.I18N(extension, gettext);
      super._init(this._i18n._("autostart"), false);
      this.extension = extension;
      this.visible = false;

      extension.manager.connect(
        Signal.SERVICE_CHANGE,
        (manager, state) => {
          this._detachSwitchSignal();
          switch (state) {
            case ServiceState.USER_ENABLED:
              this.setSensitive(true);
              this.setToggleState(true);
              this.settlePending(true);
              break;
            case ServiceState.SYSTEM_ENABLED:
              this.setSensitive(false);
              this.setToggleState(true);
              this.settlePending(true);
              break;
            case ServiceState.USER_DISABLED:
              this.setSensitive(true);
              this.setToggleState(false);
              break;
            case ServiceState.SYSTEM_DISABLED:
              this.setSensitive(false);
            case ServiceState.ERROR:
              this.setToggleState(false);
              break;
          }
          this._attachSwitchSignal();
        },
      );
    }

    _process(event, state) {
      this.setSensitive(false);
      if (state) {
        this.extension.manager.enableService();
      } else {
        this.extension.manager.disableService();
      }
    }
  },
);
