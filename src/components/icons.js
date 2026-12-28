/* =============================================================================================================
	SyncthingIcons
================================================================================================================

	Icon widgets - the per-item state badge icon and the panel indicator
	icon, plus the shared icon sizing.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Clutter from "gi://Clutter";
import Gio from "gi://Gio";
import GObject from "gi://GObject";
import St from "gi://St";

import { Signal, State } from "../syncthing/items.js";
import { ServiceState } from "../syncthing/http.js";
import { StateCutoutMask, CUTOUT_SUPPORTED } from "../mask.js";

export const STATE_ICON_SIZE = 16;
const LEGACY_BADGE_SHIFT = 8;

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
        Signal.HOST_ADD,
        (manager, device) => {
          device.connect(Signal.STATE_CHANGE, (device, state) => {
            this.setState(state);
          });
        },
      );

      extension.manager.connect(
        Signal.SERVICE_CHANGE,
        (manager, state) => {
          switch (state) {
            case ServiceState.USER_STOPPED:
            case ServiceState.SYSTEM_STOPPED:
            case ServiceState.ERROR:
              this.setState(State.DISCONNECTED);
              break;
          }
        },
      );
    }

    setState(state) {
      if (!this._showState) return;
      switch (state) {
        case State.SYNCING:
        case State.SCANNING:
          this.setGIcon(this._workingGIcon);
          break;
        case State.PAUSED:
          this.setGIcon(this._pausedGIcon);
          break;
        case State.UNKNOWN:
        case State.DISCONNECTED:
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
