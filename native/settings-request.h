// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once

#include <QByteArray>
#include <QRegularExpression>

namespace PreviewSettings {
enum class Action { Invalid, Keys, Get, Set, Store };

struct Request {
    Action action = Action::Invalid;
    QByteArray key;
    QByteArray value;
};

inline Request parse(const QByteArray &frame) {
    constexpr int maxFrameSize = sizeof("(settings-set  )") + 32 + 32;
    if (frame.isEmpty() || frame.size() > maxFrameSize || !frame.endsWith('\0')) return {};
    const auto text = frame.chopped(1);
    if (text == "(settings-keys)") return {Action::Keys, {}, {}};
    if (text == "(settings-store)") return {Action::Store, {}, {}};

    // Match the whole frame without whitespace normalization or Lisp parsing.
    // The controller remains responsible for supported keys, types and ranges.
    static const QRegularExpression get(R"(\A\(settings-get ([a-z0-9-]{1,32})\)\z)");
    static const QRegularExpression set(R"(\A\(settings-set ([a-z0-9-]{1,32}) (-?[0-9]+(?:\.[0-9]+)?)\)\z)");
    const auto input = QString::fromLatin1(text.constData(), text.size());
    const auto getMatch = get.match(input);
    if (getMatch.hasMatch()) return {Action::Get, getMatch.captured(1).toLatin1(), {}};
    const auto setMatch = set.match(input);
    if (setMatch.hasMatch() && setMatch.capturedLength(2) <= 32)
        return {Action::Set, setMatch.captured(1).toLatin1(), setMatch.captured(2).toLatin1()};
    return {};
}
}
