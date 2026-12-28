/* =============================================================================================================
	SyncthingButtons
================================================================================================================

	Action buttons - rescan, web interface and settings, shown in the
	panel footer.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Gio from "gi://Gio";
import GObject from "gi://GObject";
import St from "gi://St";

import { gettext } from "resource:///org/gnome/shell/extensions/extension.js";

import { Signal } from "../syncthing/items.js";
import { ServiceState } from "../syncthing/http.js";
import * as Utils from "../utils.js";

const ConnectionButton = GObject.registerClass(
  class ConnectionButton extends St.Button {
    _init(extension, options) {
      super._init({
        style_class: "icon-button",
        can_focus: true,
        icon_name: options.iconName,
        accessible_name: options.accessibleName,
        reactive: false,
      });

      this.extension = extension;
      this._serviceSignalId = extension.manager.connect(
        Signal.SERVICE_CHANGE,
        (manager, state) => {
          switch (state) {
            case ServiceState.CONNECTED:
              this.reactive = true;
              break;
            case ServiceState.DISCONNECTED:
              this.reactive = false;
              break;
          }
        },
      );
    }

    destroy() {
      if (this._serviceSignalId) {
        this.extension.manager.disconnect(this._serviceSignalId);
        this._serviceSignalId = 0;
      }
      super.destroy();
    }
  },
);

export const RescanButton = GObject.registerClass(
  class RescanButton extends ConnectionButton {
    _init(extension) {
      const i18n = new Utils.I18N(extension, gettext);
      super._init(extension, {
        iconName: "view-refresh-symbolic",
        accessibleName: i18n._("rescan"),
      });

      this.connect("clicked", () => {
        this.extension.indicator.open(true);
        this.extension.manager.rescan();
      });
    }
  },
);

export const AdvancedButton = GObject.registerClass(
  class AdvancedButton extends ConnectionButton {
    _init(extension) {
      const i18n = new Utils.I18N(extension, gettext);
      super._init(extension, {
        iconName: "system-run-symbolic",
        accessibleName: i18n._("web-interface"),
      });

      this.connect("clicked", () => {
        Gio.AppInfo.launch_default_for_uri(
          this.extension.manager.serviceURI,
          null,
        );
        this.extension.indicator.close();
      });
    }
  },
);

export const SettingsButton = GObject.registerClass(
  class SettingsButton extends St.Button {
    _init(extension) {
      this._i18n = new Utils.I18N(extension, gettext);
      super._init({
        style_class: "icon-button",
        can_focus: true,
        icon_name: "org.gnome.Settings-symbolic",
        accessible_name: this._i18n._("settings"),
      });

      this.extension = extension;

      this.connect("clicked", () => {
        this.extension.openPreferences();
        this.extension.indicator.close();
      });
    }
  },
);
