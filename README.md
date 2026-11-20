# VESC Dashboard for Paseo

Open **Open VESC dashboard** in the workspace Command Center. **Start simulator**
shows changing speed, voltage and motor temperature from a built-in QML dashboard.
**Stop** ends the preview and releases its connection.

## Load a controller dashboard

The renderer downloads App QML, or Hardware QML when App QML is absent, from a
direct VESC target. It displays the resulting Qt view as live images. The viewer
does not forward input. The native transport permits identity, discovery, QML and
telemetry requests. It also permits the known read requests of the VESC E-Bike UI.

- For USB connected to the browser's computer, open **USB serial** in Paseo,
  connect to the VESC, and copy the temporary loopback TCP port. Keep the browser
  connection open and release any other host tool using the bridge.
- For USB connected to the Linux host, use an existing loopback bridge. With
  `socat`, first check the device path and stop any other serial client. For a VESC
  at `/dev/ttyACM0`, the following bridge stays in the foreground for the preview.

  ```bash
  clear
  socat TCP4-LISTEN:5555,bind=127.0.0.1,reuseaddr OPEN:/dev/ttyACM0,rawer,echo=0,b115200
  ```

In the panel, enter the bridge port, confirm that you trust the dashboard, then
select **Start loopback TCP**. The VESC must expose QML on the connected target.
One preview runs per host. The owner can stop it immediately, and the host stops
it after 30 seconds without polling from that panel.

## Build and install

Requires Paseo 0.11.2 or later, Node.js 20 or later, and a Linux daemon with
Bubblewrap and unprivileged user namespaces. The native build uses Qt 5.15, qmake,
the Qt GUI private headers, a C++ compiler, and zlib. For Debian 13 the packages are
`build-essential`, `git`, `qtbase5-dev`, `qtbase5-private-dev`,
`qtdeclarative5-dev`, `qtquickcontrols2-5-dev`, `qttools5-dev-tools`,
`zlib1g-dev`, `bubblewrap`, `qml-module-qtquick2`,
`qml-module-qtquick-controls2`, `qml-module-qtquick-layouts`,
`qml-module-qtquick-window2`, `qml-module-qt-labs-settings` and `libqt5svg5`.
A device dashboard may require additional Qt QML modules.

From the plugin checkout on the daemon host, with trusted plugins enabled:

```bash
clear
npm ci
npm run build:native
npm run typecheck
npm test
paseo plugin install "$PWD"
```

In Paseo's host settings, open **VESC Dashboard** and save the absolute
checkout path as **Renderer checkout**. After source changes, rebuild as needed
and run `paseo plugin reload vesc-dashboard`. The native build keeps its pinned
sources and build products in `.local/`.

The [VESC QML Host](https://github.com/Tomblarom/vesc_qml_host) and
[VESC Tool](https://github.com/vedderb/vesc_tool) provide the Qt and VESC protocol
code. This plugin is licensed under GPL-3.0-or-later.
