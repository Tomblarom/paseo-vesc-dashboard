// SPDX-License-Identifier: GPL-3.0-or-later
#include "../native/demo-ride.h"

#include <cassert>
#include <cmath>

namespace {
void assertContinuous(const DemoRide::Sample &before, const DemoRide::Sample &after) {
    assert(std::abs(before.kmh - after.kmh) < 0.001);
    assert(std::abs(before.amps - after.amps) < 0.001);
    assert(std::abs(before.cadence - after.cadence) < 0.001);
    assert(std::abs(before.torque - after.torque) < 0.001);
    assert(std::abs(before.voltage - after.voltage) < 0.001);
}
}

int main() {
    using DemoRide::sample;
    int start = 0;
    const int assists[] = {0, 1, 2, 3, 4, 5, 5, 0, 0};
    const bool lights[] = {false, false, false, true, true, true, true, true, false};
    static_assert(DemoRide::phases.size() == sizeof assists / sizeof *assists, "Unexpected phase count");
    for (std::size_t i = 0; i < DemoRide::phases.size(); ++i) {
        const auto seconds = DemoRide::phases[i].seconds;
        const auto early = sample(start + seconds * 0.1);
        const auto late = sample(start + seconds * 0.9);
        assert(early.assist == assists[i]);
        assert(early.light == lights[i]);
        assert(early.walk == (i == 7));
        assert(early.brake == (i == 6));
        if (early.walk) {
            assert(0 < early.kmh && early.kmh < late.kmh && late.kmh <= 6);
            assert(late.cadence == 0 && late.torque == 0);
        }
        if (early.brake) {
            assert(early.kmh > late.kmh);
            assert(early.amps > late.amps);
        }
        start += seconds;
        assertContinuous(sample(start - 0.001), sample(start + 0.001));
    }
    assert(sample(start).assist == 0);
    assert(sample(start).charge < sample(0).charge);
    assert(sample(start + 1).kmh == sample(1).kmh);
}
