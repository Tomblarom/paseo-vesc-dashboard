// SPDX-License-Identifier: GPL-3.0-or-later
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [root, host, vesc, build] = process.argv.slice(2);
const read = (file) => readFileSync(file, "utf8");

function replacePinned(source, before, after) {
  if (source.split(before).length !== 2) throw new Error(`Pinned source changed near ${before}`);
  return source.replace(before, () => after);
}

const interfacePath = join(vesc, "vescinterface.cpp");
const lifetimePatch = read(join(host, "patches", "vescinterface-lifetime.patch"));
const patched = replacePinned(
  read(interfacePath),
  lifetimePatch.match(/^-(?!-)(.*)$/m)[1],
  lifetimePatch.match(/^\+(?!\+)(.*)$/m)[1],
);
const connect = "void VescInterface::connectTcp(QString server, int port)\n{";
const socketAdoption = `
    // The launcher passes a connected TCP socket as stdin inside the network namespace.
    // No new connection from QML can reuse the descriptor.
    if (qEnvironmentVariableIsSet("VESC_PREVIEW_CONNECTED_SOCKET")) {
        static bool adopted = false;
        if (adopted || server != "127.0.0.1") return;
        adopted = true;
        mLastTcpServer = server;
        mLastTcpPort = port;
        if (mTcpSocket->setSocketDescriptor(0, QAbstractSocket::ConnectedState))
            tcpInputConnected();
        return;
    }
`;
writeFileSync(join(build, "vescinterface.cpp"), replacePinned(patched, connect, connect + socketAdoption));

const controller = '#include "settings-request.h"\n' + read(join(host, "src", "hostcontroller.cpp"));
const allowlist = "command == COMM_CUSTOM_APP_DATA || command == COMM_GET_VALUES_SETUP || command == COMM_GET_VALUES_SETUP_SELECTIVE;";
const narrowerAllowlist = `command == COMM_GET_VALUES || command == COMM_GET_VALUES_SELECTIVE ||
                command == COMM_GET_VALUES_SETUP || command == COMM_GET_VALUES_SETUP_SELECTIVE;
        // These exact read requests are used by the public VESC E-Bike UI.
        // Arbitrary custom payloads can represent writes in controller scripts.
        const auto appRead = bytes.mid(at + 1);
        static const QList<QByteArray> appReads = {
            QByteArray("(assist-settings-send)") + '\\0',
            QByteArray("(bike-capabilities-send)") + '\\0',
            QByteArray("(bike-state-send)") + '\\0',
            QByteArray("(bike-service-status)") + '\\0',
            QByteArray("(bike-settings-send 'service)") + '\\0',
            QByteArray("(bike-settings-send 'controller)") + '\\0',
            QByteArray("(bike-settings-send 'bike)") + '\\0',
        };
        const bool previewAllowed = allowed || (command == COMM_CUSTOM_APP_DATA &&
            (appReads.contains(appRead) || PreviewSettings::parse(appRead).action != PreviewSettings::Action::Invalid));`;
const previewController = replacePinned(controller, allowlist, narrowerAllowlist);
const previewGateway = replacePinned(
  previewController, "if (!routeOk || !allowed || !boundedAppData)",
  "if (!routeOk || !previewAllowed || !boundedAppData)",
);
const readOnlyDownload = replacePinned(
  previewGateway,
  "        const bool allowed = command == COMM_FW_VERSION",
  `        // Only identity and QML download can reach the device in Demo.
        // The dashboard will be instantiated on a new loopback connection.
        if (qEnvironmentVariableIsSet("VESC_PREVIEW_DEMO_DOWNLOAD") &&
                (!routeOk || (command != COMM_FW_VERSION &&
                command != COMM_GET_QML_UI_APP && command != COMM_GET_QML_UI_HW))) return;
        const bool allowed = command == COMM_FW_VERSION`,
);
const demoController = replacePinned(
  readOnlyDownload.replace('#include "settings-request.h"\n',
    '#include "settings-request.h"\nbool previewHandleDownloadedQml(const QByteArray &source);\n'),
  "if (current(epoch)) loadSource(source);",
  "if (current(epoch) && !previewHandleDownloadedQml(source)) loadSource(source);",
);
// Landscape cockpit: both serve paths (simulator fixture and controller
// download) converge on loadSource, so one hook applies the platform shim in
// native/renderer.cpp to the in-memory copy. Sources stay untouched.
const loadSourceDef = "void HostController::loadSource(const QByteArray &source) {";
const withCockpitDecl = replacePinned(
  demoController, loadSourceDef,
  "QByteArray previewCockpitSource(const QByteArray &source);\n\n" + loadSourceDef,
);
writeFileSync(join(build, "hostcontroller.cpp"), replacePinned(
  withCockpitDecl, '+ source, QUrl("qrc:/host/Controller.qml")',
  '+ previewCockpitSource(source), QUrl("qrc:/host/Controller.qml")',
));

const [dark, light] = read(join(vesc, "main.cpp"))
  .split("    if (isDark) {")[1].split("    // DPI settings")[0].split("    } else {");
const palettes = {};
for (const [theme, code] of [["dark", dark], ["light", light]]) {
  const colors = [...code.matchAll(/Utility::setAppQColor\("(\w+)",\s*QColor\((\d+),\s*(\d+),\s*(\d+)\)\);/g)];
  if (colors.length < 30) throw new Error("Pinned VESC palette format changed.");
  const values = colors.map(([, key, ...rgb]) =>
    [key, "#" + rgb.map((value) => Number(value).toString(16).padStart(2, "0")).join("")],
  );
  const config = theme === "dark" ? "qtquickcontrols2_dark.conf" : "qtquickcontrols2.conf";
  values.push(["controlAccent", read(join(vesc, "mobile", config)).match(/^Accent=\s*"(#[0-9A-Fa-f]+)"/m)[1]]);
  palettes[theme] = Object.fromEntries(values);
}
writeFileSync(join(build, "vesc-colors.json"), JSON.stringify(palettes));

const xml = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const resources = new Map([
  ["/host", ["vesc-colors.json", "host_de.qm"].map((name) => [name, join(build, name)])],
  ["/preview", [["Dashboard.qml", join(root, "native", "Dashboard.qml")]]],
]);
function addFiles(prefix, names) {
  resources.set(prefix, names.map((name) => [name, join(vesc, prefix.slice(1), name)]));
}
addFiles("/res/config", readdirSync(join(vesc, "res", "config"), { recursive: true })
  .filter((name) => name.endsWith(".xml")).sort());
addFiles("/mobile", ["DoubleSpinBox.qml"]);
addFiles("/res/qml", ["MainLoader.qml", "DynamicLoader.qml"]);
for (const prefix of ["/res", "/res/+theme_light"]) {
  addFiles(prefix, ["symbol_v_wide.png", ...readdirSync(join(vesc, prefix.slice(1), "icons"))
    .sort().map((name) => `icons/${name}`)]);
}
const groups = Array.from(resources, ([prefix, files]) =>
  `  <qresource prefix="${xml(prefix)}">\n` +
  files.map(([name, file]) => `    <file alias="${xml(name)}">${xml(file)}</file>`).join("\n") +
  "\n  </qresource>",
);
writeFileSync(join(build, "renderer.qrc"), `<RCC>\n${groups.join("\n")}\n</RCC>\n`);
