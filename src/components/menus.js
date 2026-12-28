/* =============================================================================================================
	SyncthingMenus
================================================================================================================

	Submenu sections - the section base and the folders and this-device
	menus that host the section items.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import GObject from "gi://GObject";

import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { gettext } from "resource:///org/gnome/shell/extensions/extension.js";

import { Signal } from "../syncthing/items.js";
import { ServiceState } from "../syncthing/http.js";
import * as Utils from "../utils.js";
import { StateIcon, STATE_ICON_SIZE } from "./icons.js";
import {
  FolderMenuItem,
  DeviceMenuItem,
  DevicesMenuSeparator,
  AutoSwitchMenuItem,
  ServiceSwitchMenuItem,
} from "./menuItems.js";

const SectionMenu = GObject.registerClass(
  class SectionMenu extends PopupMenu.PopupSubMenuMenuItem {
    _init(title, icon) {
      super._init(title, true);
      this.icon.icon_name = icon;
      this.section = new PopupMenu.PopupMenuSection();
      this.menu.addMenuItem(this.section);
    }

    addSectionItem(item) {
      this.section.addMenuItem(item);
    }

    removeSectionItems() {
      this.section.removeAll();
    }

    destroy() {
      this.section.destroy();
      super.destroy();
    }
  },
);

export const FolderMenu = GObject.registerClass(
  class FolderMenu extends SectionMenu {
    _init(extension) {
      this._i18n = new Utils.I18N(extension, gettext);
      super._init(this._i18n._("folders"), "system-file-manager-symbolic");
      this._iconPath = extension.metadata.path + "/icons/";
      this.setSensitive(false);
      this.visible = false;

      extension.manager.connect(
        Signal.SERVICE_CHANGE,
        (manager, state) => {
          switch (state) {
            case ServiceState.CONNECTED:
              this.setSensitive(true);
              this.visible = true;
              break;
            case ServiceState.DISCONNECTED:
              this.removeSectionItems();
              this.setSensitive(false);
              this.visible = false;
              break;
          }
        },
      );

      extension.manager.connect(
        Signal.FOLDER_ADD,
        (manager, folder) => {
          this.addSectionItem(new FolderMenuItem(folder, this._iconPath));
        },
      );
    }
  },
);

export const DeviceMenu = GObject.registerClass(
  class DeviceMenu extends SectionMenu {
    _init(extension) {
      this._i18n = new Utils.I18N(extension, gettext);
      super._init(this._i18n._("this-device"), "computer-symbolic");
      this._iconPath = extension.metadata.path + "/icons/";
      this.label.style_class = "syncthing-state-label";

      this._deviceSeparator = new DevicesMenuSeparator(extension);
      this.menu.addMenuItem(this._deviceSeparator, 0);

      this._autoSwitch = new AutoSwitchMenuItem(extension);
      this.menu.addMenuItem(this._autoSwitch, 0);

      this._serviceSwitch = new ServiceSwitchMenuItem(extension);
      this.menu.addMenuItem(this._serviceSwitch, 0);

      this._toggleVisibility(false);

      extension.manager.connect(
        Signal.SERVICE_CHANGE,
        (manager, state) => {
          switch (state) {
            case ServiceState.CONNECTED:
              this._toggleVisibility(true);
              break;
            case ServiceState.DISCONNECTED:
              this.removeSectionItems();
              this._toggleVisibility(false);
              break;
          }
        },
      );

      extension.manager.connect(
        Signal.DEVICE_ADD,
        (manager, device) => {
          this.addSectionItem(new DeviceMenuItem(device, this._iconPath));
        },
      );

      extension.manager.connect(
        Signal.HOST_ADD,
        (manager, device) => {
          this.setHost(device);
        },
      );

      this.connect("destroy", () => this._releaseHost());
    }

    setHost(device) {
      this._releaseHost();
      this._host = device;
      this.label.text = device.name;

      if (!this._stateIcon) {
        this.icon.icon_size = STATE_ICON_SIZE;
        this._stateIcon = new StateIcon(
          this.icon,
          device.state,
          this._iconPath,
        );
        this.actor.insert_child_at_index(this._stateIcon, 1);
      } else {
        this._stateIcon.setState(device.state);
      }

      this._hostSignals = [
        this._host.connect(Signal.STATE_CHANGE, (device, state) => {
          this._stateIcon.setState(state);
        }),
        this._host.connect(Signal.NAME_CHANGE, (device, name) => {
          this.label.text = name;
        }),
      ];
    }

    _releaseHost() {
      if (!this._host) return;
      this._hostSignals.forEach((id) => this._host.disconnect(id));
      this._host = null;
    }

    addSectionItem(item) {
      super.addSectionItem(item);
      this._toggleVisibility(true);
    }

    showAutostartSwitch(toggle) {
      this._autoSwitch.visible = toggle;
      this._toggleVisibility(toggle);
    }

    showServiceSwitch(toggle) {
      this._serviceSwitch.visible = toggle;
      this._toggleVisibility(toggle);
    }

    _toggleVisibility(toggle) {
      let elementsVisible =
        this._autoSwitch.visible ||
        this._serviceSwitch.visible ||
        this.section.numMenuItems > 0;
      if (toggle) {
        this.setSensitive(toggle);
        this.visible = toggle;
      } else {
        this.setSensitive(elementsVisible);
        this.visible = elementsVisible;
      }
      this._deviceSeparator.visible =
        (this._autoSwitch.visible || this._serviceSwitch.visible) &&
        this.section.numMenuItems > 0;
    }
  },
);
