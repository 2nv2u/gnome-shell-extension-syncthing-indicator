/* =============================================================================================================
	SyncthingPanel
================================================================================================================

	The panel - composes the indicator icon, the not-connected item and
	the device and folder submenus, and raises error notifications.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { gettext } from "resource:///org/gnome/shell/extensions/extension.js";

import { Signal } from "../syncthing/items.js";
import { Error, ServiceState } from "../syncthing/http.js";
import * as Utils from "../utils.js";
import { SyncthingPanelIcon } from "./icons.js";
import { NotConnectedItem } from "./menuItems.js";
import { DeviceMenu, FolderMenu } from "./menus.js";

export class SyncthingPanel {
  constructor(extension, menu) {
    this.menu = menu;
    this.icon = new SyncthingPanelIcon(extension);
    this._i18n = new Utils.I18N(extension, gettext);

    this._notConnectedItem = new NotConnectedItem(extension);
    this.menu.addMenuItem(this._notConnectedItem);

    this._deviceMenu = new DeviceMenu(extension);
    this.menu.addMenuItem(this._deviceMenu);
    this._deviceMenu.menu.connect("open-state-changed", (menu, open) => {
      if (this.menu.isOpen && !open) this._folderMenu.menu.open(true);
    });

    this._folderMenu = new FolderMenu(extension);
    this.menu.addMenuItem(this._folderMenu);
    this._folderMenu.menu.connect("open-state-changed", (menu, open) => {
      if (this.menu.isOpen && !open) this._deviceMenu.menu.open(true);
    });

    this.menu.connect("open-state-changed", (menu, open) => {
      if (open) this.open(false);
    });

    this._notifiedErrors = new Set();

    extension.manager.connect(Signal.ERROR, (manager, error) => {
      if (this._notifiedErrors.has(error.type)) return;
      this._notifiedErrors.add(error.type);
      let errorText = this._i18n._("unknown-error");
      switch (error.type) {
        case Error.DAEMON:
          errorText = this._i18n._("daemon-error");
          break;
        case Error.SERVICE:
          errorText = this._i18n._("service-error");
          break;
        case Error.STREAM:
          errorText = this._i18n._("decoding-error");
          break;
        case Error.CONNECTION:
          errorText = this._i18n._("connection-error");
          break;
        case Error.CONFIG:
          errorText = this._i18n._("config-error");
          break;
      }
      Main.notifyError(this._i18n._("syncthing-indicator"), errorText);
    });

    extension.manager.connect(
      Signal.SERVICE_CHANGE,
      (manager, state) => {
        switch (state) {
          case ServiceState.CONNECTED:
          case ServiceState.USER_ACTIVE:
          case ServiceState.SYSTEM_ACTIVE:
            this._notifiedErrors.clear();
            break;
        }
      },
    );

    extension.manager.connect(
      Signal.PENDING_REQUEST,
      (manager, data) => {
        Main.notify(
          this._i18n._("syncthing-indicator"),
          this._i18n._("pending-request-notification", "%s", data.message),
        );
      },
    );
  }

  showServiceSwitch(toggle) {
    this._deviceMenu.showServiceSwitch(toggle);
  }

  showAutostartSwitch(toggle) {
    this._deviceMenu.showAutostartSwitch(toggle);
  }

  open(animate) {
    if (this._folderMenu.getSensitive()) {
      this._folderMenu.menu.open(animate);
    } else {
      this._deviceMenu.menu.open(animate);
    }
  }

  close() {
    this.menu.close();
  }
}
