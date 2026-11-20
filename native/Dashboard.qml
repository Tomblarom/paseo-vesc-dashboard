// SPDX-License-Identifier: GPL-3.0-or-later
import QtQuick 2.15
import QtQuick.Controls 2.15
import Vedder.vesc.commands 1.0

Rectangle {
    id: dashboard
    anchors.fill: parent
    color: "#101722"

    property Commands commands: VescIf.commands()
    property real speed: 0
    property real voltage: 0
    property real temperature: 0

    Connections {
        target: dashboard.commands
        function onValuesSetupReceived(values, mask) {
            dashboard.speed = values.speed * 3.6
            dashboard.voltage = values.v_in
            dashboard.temperature = values.temp_motor
        }
    }

    Timer {
        interval: 200
        running: true
        repeat: true
        triggeredOnStart: true
        onTriggered: dashboard.commands.getValuesSetup()
    }

    Column {
        anchors.centerIn: parent
        spacing: 16
        width: parent.width * 0.75

        Text { text: "VESC SIMULATOR"; color: "#9bb3cb"; font.pixelSize: 20 }
        Text {
            text: dashboard.speed.toFixed(1) + " km/h"
            color: "#f1f6ff"
            font.pixelSize: 96
            font.bold: true
        }
        ProgressBar { width: parent.width; from: 0; to: 45; value: dashboard.speed }
        Text {
            text: dashboard.voltage.toFixed(1) + " V    •    " + dashboard.temperature.toFixed(1) + " °C"
            color: "#7de9d1"
            font.pixelSize: 30
        }
    }
}
