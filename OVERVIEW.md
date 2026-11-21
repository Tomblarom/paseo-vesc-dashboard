VESC Dashboard shows a live preview of a VESC controller's Qt QML dashboard in a
Paseo workspace. Open it from the Command Center. The simulator loads QML from
the current branch of the configured `ebike_pkg` checkout and supplies synthetic
telemetry.

For controller data, use Connect VESC. The preview uses the host-configured
device through a managed loopback bridge that only the session owns. The
renderer downloads the dashboard from the connected VESC and loads it in Qt in
a Linux sandbox. Use clicks or touch gestures in the live view, open it full
screen, or drag the handle on the lower viewport edge to change its
height; the viewport refits to fill the window.

Requires Paseo 0.11.2 or later, a Linux daemon with Bubblewrap, Qt 5.15,
socat, and a built renderer. Save the renderer checkout path, the VESC device,
and optionally the simulation checkout in the plugin's host settings.
