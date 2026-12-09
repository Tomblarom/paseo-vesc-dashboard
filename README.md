# VESC Dashboard for Paseo

Open **Open VESC dashboard** in the workspace Command Center. Select **Connect
VESC** for the controller attached to the Paseo host or **Simulator** for the QML
from the configured `ebike_pkg` checkout with synthetic telemetry. Select **Demo**
to play a looping ride. Press the active button again to end its preview.

## Load a controller dashboard

The renderer downloads App QML, or Hardware QML when App QML is absent, from a
direct VESC target and loads it into Qt on the Paseo host. Tap, click or drag
inside the live image to operate the loaded QML. The floating **Full** button
opens the same session full screen. Close it with **Close**, Android Back or Web
Escape. In Paseo desktop and web, click a numeric or text field in the preview
and type with the keyboard, including Unicode text; Tab and Shift+Tab move
between fields. Ctrl+A or Command+A selects the field contents, and Enter
lets the QML form finish editing. The demo accepts clicks only. Keyboard shortcuts outside the preview stay
with Paseo. The viewport fills the visible panel height when the preview starts and
when the available height changes. Drag the grip on the lower edge to adjust
the Qt viewport height in either view. Its width follows the space in Paseo.
The preview renders at the display's pixel density where the renderer's bounded
frame size permits it; larger viewports may be displayed smaller to avoid
upscaling.
In landscape, a floating **Cockpit** button switches a platform-selecting
dashboard to the mobile driving view; **Setup** switches back to the desktop
configuration. Portrait views are unaffected. Switching restarts the renderer;
the full screen view shows its starting state or renderer error until the
first frame arrives.

The native transport permits identity, discovery, QML and telemetry requests,
the known legacy E-Bike UI reads, and the E-Bike settings protocol. A dashboard
can list and read settings, send edits, and request a controller configuration
store. The preview checks the exact request format and the controller validates
the keys and values. Use Connect VESC with dashboard QML you trust.

Connect the controller via USB to the Paseo host. Each **Connect VESC** creates
a temporary serial bridge on that host. The VESC must expose QML on the connected
target.
One preview runs per host. The panel that started it controls input, viewport
size and stop. The host stops a VESC or Simulator preview after 30 seconds
without polling from that panel.

## Simulate the current branch

The simulator looks for `ebike.qml` and then `ebike_dashboard.qml` at the root of
the configured checkout. Stop and start again after switching branches or editing
QML. The simulator supplies sample settings for compatible dashboards. Settings
edits only affect the current simulator session. Without a configured checkout,
the simulator uses the built-in dashboard.

## Play the demo ride

Select **Demo** from an idle panel or from Simulator to use the configured
simulation QML. With an empty Simulation checkout, Demo uses the built-in
dashboard. To demonstrate the QML installed on a controller, open **Connect VESC**
first, then select **Demo**. The plugin downloads the device QML over a read-only
connection and releases USB before running that QML against the simulator. The
demo uses the view variant selected at launch. Select **Cockpit** before starting
Demo if you want to show the landscape cockpit.

The ride loops through assist levels 0–5, turns the light on and off, brakes to a
stop, and demonstrates walk assist. Speed, motor RPM, current, voltage, cadence
and pedal torque change smoothly. The simulator supplies the telemetry, bike
state and settings. Edits and **Store** affect only the temporary demo session.
Physical controls and telemetry have no effect on the preview, and Demo sends no
motor or settings commands to the controller.

Select **Stop demo** to end the run. The demo keeps running when you close or
reload the panel, and any panel on the same host can stop it. Stopping returns
the panel to idle.

## Build and install

Requires Paseo 0.11.2 or later, Node.js 20 or later, and a Linux daemon with
Bubblewrap and unprivileged user namespaces. The native build uses Qt 5.15, qmake,
the Qt GUI private headers, a C++ compiler, and zlib. For Debian 13 the packages are
`build-essential`, `git`, `qtbase5-dev`, `qtbase5-private-dev`,
`qtdeclarative5-dev`, `qtquickcontrols2-5-dev`, `qttools5-dev-tools`,
`zlib1g-dev`, `pkg-config`, `bubblewrap`, `socat`, `qml-module-qtquick2`,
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
c++ -std=c++14 tests/demo-ride.cpp -o .local/build/demo-ride-test
.local/build/demo-ride-test
c++ -std=c++14 -fPIC tests/settings-request.cpp $(pkg-config --cflags --libs Qt5Core) -o .local/build/settings-request-test
.local/build/settings-request-test
paseo plugin install "$PWD"
```

In Paseo's host settings, open **VESC Dashboard** and set **Renderer checkout** to
this plugin's absolute path. Enter the controller's serial path as **VESC device**
and the absolute path to `ebike_pkg` as **Simulation checkout**. After source
changes, rebuild as needed and run `paseo plugin reload paseo-vesc-dashboard`. The native
build keeps its pinned sources and build products in `.local/`.

The [VESC QML Host](https://github.com/Tomblarom/vesc_qml_host) and
[VESC Tool](https://github.com/vedderb/vesc_tool) provide the Qt and VESC protocol
code. This plugin is licensed under GPL-3.0-or-later.
