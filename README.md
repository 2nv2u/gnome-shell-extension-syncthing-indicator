# <img src="src/icons/syncthing-indicator.svg" height="32"> GNOME Shell - Syncthing Indicator

## Desktop indicator for monitoring and controlling Syncthing from the GNOME shell panel

The icon shows the overall state at a glance, and badges mark each folder and device in the menu as in sync, scanning or errored.
From the menu you can rescan folders, open the Syncthing web interface, and when SystemD is available, start or stop the service and enable autostart.
A quick-settings toggle, endpoint and API key config in a preferences window cover the rest.

What is [Syncthing](https://syncthing.net/)?

Please note that this extension does not install Syncthing itself, refer the guide on the Syncthing website for more information

<table align="center">
  <tr>
    <td valign="top"><img src="screenshot-panel.png" alt="Panel menu with folder states in GNOME shell 51 with Blur my Shell" width="276"><br><em>Panel menu with folder states</em></td>
    <td valign="top"><img src="screenshot-quick-settings.png" alt="Quick settings with device states GNOME shell 51 with Blur my Shell" width="345"><br><em>Quick settings with device states</em></td>
  </tr>
</table>

## Features

- Panel indicator showing the Syncthing state
- Menu with folders and devices, each with its own state badge
- Rescan folders and open the Syncthing web interface from the menu
- Start/stop the service and enable autostart when SystemD is available
- Quick settings toggle and a preferences window

## Installation from gnome extension website

https://extensions.gnome.org/extension/1070/syncthing-indicator/

## Manual installation

1.  `git clone https://github.com/2nv2u/gnome-shell-extension-syncthing-indicator.git`
1.  `./gnome-shell-extension-syncthing-indicator/install.sh`
1.  Restart shell or log out & log in

## Debugging during development

`clear && export G_MESSAGES_DEBUG=all && dbus-run-session -- gnome-shell --devkit --wayland | grep syncthing-indicator`