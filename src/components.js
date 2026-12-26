/* =============================================================================================================
	SyncthingIndicator
================================================================================================================

	UI components - menu items, buttons, switches, and panel containers.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Clutter from "gi://Clutter";
import Gio from "gi://Gio";
import GObject from "gi://GObject";
import St from "gi://St";

import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { gettext } from "resource:///org/gnome/shell/extensions/extension.js";

import * as Syncthing from "./syncthing.js";
import * as Utils from "./utils.js";
import { StateCutoutMask, CUTOUT_SUPPORTED } from "./mask.js";

const LOG_PREFIX = "syncthing-indicator-components:";
const STATE_ICON_SIZE = 16;
const LEGACY_BADGE_SHIFT = 8;

export const SyncthingPanelIcon = GObject.registerClass(
  class SyncthingPanelIcon extends St.Icon {
    _init(extension) {
      super._init({
        icon_size: 18,
      });

      this._destroyed = false;
      const iconPath = extension.metadata.path + "/icons/";
      this._showState = extension.settings.get_boolean("icon-state");

      this._actors = [this];
      this._idleGIcon = Gio.icon_new_for_string(
        iconPath + "syncthing-idle-symbolic.svg",
      );
      if (this._showState) {
        this._workingGIcon = Gio.icon_new_for_string(
          iconPath + "syncthing-working-symbolic.svg",
        );
        this._pausedGIcon = Gio.icon_new_for_string(
          iconPath + "syncthing-paused-symbolic.svg",
        );
        this._disconnectedGIcon = Gio.icon_new_for_string(
          iconPath + "syncthing-disconnected-symbolic.svg",
        );
        this.setGIcon(this._disconnectedGIcon);
      } else {
        this.setGIcon(this._idleGIcon);
      }

      extension.manager.connect(
        Syncthing.Signal.HOST_ADD,
        (manager, device) => {
          device.connect(Syncthing.Signal.STATE_CHANGE, (device, state) => {
            this.setState(state);
          });
        },
      );

      extension.manager.connect(
        Syncthing.Signal.SERVICE_CHANGE,
        (manager, state) => {
          switch (state) {
            case Syncthing.ServiceState.USER_STOPPED:
            case Syncthing.ServiceState.SYSTEM_STOPPED:
            case Syncthing.ServiceState.ERROR:
              this.setState(Syncthing.State.DISCONNECTED);
              break;
          }
        },
      );
    }

    setState(state) {
      if (!this._showState) return;
      switch (state) {
        case Syncthing.State.SYNCING:
        case Syncthing.State.SCANNING:
          this.setGIcon(this._workingGIcon);
          break;
        case Syncthing.State.PAUSED:
          this.setGIcon(this._pausedGIcon);
          break;
        case Syncthing.State.UNKNOWN:
        case Syncthing.State.DISCONNECTED:
          this.setGIcon(this._disconnectedGIcon);
          break;
        default:
          this.setGIcon(this._idleGIcon);
          break;
      }
    }

    addActor(actor) {
      actor.gicon = this._activeIcon;
      this._actors.push(actor);
    }

    setGIcon(gicon) {
      if (this._destroyed || this._activeIcon === gicon) return;
      this._activeIcon = gicon;
      this._actors = this._actors.filter((actor) => {
        if (actor) {
          actor.gicon = gicon;
          return true;
        }
        return false;
      });
    }

    destroy() {
      this._destroyed = true;
      super.destroy();
    }
  },
);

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

    extension.manager.connect(Syncthing.Signal.ERROR, (manager, error) => {
      if (this._notifiedErrors.has(error.type)) return;
      this._notifiedErrors.add(error.type);
      let errorText = this._i18n._("unknown-error");
      switch (error.type) {
        case Syncthing.Error.DAEMON:
          errorText = this._i18n._("daemon-error");
          break;
        case Syncthing.Error.SERVICE:
          errorText = this._i18n._("service-error");
          break;
        case Syncthing.Error.STREAM:
          errorText = this._i18n._("decoding-error");
          break;
        case Syncthing.Error.CONNECTION:
          errorText = this._i18n._("connection-error");
          break;
        case Syncthing.Error.CONFIG:
          errorText = this._i18n._("config-error");
          break;
      }
      Main.notifyError(this._i18n._("syncthing-indicator"), errorText);
    });

    extension.manager.connect(
      Syncthing.Signal.SERVICE_CHANGE,
      (manager, state) => {
        switch (state) {
          case Syncthing.ServiceState.CONNECTED:
          case Syncthing.ServiceState.USER_ACTIVE:
          case Syncthing.ServiceState.SYSTEM_ACTIVE:
            this._notifiedErrors.clear();
            break;
        }
      },
    );

    extension.manager.connect(
      Syncthing.Signal.PENDING_REQUEST,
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

export const SwitchMenuItem = GObject.registerClass(
  class SwitchMenuItem extends PopupMenu.PopupSwitchMenuItem {
    _init(title, active, menu) {
      super._init(title, active, menu);
      this._switchSignalID = 0;
    }

    activate(event) {
      if (this._switch.mapped) this.toggle();
    }

    _attachSwitchSignal() {
      this._switchSignalID = this.connect("toggled", this._process.bind(this));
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

export const SectionMenu = GObject.registerClass(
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
        Syncthing.Signal.SERVICE_CHANGE,
        (manager, state) => {
          switch (state) {
            case Syncthing.ServiceState.CONNECTED:
              this.setSensitive(true);
              this.visible = true;
              break;
            case Syncthing.ServiceState.DISCONNECTED:
              this.removeSectionItems();
              this.setSensitive(false);
              this.visible = false;
              break;
          }
        },
      );

      extension.manager.connect(
        Syncthing.Signal.FOLDER_ADD,
        (manager, folder) => {
          this.addSectionItem(new FolderMenuItem(folder, this._iconPath));
        },
      );
    }
  },
);

export const StateIcon = GObject.registerClass(
  class StateIcon extends St.Widget {
    _init(icon, state, iconPath) {
      const badgeX = CUTOUT_SUPPORTED ? 0 : LEGACY_BADGE_SHIFT;
      super._init({
        width: STATE_ICON_SIZE + badgeX,
        height: STATE_ICON_SIZE,
        y_align: Clutter.ActorAlign.CENTER,
      });
      this.icon = icon;
      if (icon.get_parent()) icon.get_parent().remove_child(icon);
      this.add_child(icon);
      if (CUTOUT_SUPPORTED)
        StateCutoutMask.applyToIcon(icon, iconPath, STATE_ICON_SIZE);
      this._stateBadge = new St.Widget({
        width: STATE_ICON_SIZE,
        height: STATE_ICON_SIZE,
        x: badgeX,
        style_class: "syncthing-state-badge " + state,
      });
      this.add_child(this._stateBadge);
    }

    setState(state) {
      this._stateBadge.style_class = "syncthing-state-badge " + state;
    }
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
        this._folder.connect(Syncthing.Signal.STATE_CHANGE, (folder, state) => {
          this._stateIcon.setState(state);
        }),
        this._folder.connect(Syncthing.Signal.NAME_CHANGE, (folder, name) => {
          this.label.text = name;
        }),
        this._folder.connect(Syncthing.Signal.DESTROY, (folder) => {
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
        Syncthing.Signal.SERVICE_CHANGE,
        (manager, state) => {
          switch (state) {
            case Syncthing.ServiceState.CONNECTED:
              this._toggleVisibility(true);
              break;
            case Syncthing.ServiceState.DISCONNECTED:
              this.removeSectionItems();
              this._toggleVisibility(false);
              break;
          }
        },
      );

      extension.manager.connect(
        Syncthing.Signal.DEVICE_ADD,
        (manager, device) => {
          this.addSectionItem(new DeviceMenuItem(device, this._iconPath));
        },
      );

      extension.manager.connect(
        Syncthing.Signal.HOST_ADD,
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
        this._host.connect(Syncthing.Signal.STATE_CHANGE, (device, state) => {
          this._stateIcon.setState(state);
        }),
        this._host.connect(Syncthing.Signal.NAME_CHANGE, (device, name) => {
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
        Syncthing.Signal.STATE_CHANGE,
        (device) => {
          let state = device.state;
          this._detachSwitchSignal();
          switch (state) {
            case Syncthing.State.DISCONNECTED:
              this.setSensitive(false);
              this.setToggleState(false);
              break;
            case Syncthing.State.PAUSED:
              this.setSensitive(true);
              this.setToggleState(false);
              break;
            default:
              this.setSensitive(true);
              this.setToggleState(true);
              break;
          }
          this._attachSwitchSignal();
          this._stateIcon.setState(state);
        },
      );

      const nameId = this._device.connect(
        Syncthing.Signal.NAME_CHANGE,
        (device, name) => {
          this.label.text = name;
        },
      );

      const destroyId = this._device.connect(Syncthing.Signal.DESTROY, () => {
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
        Syncthing.Signal.SERVICE_CHANGE,
        (manager, state) => {
          switch (state) {
            case Syncthing.ServiceState.CONNECTED:
              this.visible = false;
              break;
            case Syncthing.ServiceState.DISCONNECTED:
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
        Syncthing.Signal.SERVICE_CHANGE,
        (manager, state) => {
          this._detachSwitchSignal();
          switch (state) {
            case Syncthing.ServiceState.USER_ACTIVE:
              this.setSensitive(true);
              this.setToggleState(true);
              break;
            case Syncthing.ServiceState.SYSTEM_ACTIVE:
              this.setSensitive(false);
              this.setToggleState(true);
              break;
            case Syncthing.ServiceState.USER_STOPPED:
              this.setSensitive(true);
              this.setToggleState(false);
              break;
            case Syncthing.ServiceState.SYSTEM_STOPPED:
              this.setSensitive(false);
            case Syncthing.ServiceState.ERROR:
              this.setToggleState(false);
              break;
          }
          this._attachSwitchSignal();
        },
      );

      extension.manager.connect(Syncthing.Signal.ERROR, (manager, error) => {
        this._detachSwitchSignal();
        switch (error.type) {
          case Syncthing.Error.DAEMON:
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
        Syncthing.Signal.SERVICE_CHANGE,
        (manager, state) => {
          this._detachSwitchSignal();
          switch (state) {
            case Syncthing.ServiceState.USER_ENABLED:
              this.setSensitive(true);
              this.setToggleState(true);
              break;
            case Syncthing.ServiceState.SYSTEM_ENABLED:
              this.setSensitive(false);
              this.setToggleState(true);
              break;
            case Syncthing.ServiceState.USER_DISABLED:
              this.setSensitive(true);
              this.setToggleState(false);
              break;
            case Syncthing.ServiceState.SYSTEM_DISABLED:
              this.setSensitive(false);
            case Syncthing.ServiceState.ERROR:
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

export const RescanButton = GObject.registerClass(
  class RescanButton extends St.Button {
    _init(extension) {
      this._i18n = new Utils.I18N(extension, gettext);
      super._init({
        style_class: "icon-button",
        can_focus: true,
        icon_name: "view-refresh-symbolic",
        accessible_name: this._i18n._("rescan"),
        reactive: false,
      });

      this.extension = extension;

      this.connect("clicked", () => {
        this.extension.indicator.open(true);
        this.extension.manager.rescan();
      });

      extension.manager.connect(
        Syncthing.Signal.SERVICE_CHANGE,
        (manager, state) => {
          switch (state) {
            case Syncthing.ServiceState.CONNECTED:
              this.reactive = true;
              break;
            case Syncthing.ServiceState.DISCONNECTED:
              this.reactive = false;
              break;
          }
        },
      );
    }
  },
);

export const AdvancedButton = GObject.registerClass(
  class AdvancedButton extends St.Button {
    _init(extension) {
      this._i18n = new Utils.I18N(extension, gettext);
      super._init({
        style_class: "icon-button",
        can_focus: true,
        icon_name: "system-run-symbolic",
        accessible_name: this._i18n._("web-interface"),
        reactive: false,
      });

      this.extension = extension;

      this.connect("clicked", () => {
        Gio.AppInfo.launch_default_for_uri(
          this.extension.manager.serviceURI,
          null,
        );
        this.extension.indicator.close();
      });

      extension.manager.connect(
        Syncthing.Signal.SERVICE_CHANGE,
        (manager, state) => {
          switch (state) {
            case Syncthing.ServiceState.CONNECTED:
              this.reactive = true;
              break;
            case Syncthing.ServiceState.DISCONNECTED:
              this.reactive = false;
              break;
          }
        },
      );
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
