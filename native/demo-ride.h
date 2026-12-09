// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once

#include <algorithm>
#include <array>
#include <cmath>

namespace DemoRide {
struct Phase {
    int seconds;
    int assist;
    bool walk;
    bool light;
    bool brake;
    double kmh;
    double amps;
    double cadence;
    double torque;
};

// Speed, battery current, cadence and pedal torque at the end of each phase.
constexpr std::array<Phase, 9> phases{{
    {4, 0, false, false, false,  3.0,  0.3, 32, 12},
    {4, 1, false, false, false,  9.0,  2.0, 51, 22},
    {4, 2, false, false, false, 14.0,  3.8, 61, 25},
    {4, 3, false, true,  false, 18.0,  5.6, 69, 28},
    {4, 4, false, true,  false, 22.0,  8.5, 76, 30},
    {5, 5, false, true,  false, 25.0, 12.0, 82, 33},
    {4, 5, false, true,  true,   0.0,  0.3,  0,  0},
    {4, 0, true,  true,  false,  5.0,  1.8,  0,  0},
    {4, 0, false, false, false,  0.0,  0.3,  0,  0},
}};

inline int duration() {
    int seconds = 0;
    for (const auto &phase : phases) seconds += phase.seconds;
    return seconds;
}

struct Sample {
    int assist;
    bool walk;
    bool light;
    bool brake;
    double kmh;
    double amps;
    double cadence;
    double torque;
    double charge;
    double voltage;
};

inline Sample sample(double seconds) {
    auto remaining = std::fmod(seconds, duration());
    auto previous = phases.back();
    for (const auto &phase : phases) {
        if (remaining < phase.seconds) {
            const auto time = remaining / phase.seconds;
            const auto blend = time * time * (3 - 2 * time);
            const auto mix = [blend](double from, double to) { return from + (to - from) * blend; };
            const auto amps = mix(previous.amps, phase.amps);
            const auto charge = std::max(0.12, 0.84 - seconds / (6 * 3600));
            return {phase.assist, phase.walk, phase.light, phase.brake,
                    mix(previous.kmh, phase.kmh), amps,
                    mix(previous.cadence, phase.cadence), mix(previous.torque, phase.torque),
                    charge, 45.0 + 13.8 * charge - 0.095 * amps};
        }
        remaining -= phase.seconds;
        previous = phase;
    }
    return {};
}
}
