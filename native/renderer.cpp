// SPDX-License-Identifier: GPL-3.0-or-later
#include "hostcontroller.h"
#include "simulator.h"
#include "uipreferences.h"

#include <QApplication>
#include <QBuffer>
#include <QCommandLineParser>
#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QQuickItemGrabResult>
#include <QQuickStyle>
#include <QQuickWindow>
#include <QTimer>
#include <unistd.h>
#include <utility>

namespace {
const QSize FrameSize(800, 480);

void sendEvent(QFile &output, const QJsonObject &event) {
    output.write(QJsonDocument(event).toJson(QJsonDocument::Compact) + '\n');
    output.flush();
}

bool startFixture(SimulatedAdapter &simulator) {
    SimNode node;
    node.name = "Dashboard simulator";
    node.appQml = readFixture(":/preview/Dashboard.qml");
    node.setupValues = syntheticSetupValues();
    simulator.nodes.insert(-1, node);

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
}

int main(int argc, char **argv) {
    QApplication app(argc, argv);
    QCoreApplication::setOrganizationName("VESC");
    QCoreApplication::setApplicationName("Paseo Dashboard");
    QApplication::setQuitOnLastWindowClosed(false);
    QQuickStyle::setStyle("Material");

    QFile output;
    if (!output.open(STDOUT_FILENO, QIODevice::WriteOnly)) return 2;

    QCommandLineParser parser;
    parser.addHelpOption();
    parser.addOption({"simulate", "Render the built-in VESC protocol fixture."});
    parser.addOption({"tcp-port", "Render from the connected bridge socket passed as stdin.", "port"});
    parser.addOption({"serve-fixture", "Serve a synthetic VESC fixture on an ephemeral IPv4 loopback port for verification."});
    parser.process(app);

    const bool simulate = parser.isSet("simulate");
    const bool serve = parser.isSet("serve-fixture");
    const bool external = parser.isSet("tcp-port");
    bool validPort = false;
    int port = parser.value("tcp-port").toInt(&validPort);
    if (int(simulate) + int(serve) + int(external) != 1 || !parser.positionalArguments().isEmpty()
        || (external && (!validPort || port < 1024 || port > 65535
                         || !qEnvironmentVariableIsSet("VESC_PREVIEW_CONNECTED_SOCKET")))) {
        sendEvent(output, {{"type", "error"}, {"message", "Select a simulator or a connected loopback bridge."}});
        return 2;
    }

    SimulatedAdapter simulator("Dashboard simulator");
    QTimer telemetry;
    if (simulate || serve) {
        if (!startFixture(simulator)) {
            sendEvent(output, {{"type", "error"}, {"message", "Could not start the loopback simulator."}});
            return 2;
        }
        varyTelemetry(telemetry, simulator);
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

    using Grab = QSharedPointer<QQuickItemGrabResult>;
    Grab pendingGrab;
    QByteArray previousFrame;
    QTimer capture;
    capture.setInterval(200);
    QObject::connect(&capture, &QTimer::timeout, &app, [&] {
        if (pendingGrab || host.stage() != "ready") return;
        auto item = window.contentItem();
        pendingGrab = item->grabToImage(FrameSize);
        if (!pendingGrab) return;
        QObject::connect(pendingGrab.data(), &QQuickItemGrabResult::ready, &app, [&] {
            const auto grab = std::exchange(pendingGrab, Grab{});
            if (host.stage() != "ready" || grab->image().isNull()) return;
            QByteArray jpeg;
            QBuffer bytes(&jpeg);
            if (!bytes.open(QIODevice::WriteOnly) || !grab->image().save(&bytes, "JPEG", 78)
                || jpeg.size() > 384 * 1024 || previousFrame == jpeg) return;
            previousFrame = jpeg;
            sendEvent(output, {{"type", "frame"}, {"jpeg", QString::fromLatin1(jpeg.toBase64())}});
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
