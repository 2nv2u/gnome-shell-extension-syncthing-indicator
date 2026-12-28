/* =============================================================================================================
	SyncthingIndicator
================================================================================================================

	Quick settings indicator for GNOME Shell 45+.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import GObject from "gi://GObject";
import Clutter from "gi://Clutter";
import St from "gi://St";

import * as QuickSettings from "resource:///org/gnome/shell/ui/quickSettings.js";
import { gettext } from "resource:///org/gnome/shell/extensions/extension.js";

import { RescanButton, AdvancedButton, SettingsButton } from "./components/buttons.js";
import { SyncthingPanel } from "./components/panel.js";
import { Signal } from "./syncthing/items.js";
import { Error, ServiceState } from "./syncthing/http.js";
import * as Utils from "./utils.js";

export const SyncthingIndicatorToggle = GObject.registerClass(
  class SyncthingIndicatorToggle extends QuickSettings.QuickMenuToggle {
    _init(extension) {
      this._i18n = new Utils.I18N(extension, gettext);

      super._init({
        title: this._i18n._("syncthing"),
        toggleMode: true,
      });

      // TODO: Access to internals of QuickMenuToggle, revisit!
      this._toggle = this._box.get_child_at_index(0);
      this._toggle.reactive = extension.settings.get_boolean("use-systemd");

      this.extension = extension;

      this.menu.box.add_style_class_name("syncthing-indicator");
      this.menu.box.add_style_class_name("toggle");
      this.menu.setHeader(null, this._i18n._("syncthing"));

      // TODO: Revisit
      const actionLayout = new Clutter.GridLayout();
      const actionBar = new St.Widget({
        layout_manager: actionLayout,
      });
      this.menu._headerSpacer.x_align = Clutter.ActorAlign.END;
      this.menu._headerSpacer.add_child(actionBar);

      const rescanButton = new RescanButton(extension);
      actionLayout.attach(rescanButton, 0, 0, 1, 1);

      const advancedButton = new AdvancedButton(extension);
      actionLayout.attach_next_to(
        advancedButton,
        rescanButton,
        Clutter.GridPosition.RIGHT,
        1,
        1,
      );
      if (extension.settings.get_boolean("settings-button")) {
        const settingsButton = new SettingsButton(extension);
        actionLayout.attach_next_to(
          settingsButton,
          advancedButton,
          Clutter.GridPosition.RIGHT,
          1,
          1,
        );
      }

      this.connect("clicked", () => {
        if (this._toggle.reactive) {
          this._toggle.reactive = false;
          if (this.checked) {
            this.extension.manager.startService();
          } else {
            this.extension.manager.stopService();
          }
        } else {
          this.checked = !this.checked;
        }
      });

      extension.manager.connect(
        Signal.HOST_ADD,
        (manager, device) => {
          this.subtitle = device.name;
        },
      );

      extension.manager.connect(
        Signal.SERVICE_CHANGE,
        (manager, state) => {
          switch (state) {
            case ServiceState.USER_ACTIVE:
              this._toggle.reactive = true;
              this.checked = true;
              break;
            case ServiceState.SYSTEM_ACTIVE:
              this._toggle.reactive = false;
              this.checked = true;
              break;
            case ServiceState.USER_STOPPED:
              this._toggle.reactive = true;
              this.checked = false;
              break;
            case ServiceState.SYSTEM_STOPPED:
              this._toggle.reactive = false;
            case ServiceState.ERROR:
              this.checked = false;
              break;
          }
        },
      );

      extension.manager.connect(Signal.ERROR, (manager, error) => {
        switch (error.type) {
          case Error.DAEMON:
            this.set({ reactive: true, checked: false });
            break;
        }
      });
    }
  },
);

export const SyncthingIndicatorQuickSetting = GObject.registerClass(
  class SyncthingIndicatorQuickSetting extends QuickSettings.SystemIndicator {
    _init(extension) {
      super._init();

      this.toggle = new SyncthingIndicatorToggle(extension);
      this.quickSettingsItems.push(this.toggle);

      this.panel = new SyncthingPanel(extension, this.toggle.menu);
      this.panel.showAutostartSwitch(
        extension.settings.get_boolean("use-systemd") &&
          extension.settings.get_boolean("auto-start"),
      );
      this.panel.icon.addActor(this._addIndicator());
      this.panel.icon.addActor(this.toggle);
      this.panel.icon.addActor(this.toggle.menu._headerIcon);
    }

    destroy() {
      this.toggle.menu.destroy();
      this.panel.icon.destroy();
      this.quickSettingsItems.forEach((item) => item.destroy());
      super.destroy();
    }

    open(animate) {
      this.panel.open(false);
    }

    close() {
      this.panel.close();
    }
  },
);
