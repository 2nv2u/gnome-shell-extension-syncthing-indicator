/* =============================================================================================================
	SyncthingIndicator
================================================================================================================

	Preferences window - extension settings and configuration.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================= */

import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";

import {
  ExtensionPreferences,
  gettext,
} from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

import * as Utils from "./utils.js";
import Config from "./config.js";

const LOG_PREFIX = "syncthing-indicator-prefs:";

export default class SyncthingIndicatorExtensionPreferences extends ExtensionPreferences {
  fillPreferencesWindow(window) {
    this._window = window;
    this._i18n = new Utils.I18N(this, gettext);
    this._window.connect("close-request", () => {
      this._i18n.destroy();
      this._i18n = null;
      this._window = null;
    });

    const iconTheme = Gtk.IconTheme.get_for_display(window.get_display());
    const iconsDirectory = this.dir.get_child("icons").get_path();
    iconTheme.add_search_path(iconsDirectory);

    this._general();
  }

  _general() {
    const page = new Adw.PreferencesPage();
    this._window.add(page);

    const aboutButton = new Gtk.Button({
      child: new Adw.ButtonContent({
        icon_name: "help-about-symbolic",
      }),
    });
    // TODO: Revisit
    const pagesStack = page.get_parent();
    const contentStack = pagesStack.get_parent().get_parent();
    const preferences = contentStack.get_parent();
    const headerBar = preferences
      .get_first_child()
      .get_next_sibling()
      .get_first_child()
      .get_first_child()
      .get_first_child();
    headerBar.pack_start(aboutButton);
    aboutButton.connect("clicked", () => {
      this.showAbout();
    });

    const settings = this.getSettings("org.gnome.shell.extensions.syncthing");
    const config = new Config(settings, true);

    const settingsGroup = new Adw.PreferencesGroup({
      title: this._i18n._("settings-group-title"),
      description: this._i18n._("settings-group-description"),
    });
    page.add(settingsGroup);

    const menuTypesModel = new Gtk.StringList();
    menuTypesModel.append(this._i18n._("quick-settings"));
    menuTypesModel.append(this._i18n._("main-panel"));

    const typeCombo = new Adw.ComboRow({
      title: this._i18n._("menu-type-title"),
      subtitle: this._i18n._("menu-type-subtitle"),
      model: menuTypesModel,
    });
    settings.bind("menu", typeCombo, "selected", Gio.SettingsBindFlags.DEFAULT);
    settingsGroup.add(typeCombo);

    const iconStateSwitch = new Adw.SwitchRow({
      title: this._i18n._("icon-state-title"),
      subtitle: this._i18n._("icon-state-subtitle"),
    });
    settings.bind(
      "icon-state",
      iconStateSwitch,
      "active",
      Gio.SettingsBindFlags.DEFAULT,
    );
    settingsGroup.add(iconStateSwitch);

    const settingsButtonSwitch = new Adw.SwitchRow({
      title: this._i18n._("setting-button-title"),
      subtitle: this._i18n._("setting-button-subtitle"),
    });
    settings.bind(
      "settings-button",
      settingsButtonSwitch,
      "active",
      Gio.SettingsBindFlags.DEFAULT,
    );
    settingsGroup.add(settingsButtonSwitch);

    const useSysDItemSwitch = new Adw.SwitchRow({
      title: this._i18n._("use-sysd-item"),
      subtitle: this._i18n._("use-sysd-item-subtitle"),
    });
    settings.bind(
      "use-systemd",
      useSysDItemSwitch,
      "active",
      Gio.SettingsBindFlags.DEFAULT,
    );
    settingsGroup.add(useSysDItemSwitch);

    const autoStartItemSwitch = new Adw.SwitchRow({
      title: this._i18n._("auto-start-item"),
      subtitle: this._i18n._("auto-start-item-subtitle"),
    });
    settings.bind(
      "use-systemd",
      autoStartItemSwitch,
      "visible",
      Gio.SettingsBindFlags.BOOLEAN,
    );
    settings.bind(
      "auto-start",
      autoStartItemSwitch,
      "active",
      Gio.SettingsBindFlags.DEFAULT,
    );
    settingsGroup.add(autoStartItemSwitch);

    const autoGroup = new Adw.PreferencesGroup({
      title: this._i18n._("auto-config-group-title"),
      description: this._i18n._("auto-config-group-description"),
    });
    page.add(autoGroup);

    const autoConfigSwitch = new Adw.SwitchRow({
      title: this._i18n._("auto-config-title"),
      subtitle: this._i18n._("auto-config-subtitle"),
    });
    settings.bind(
      "auto-config",
      autoConfigSwitch,
      "active",
      Gio.SettingsBindFlags.DEFAULT,
    );
    autoGroup.add(autoConfigSwitch);

    const configFileView = new Adw.ActionRow({
      title: this._i18n._("config-file-title"),
      subtitle: this._i18n._("unknown"),
    });
    settings.bind(
      "auto-config",
      configFileView,
      "visible",
      Gio.SettingsBindFlags.DEFAULT,
    );
    autoGroup.add(configFileView);

    const serviceAddressView = new Adw.ActionRow({
      title: this._i18n._("service-uri-title"),
      subtitle: this._i18n._("unknown"),
    });
    settings.bind(
      "auto-config",
      serviceAddressView,
      "visible",
      Gio.SettingsBindFlags.DEFAULT,
    );
    autoGroup.add(serviceAddressView);

    const apiKeyView = new Adw.ActionRow({
      title: this._i18n._("api-key-title"),
      subtitle: this._i18n._("unknown"),
    });
    settings.bind(
      "auto-config",
      apiKeyView,
      "visible",
      Gio.SettingsBindFlags.DEFAULT,
    );
    autoGroup.add(apiKeyView);

    config
      .load()
      .then(() => {
        configFileView.subtitle =
          config.filePath != null
            ? config.filePath.path
            : this._i18n._("unknown");
        serviceAddressView.subtitle =
          config.fileURI != null ? config.fileURI : this._i18n._("unknown");
        apiKeyView.subtitle =
          config.fileApiKey != null
            ? config.fileApiKey
            : this._i18n._("unknown");
      })
      .catch((error) => {
        console.error(LOG_PREFIX, "config load failed", error.message);
      });

    const serviceAddressEntry = new Adw.EntryRow({
      title: this._i18n._("service-uri-title"),
      tooltip_text: this._i18n._("service-uri-tooltip"),
      show_apply_button: true,
    });
    settings.bind(
      "auto-config",
      serviceAddressEntry,
      "visible",
      Gio.SettingsBindFlags.INVERT_BOOLEAN,
    );
    settings.bind(
      "service-uri",
      serviceAddressEntry,
      "text",
      Gio.SettingsBindFlags.DEFAULT,
    );
    autoGroup.add(serviceAddressEntry);

    const apiKeyEntry = new Adw.EntryRow({
      title: this._i18n._("api-key-title"),
      tooltip_text: this._i18n._("api-key-tooltip"),
      show_apply_button: true,
    });
    settings.bind(
      "auto-config",
      apiKeyEntry,
      "visible",
      Gio.SettingsBindFlags.INVERT_BOOLEAN,
    );
    settings.bind(
      "api-key",
      apiKeyEntry,
      "text",
      Gio.SettingsBindFlags.DEFAULT,
    );
    autoGroup.add(apiKeyEntry);
  }

  showAbout() {
    const about_window = new Adw.AboutWindow({
      transient_for: this._window,
      modal: true,
    });
    about_window.set_application_icon("syncthing-indicator");
    about_window.set_application_name(this._i18n._("syncthing-indicator"));
    about_window.set_version(`${this.metadata.version}`);
    about_window.set_developer_name("2nv2u");
    about_window.set_issue_url(this.metadata.url + "/issues");
    about_window.set_website(this.metadata.url);
    about_window.set_license_type(Gtk.License.GPL_3_0);
    about_window.set_copyright(this._i18n._("copyright") + " © 2026 2nv2u");
    about_window.show();
  }
}
