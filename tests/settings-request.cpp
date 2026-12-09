// SPDX-License-Identifier: GPL-3.0-or-later
#include "../native/settings-request.h"

#include <cassert>

int main() {
    using namespace PreviewSettings;
    const auto request = [](const QByteArray &text) { return parse(text + '\0'); };

    assert(request("(settings-keys)").action == Action::Keys);
    assert(request("(settings-store)").action == Action::Store);
    const auto get = request("(settings-get assist-10)");
    assert(get.action == Action::Get && get.key == "assist-10");
    const auto set = request("(settings-set time-pwr-off -1.25)");
    assert(set.action == Action::Set && set.key == "time-pwr-off" && set.value == "-1.25");
    const auto maxKey = QByteArray(32, 'k');
    const auto maxValue = QByteArray(32, '1');
    assert(request("(settings-set " + maxKey + ' ' + maxValue + ')').action == Action::Set);
    assert(request("(settings-get " + maxKey + "k)").action == Action::Invalid);
    assert(request("(settings-set key " + maxValue + "1)").action == Action::Invalid);

    for (const auto text : {
            "(settings-keys )", "(settings-keys)\n", "(settings-store 1)", "(settings-store)(other)",
            "(settings-get 'key)", "(settings-get KEY)", "(settings-get  key)", "(settings-get key\t)",
            "(settings-set key (other))", "(settings-set key 1 2)", "(settings-set key +1)",
            "(settings-set key 1e1)", "(settings-set key 1.)", "(settings-set key .1)",
            "(settings-set key nan)", "(settings-set key 1);", "(other)",
        }) {
        assert(request(text).action == Action::Invalid);
    }
    assert(parse("(settings-keys)").action == Action::Invalid);
    assert(request(QByteArray("(settings-get key") + '\0' + ')').action == Action::Invalid);
    assert(request(QByteArray("(settings-store)") + '\0').action == Action::Invalid);
}
