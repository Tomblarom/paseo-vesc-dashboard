# SPDX-License-Identifier: GPL-3.0-or-later
isEmpty(HOST_SOURCE): error(Pass HOST_SOURCE pointing at the pinned VESC QML Host)
include($$HOST_SOURCE/host.pro)

TARGET = paseo-vesc-dashboard-qt
INCLUDEPATH += $$PWD
HEADERS += $$PWD/demo-ride.h $$PWD/settings-request.h
SOURCES -= $$HOST_SOURCE/src/main.cpp $$HOST_SOURCE/src/hostcontroller.cpp
SOURCES += $$PWD/renderer.cpp $$GENERATED_CONTROLLER
