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
    property string rideStatus: ""
    readonly property real metricFontSize: Math.min(96, width * 0.12, height * 0.15)

    Connections {
        target: dashboard.commands
        function onValuesSetupReceived(values, mask) {
            dashboard.speed = values.speed * 3.6
            dashboard.voltage = values.v_in
            dashboard.temperature = values.temp_motor
        }
        function onCustomAppDataReceived(data) {
            var state = /^bike-state 1 assist=([0-5]) walk=([01]) light=([01]) brake=([01]) /.exec(Utility.arr2str(data))
            if (!state) return
            dashboard.rideStatus = (state[2] === "1" ? "Walk" : "Assist " + state[1])
                + (state[3] === "1" ? "  •  Light on" : "")
                + (state[4] === "1" ? "  •  Braking" : "")
        }
    }

    Timer {
        interval: 200
        running: true
        repeat: true
        triggeredOnStart: true
        onTriggered: dashboard.commands.getValuesSetup()
    }
    Timer {
        interval: 500
        running: true
        repeat: true
        triggeredOnStart: true
        onTriggered: dashboard.commands.sendCustomAppData("(bike-state-send)\0")
    }

    Column {
        anchors.centerIn: parent
        spacing: Math.max(4, Math.min(14, parent.height * 0.022))
        width: parent.width * 0.75

        Text {
            text: dashboard.rideStatus ? "VESC DEMO" : "VESC SIMULATOR"
            color: "#9bb3cb"
            font.pixelSize: Math.min(20, dashboard.width * 0.06)
        }
        SwipeView {
            id: metrics
            width: parent.width
            height: dashboard.metricFontSize * 1.2
            clip: true

            Item {
                Text {
                    anchors.verticalCenter: parent.verticalCenter
                    text: dashboard.speed.toFixed(1) + " km/h"
                    color: "#f1f6ff"
                    font.pixelSize: dashboard.metricFontSize
                    font.bold: true
                }
            }
            Item {
                Text {
                    anchors.verticalCenter: parent.verticalCenter
                    text: dashboard.temperature.toFixed(1) + " °C"
                    color: "#f1f6ff"
                    font.pixelSize: dashboard.metricFontSize
                    font.bold: true
                }
            }
        }
        Text {
            text: dashboard.voltage.toFixed(1) + " V    •    " + dashboard.temperature.toFixed(1) + " °C"
            color: "#7de9d1"
            font.pixelSize: Math.min(30, dashboard.width * 0.06, dashboard.height * 0.07)
        }
        Text {
            visible: dashboard.rideStatus !== ""
            text: dashboard.rideStatus
            color: "#9bb3cb"
            font.pixelSize: Math.min(22, dashboard.width * 0.05, dashboard.height * 0.05)
        }
        Button {
            text: metrics.currentIndex === 0 ? "Show temperature" : "Show speed"
            onClicked: metrics.setCurrentIndex(1 - metrics.currentIndex)
        }
    }
}
