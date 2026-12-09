// SPDX-License-Identifier: GPL-3.0-or-later
#include "hostcontroller.h"
#include "demo-ride.h"
#include "settings-request.h"
#include "simulator.h"
#include "uipreferences.h"

#include <QApplication>
#include <QBuffer>
#include <QCommandLineParser>
#include <QElapsedTimer>
#include <QFile>
#include <QInputMethodEvent>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QKeyEvent>
#include <QMouseEvent>
#include <QQuickItemGrabResult>
#include <QQuickItem>
#include <QQuickStyle>
#include <QQuickWindow>
#include <QSocketNotifier>
#include <QTimer>
#include <fcntl.h>
#include <sys/socket.h>
#include <unistd.h>
#include <functional>
#include <utility>
#include <cmath>

namespace {
const QSize FrameSize(480, 800);
constexpr int ControlDescriptor = 3;
constexpr int MaxControlLine = 4096;
constexpr int MinViewport = 240;
constexpr int MaxViewport = 1600;
constexpr int MaxViewportPixels = 1440000;
constexpr int MaxFrameSide = 3200;
constexpr int MaxFramePixels = 5760000;
constexpr qreal MaxPixelRatio = 3;
std::function<void(const QByteArray &)> receiveDemoSource;

void sendEvent(QFile &output, const QJsonObject &event) {
    output.write(QJsonDocument(event).toJson(QJsonDocument::Compact) + '\n');
    output.flush();
}

QByteArray encodeFrame(const QImage &image) {
    for (const auto quality : {78, 55, 35}) {
        QByteArray jpeg;
        QBuffer bytes(&jpeg);
        if (bytes.open(QIODevice::WriteOnly) && image.save(&bytes, "JPEG", quality)
                && jpeg.size() <= 3 * 1024 * 1024) return jpeg;
    }
    return {};
}

class PreviewControls {
public:
    PreviewControls(QQuickWindow &window, const HostController &host, bool keyboardEnabled)
        : window(window), host(host), keyboardEnabled(keyboardEnabled),
          reader(ControlDescriptor, QSocketNotifier::Read) {
        clock.start();
        QObject::connect(&reader, &QSocketNotifier::activated, &reader, [this] { readControls(); });
    }

    bool textInputFocused() const {
        const auto *focus = window.activeFocusItem();
        return keyboardEnabled && !host.inputLocked() && focus &&
               focus->flags().testFlag(QQuickItem::ItemAcceptsInputMethod);
    }

    QSize frameSize() const {
        return QSize(int(std::floor(window.width() * pixelRatio)),
                     int(std::floor(window.height() * pixelRatio)));
    }

private:
    void readControls() {
        char chunk[2048];
        const auto size = ::read(ControlDescriptor, chunk, sizeof(chunk));
        if (size <= 0) {
            reader.setEnabled(false);
            cancelPointer();
            return;
        }
        pending.append(chunk, size);
        int newline;
        while ((newline = pending.indexOf('\n')) >= 0) {
            if (newline <= MaxControlLine)
                apply(QJsonDocument::fromJson(pending.left(newline)).object());
            pending.remove(0, newline + 1);
        }
        if (pending.size() > MaxControlLine) {
            reader.setEnabled(false);
            cancelPointer();
        }
    }

    void apply(const QJsonObject &message) {
        if (host.stage() != "ready") return;
        const auto type = message.value("type").toString();
        if (type == "resize") {
            const auto width = message.value("width").toInt();
            const auto height = message.value("height").toInt();
            const auto ratio = message.value("pixelRatio").toDouble(1);
            if (width < MinViewport || width > MaxViewport || height < MinViewport || height > MaxViewport ||
                width * height > MaxViewportPixels || !std::isfinite(ratio) || ratio < 1 || ratio > MaxPixelRatio) return;
            const auto frameWidth = int(std::floor(width * ratio));
            const auto frameHeight = int(std::floor(height * ratio));
            if (frameWidth > MaxFrameSide || frameHeight > MaxFrameSide ||
                frameWidth * frameHeight > MaxFramePixels) return;
            if (window.size() == QSize(width, height) && pixelRatio == ratio) return;
            cancelPointer();
            pixelRatio = ratio;
            window.resize(width, height);
        } else if (type == "pointer") {
            const auto events = message.value("events").toArray();
            if (events.size() > 12) return;
            for (const auto &value : events) {
                const auto input = value.toObject();
                const auto phase = input.value("phase");
                if (phase == "key") keyboard(input);
                else if (phase == "text") commitText(input.value("text").toString());
                else pointer(input);
            }
        }
    }

    void commitText(const QString &text) {
        if (text.isEmpty() || !textInputFocused()) return;
        QInputMethodEvent event;
        event.setCommitString(text);
        QCoreApplication::sendEvent(&window, &event);
    }

    void keyboard(const QJsonObject &event) {
        static const QHash<QString, Qt::Key> editingKeys{
            {"Backspace", Qt::Key_Backspace}, {"Delete", Qt::Key_Delete}, {"Enter", Qt::Key_Return},
            {"ArrowLeft", Qt::Key_Left}, {"ArrowRight", Qt::Key_Right}, {"ArrowUp", Qt::Key_Up},
            {"ArrowDown", Qt::Key_Down}, {"Home", Qt::Key_Home}, {"End", Qt::Key_End},
            {"Tab", Qt::Key_Tab},
        };
        const auto input = event.value("key").toString();
        if (!keyboardEnabled || (input != "Tab" && !textInputFocused())) return;
        auto modifiers = event.value("shift").toBool() ? Qt::ShiftModifier : Qt::NoModifier;
        auto key = editingKeys.value(input, Qt::Key_unknown);
        QString text;
        if (input == "SelectAll") {
            key = Qt::Key_A;
            modifiers = Qt::ControlModifier;
            text = "a";
        } else if (input.size() == 1 && QStringLiteral("0123456789-.,").contains(input)) {
            key = static_cast<Qt::Key>(input.at(0).unicode());
            modifiers = Qt::NoModifier;
            text = input;
        } else if (key == Qt::Key_Tab && modifiers == Qt::ShiftModifier) {
            key = Qt::Key_Backtab;
        } else if (key == Qt::Key_unknown) {
            return;
        }

        for (auto type : {QEvent::KeyPress, QEvent::KeyRelease}) {
            QKeyEvent keyEvent(type, key, modifiers, text);
            QCoreApplication::sendEvent(&window, &keyEvent);
        }
    }

    void pointer(const QJsonObject &event) {
        const auto x = event.value("x").toDouble(-1);
        const auto y = event.value("y").toDouble(-1);
        if (x < 0 || x > 1 || y < 0 || y > 1) return;
        const QPointF position(x * (window.width() - 1), y * (window.height() - 1));
        const auto phase = event.value("phase").toString();
        if (phase == "press") {
            cancelPointer();
            pressed = true;
            sendMouse(QEvent::MouseButtonPress, position, Qt::LeftButton);
        } else if (pressed && phase == "move") {
            sendMouse(QEvent::MouseMove, position, Qt::NoButton);
        } else if (pressed && phase == "release") {
            pressed = false;
            sendMouse(QEvent::MouseButtonRelease, position, Qt::LeftButton);
        } else if (phase == "cancel") {
            cancelPointer();
        }
    }

    void cancelPointer() {
        if (!pressed) return;
        if (auto *grabber = window.mouseGrabberItem()) grabber->ungrabMouse();
        pressed = false;
        sendMouse(QEvent::MouseButtonRelease, QPointF(-1, -1), Qt::LeftButton);
    }

    void sendMouse(QEvent::Type type, const QPointF &position, Qt::MouseButton button) {
        QMouseEvent event(type, position, position, position, button,
                          pressed ? Qt::LeftButton : Qt::NoButton, Qt::NoModifier);
        event.setTimestamp(clock.elapsed());
        QCoreApplication::sendEvent(&window, &event);
    }

    QQuickWindow &window;
    const HostController &host;
    const bool keyboardEnabled;
    QSocketNotifier reader;
    QElapsedTimer clock;
    QByteArray pending;
    bool pressed = false;
    qreal pixelRatio = 1;
};

void addBikeResponse(SimNode &node, const QByteArray &request, const QByteArray &reply) {
    node.appResponses.insert(request + '\0', {reply + '\0'});
}

void configureBikeFixture(SimNode &node) {
    node.setupValues.fault_code = FAULT_CODE_NONE;
    node.appSilent = true;
    addBikeResponse(node, "(assist-settings-send)",
                    "settings 0 0.1 0.2 0.3 0.4 0.5 0.6 0.7 0.8 0.9 1.0 41 loaded 0 read");
    addBikeResponse(node, "(bike-capabilities-send)",
                    "bike-caps 1 schema=41 state=1 settings=1 distance=1 service=1"
                    " foc=1 hall=1 encoder=1 gear=0 motor-tacho=1 wheel-tacho=0"
                    " torque-zero=1 flash-interruption=1");
    addBikeResponse(node, "(bike-state-send)",
                    "bike-state 1 seq=1 uptime-ms=1000 assist=3 walk=0 scale=0.3 light=0 brake=0"
                    " speed-valid=1 stationary=0 motor-idle=1 distance-source=0 distance-valid=1"
                    " boot-m=1530 trip-m=12750 total-m=320123 distance-dirty=0 checkpoint-due=0"
                    " service=idle gear-supported=0 cadence-rpm=0 torque-nm=0 torque-v=0.8");
    addBikeResponse(node, "(bike-service-status)",
                    "bike-service 1 state=idle operation=none job=0 result=read stored=0"
                    " can-apply=0 can-store=0 can-release=0 can-recover=0");
    addBikeResponse(node, "(bike-settings-send 'bike)",
                    "bike-settings 1 bike read 0 assist-w=0.05 assist-type=0 spd-lmt-pdl=26"
                    " spd-lmt-thr=6 time-pwr-off=2 time-unlock=10 unlock-mode=1");
    addBikeResponse(node, "(bike-settings-send 'service)",
                    "bike-settings 1 service read 0 current-min=-5 current-max=25"
                    " openloop-erpm=1500 sensorless-erpm=4000");
    addBikeResponse(node, "(bike-settings-send 'controller)",
                    "bike-settings 1 controller read 0 m-motor-temp-sens-type=0"
                    " l-in-current-max=25 l-current-max=40 l-watt-max=1200");
}

void configureSettingsFixture(SimulatedAdapter &simulator, bool demo) {
    // Sample values for settings also covered by the legacy read fixtures.
    QMap<QByteArray, QByteArray> values = {
        {"assist-w", "0.05"}, {"assist-type", "0"}, {"spd-lmt-pdl", "26"},
        {"spd-lmt-thr", "6"}, {"time-pwr-off", "2"}, {"time-unlock", "10"},
        {"unlock-mode", "1"}, {"l-in-current-max", "25"}, {"l-current-max", "40"},
    };
    for (int level = 1; level <= 10; ++level)
        values.insert("assist-" + QByteArray::number(level), QByteArray::number(level / 10.0, 'f', 1));
    if (demo) {
        const QMap<QByteArray, QByteArray> bikeValues = {
            {"pdl-trq-offset", "0.8"}, {"pdl-trq-const", "40"}, {"brake-mode", "0"},
            {"spd-snr-detect", "1"}, {"m-motor-temp-sens-type", "0"},
            {"si-wheel-diameter", "0.72"}, {"si-battery-cells", "14"}, {"si-battery-ah", "20"},
        };
        for (auto it = bikeValues.cbegin(); it != bikeValues.cend(); ++it) values.insert(it.key(), it.value());
    }
    QByteArray keys = "settings-keys 1";
    for (auto it = values.cbegin(); it != values.cend(); ++it) keys += ' ' + it.key();
    addBikeResponse(simulator.nodes[-1], "(settings-keys)", keys);
    addBikeResponse(simulator.nodes[-1], "(settings-store)", "settings-result 1 store ok");

    // The pinned simulator reads appResponses immediately after this signal.
    // Keep only one dynamic reply so arbitrary accepted numbers do not grow the map.
    QObject::connect(&simulator, &SimulatedAdapter::requestObserved, &simulator,
        [&simulator, values = std::move(values), previous = QByteArray{}](const QVariantMap &event) mutable {
            if (event.value("target").toInt() != -1 || event.value("command").toInt() != COMM_CUSTOM_APP_DATA)
                return;
            const auto payload = QByteArray::fromHex(event.value("payloadHex").toByteArray());
            const auto request = PreviewSettings::parse(payload);
            if (request.action != PreviewSettings::Action::Get && request.action != PreviewSettings::Action::Set)
                return;

            QByteArray reply;
            auto value = values.find(request.key);
            if (value == values.end()) {
                reply = "settings-result 1 " + request.key + " unknown";
            } else if (request.action == PreviewSettings::Action::Get) {
                reply = "settings 1 " + request.key + '=' + value.value();
            } else {
                value.value() = request.value;
                reply = "settings-result 1 " + request.key + " ok";
            }
            auto &responses = simulator.nodes[-1].appResponses;
            responses.remove(previous);
            responses.insert(payload, {reply + '\0'});
            previous = payload;
        });
}

bool startFixture(SimulatedAdapter &simulator, const QByteArray &qml, bool bikeFixture, bool demo) {
    SimNode node;
    node.name = "Dashboard simulator";
    node.appQml = qml;
    node.setupValues = syntheticSetupValues();
    if (bikeFixture) configureBikeFixture(node);
    simulator.nodes.insert(-1, node);
    if (bikeFixture) configureSettingsFixture(simulator, demo);

    // The upstream test simulator keeps a request history. This continuous
    // preview has no consumers for it.
    QObject::connect(&simulator, &SimulatedAdapter::requestObserved, &simulator, [&] {
        simulator.requests.clear();
    });
    return simulator.start();
}

void varyTelemetry(QTimer &timer, SimulatedAdapter &simulator) {
    QObject::connect(&timer, &QTimer::timeout, &simulator, [&simulator, step = 0]() mutable {
        step = (step + 1) % 48;
        auto &values = simulator.nodes[-1].setupValues;
        const auto ramp = step <= 24 ? step : 48 - step;
        values.speed = 3.0 + ramp * 0.32;
        values.v_in = 51.5 - ramp * 0.07;
        values.temp_motor = 38.0 + ramp * 0.26;
    });
    timer.start(250);
}

void startDemoRide(QTimer &timer, SimulatedAdapter &simulator) {
    QElapsedTimer clock;
    clock.start();
    auto update = [&simulator, clock] {
        auto &node = simulator.nodes[-1];
        auto &values = node.setupValues;
        const auto elapsed = clock.elapsed();
        const auto ride = DemoRide::sample(elapsed / 1000.0);
        values.speed = ride.kmh / 3.6;
        values.rpm = values.speed * 60 * 26 / 2.26; // Wheel circumference and effective electrical ratio.
        values.current_in = ride.amps;
        values.current_motor = ride.amps * 1.8;
        values.duty_now = ride.kmh / 34.0;
        values.battery_level = ride.charge;
        values.v_in = ride.voltage;
        values.temp_motor = 33.0 + 6.0 * (1.0 - std::exp(-elapsed / 90000.0));
        values.temp_mos = values.temp_motor - 4.0;
        values.amp_hours = (0.84 - ride.charge) * 20;
        values.watt_hours = values.amp_hours * 55;
        values.battery_wh = ride.charge * 20 * 52;
        values.uptime_ms = static_cast<quint32>(elapsed);

        const auto state = QByteArray("bike-state 1 assist=") + QByteArray::number(ride.assist)
            + " walk=" + QByteArray::number(ride.walk) + " light=" + QByteArray::number(ride.light)
            + " brake=" + QByteArray::number(ride.brake)
            + " cadence-rpm=" + QByteArray::number(ride.cadence, 'f', 1)
            + " torque-nm=" + QByteArray::number(ride.torque, 'f', 1)
            + " wheel-kmh=" + QByteArray::number(ride.kmh, 'f', 2);
        addBikeResponse(node, "(bike-state-send)", state);
    };
    // Reset the parser test fixture's deliberately artificial counters.
    auto &values = simulator.nodes[-1].setupValues;
    values = {};
    values.vesc_id = 1;
    values.num_vescs = 1;
    update();
    QObject::connect(&timer, &QTimer::timeout, &simulator, update);
    timer.start(100);
}
}

// The build hooks the bounded transfer here before HostController can load
// device QML. The second transfer is entirely within the sandbox simulator.
bool previewHandleDownloadedQml(const QByteArray &source) {
    auto receive = std::exchange(receiveDemoSource, {});
    if (!receive) return false;
    receive(source);
    return true;
}

// Landscape cockpit support, called from the patched HostController::loadSource
// (see native/prepare.mjs). Mirrors the ebike simulate_platform test trick:
// Qt.platform.os is supplied by Qt and cannot be set through the host context,
// so the renderer swaps it for "android" on an in-memory copy. Controller
// bytes and checkout files stay untouched. Also reports whether the served
// QML selects views by platform at all, so the panel only offers the toggle
// when it does something.
bool g_previewCockpit = false;
bool g_previewCockpitAvailable = false;

QByteArray previewCockpitSource(const QByteArray &source) {
    g_previewCockpitAvailable = source.contains("Qt.platform.os");
    if (!g_previewCockpit || !g_previewCockpitAvailable) return source;
    QByteArray shown(source);
    shown.replace("Qt.platform.os", "\"android\"");
    return shown;
}

int main(int argc, char **argv) {
    QApplication app(argc, argv);
    QCoreApplication::setOrganizationName("VESC");
    QCoreApplication::setApplicationName("Paseo Dashboard");
    QApplication::setQuitOnLastWindowClosed(false);
    QQuickStyle::setStyle("Material");

    // Node's inherited stdout can be nonblocking. Allow large JSON frames to
    // wait for the reader so a partial write never drops their trailing bytes.
    const int flags = ::fcntl(STDOUT_FILENO, F_GETFL);
    QFile output;
    if (flags < 0 || ::fcntl(STDOUT_FILENO, F_SETFL, flags & ~O_NONBLOCK) < 0 ||
            !output.open(STDOUT_FILENO, QIODevice::WriteOnly)) return 2;

    QCommandLineParser parser;
    parser.addHelpOption();
    parser.addOption({"simulate", "Render QML through a synthetic VESC protocol fixture."});
    parser.addOption({"demo", "Run the looping demo ride through the synthetic transport."});
    parser.addOption({"simulation-qml", "Read QML from a mounted file instead of the built-in dashboard.", "file"});
    parser.addOption({"tcp-port", "Render from the connected bridge socket passed as stdin.", "port"});
    parser.addOption({"serve-fixture", "Serve a synthetic VESC fixture on an ephemeral IPv4 loopback port for verification."});
    parser.addOption({"cockpit", "Render the mobile cockpit variant of platform-selecting QML."});
    parser.process(app);

    const bool simulate = parser.isSet("simulate");
    const bool serve = parser.isSet("serve-fixture");
    const bool external = parser.isSet("tcp-port");
    const bool demo = parser.isSet("demo");
    bool validPort = false;
    int port = parser.value("tcp-port").toInt(&validPort);
    const bool bikeFixture = parser.isSet("simulation-qml");
    g_previewCockpit = parser.isSet("cockpit");
    if (int(simulate) + int(serve) + int(external) != 1 || !parser.positionalArguments().isEmpty()
        || (bikeFixture && !simulate && !serve)
        || (external && (!validPort || port < 1024 || port > 65535
                         || !qEnvironmentVariableIsSet("VESC_PREVIEW_CONNECTED_SOCKET")))) {
        sendEvent(output, {{"type", "error"}, {"message", "Select a simulator or a connected loopback bridge."}});
        return 2;
    }

    SimulatedAdapter simulator("Dashboard simulator");
    QTimer telemetry;
    if (simulate || serve) {
        const auto qml = readFixture(bikeFixture ? parser.value("simulation-qml") : ":/preview/Dashboard.qml");
        if (qml.isEmpty() || qml.size() > 1024 * 1024) {
            sendEvent(output, {{"type", "error"}, {"message", "Could not read the simulator dashboard QML."}});
            return 2;
        }
        if (!startFixture(simulator, qml, bikeFixture || demo, demo)) {
            sendEvent(output, {{"type", "error"}, {"message", "Could not start the loopback simulator."}});
            return 2;
        }
        if (demo) startDemoRide(telemetry, simulator);
        else varyTelemetry(telemetry, simulator);
        port = simulator.port();
    }
    if (serve) {
        sendEvent(output, {{"type", "fixture"}, {"port", port}});
        return app.exec();
    }

    registerNativeQmlTypes();
    UiPreferences preferences;
    preferences.setLanguage("en");
    QQuickWindow window;
    window.resize(FrameSize);
    window.setColor(QColor("#101722"));
    window.show();

    HostController host(true); // Direct numeric loopback only, with no discovery.
    host.setPreferences(&preferences);
    host.attachContainer(window.contentItem());
    PreviewControls controls(window, host, !demo);

    if (demo && external) {
        qputenv("VESC_PREVIEW_DEMO_DOWNLOAD", "1");
        receiveDemoSource = [&](const QByteArray &source) {
            // Bubblewrap can still hold a copy of the inherited fd. Shut down
            // the socket itself so socat releases the serial device now.
            ::shutdown(STDIN_FILENO, SHUT_RDWR);
            host.disconnectForLifecycle();
            qunsetenv("VESC_PREVIEW_CONNECTED_SOCKET");
            qunsetenv("VESC_PREVIEW_DEMO_DOWNLOAD");
            if (!startFixture(simulator, source, true, true)) {
                sendEvent(output, {{"type", "error"}, {"message", "Could not start the loopback simulator."}});
                app.exit(1);
                return;
            }
            startDemoRide(telemetry, simulator);
            host.connectManual("127.0.0.1", simulator.port());
        };
    }

    using Grab = QSharedPointer<QQuickItemGrabResult>;
    Grab pendingGrab;
    QByteArray previousFrame;
    bool previousTextInputFocused = false;
    QTimer capture;
    capture.setInterval(100);
    QObject::connect(&capture, &QTimer::timeout, &app, [&] {
        if (pendingGrab || host.stage() != "ready") return;
        auto item = window.contentItem();
        const auto logicalSize = window.size();
        pendingGrab = item->grabToImage(controls.frameSize());
        if (!pendingGrab) return;
        QObject::connect(pendingGrab.data(), &QQuickItemGrabResult::ready, &app, [&, logicalSize] {
            const auto grab = std::exchange(pendingGrab, Grab{});
            if (host.stage() != "ready" || grab->image().isNull()) return;
            const auto jpeg = encodeFrame(grab->image());
            if (jpeg.isEmpty()) {
                capture.stop();
                sendEvent(output, {{"type", "error"}, {"message", "Could not encode the preview frame within the size limit."}});
                app.exit(1);
                return;
            }
            const auto textInputFocused = controls.textInputFocused();
            if (previousFrame == jpeg && previousTextInputFocused == textInputFocused) return;
            previousFrame = jpeg;
            previousTextInputFocused = textInputFocused;
            sendEvent(output, {{"type", "frame"}, {"jpeg", QString::fromLatin1(jpeg.toBase64())},
                               {"width", grab->image().width()}, {"height", grab->image().height()},
                               {"logicalWidth", logicalSize.width()}, {"logicalHeight", logicalSize.height()},
                               {"cockpit", g_previewCockpitAvailable}, {"textInputFocused", textInputFocused}});
        });
    });

    bool terminalError = false;
    QObject::connect(&host, &HostController::changed, &app, [&] {
        const auto stage = host.stage();
        if ((stage == "error" || stage == "missing-qml") && !terminalError) {
            terminalError = true;
            capture.stop();
            sendEvent(output, {{"type", "error"}, {"message", host.message().left(300)}});
            QTimer::singleShot(0, &app, [&] { app.exit(1); });
        } else if (stage == "ready" && !capture.isActive()) {
            capture.start();
        }
    });
    QTimer::singleShot(0, &app, [&] { host.connectManual("127.0.0.1", port); });
    return app.exec();
}
