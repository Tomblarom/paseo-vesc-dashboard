VESC Dashboard shows a live preview of a VESC controller's Qt QML dashboard in a
Paseo workspace. Open it from the Command Center. The built-in simulator shows
changing telemetry without a controller.

For controller data, connect a serial or TCP bridge on the Paseo host and enter
its loopback port. The renderer downloads the dashboard from the connected VESC
and runs it in a Linux sandbox. Paseo displays the images without forwarding
touch or keyboard input to the dashboard.

Requires Paseo 0.11.2 or later, a Linux daemon with Bubblewrap and Qt 5.15, and a
built renderer. Save the renderer checkout path in the plugin's host settings.
