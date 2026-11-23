#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
local_dir="$root/.local"
sources="$local_dir/sources"
build="$local_dir/build"
host="$sources/vesc_qml_host"
vesc="$sources/vesc_tool"
mkdir -p "$sources" "$build" "$local_dir/bin"

checkout() {
  local path=$1 url=$2 revision=$3
  if [[ ! -d "$path/.git" ]]; then
    git init -q "$path"
  fi
  if [[ $(git -C "$path" rev-parse --verify HEAD 2>/dev/null || true) != "$revision" ]]; then
    git -C "$path" fetch --depth 1 "$url" "$revision"
    git -C "$path" checkout --detach FETCH_HEAD
  fi
  if [[ $(git -C "$path" rev-parse HEAD) != "$revision" || -n $(git -C "$path" status --porcelain) ]]; then
    echo "Expected an unmodified dependency at $revision in $path" >&2
    exit 1
  fi
}

checkout "$host" https://github.com/Tomblarom/vesc_qml_host.git dad89f73d7536bda384292d3b9a6fcf25a8a2869
checkout "$vesc" https://github.com/vedderb/vesc_tool.git dc53c658cbb89a947246034f7a00149cf79abdfc

node "$root/native/prepare.mjs" "$root" "$host" "$vesc" "$build"
"${LRELEASE:-lrelease}" "$host/translations/host_de.ts" -qm "$build/host_de.qm"
cd "$build"
"${QMAKE:-qmake}" "$root/native/renderer.pro" CONFIG+=vesc_qml_host_production \
  "HOST_SOURCE=$host" "VESC_SOURCE=$vesc" \
  "GENERATED_QRC=$build/renderer.qrc" "GENERATED_VESC=$build/vescinterface.cpp" \
  "GENERATED_CONTROLLER=$build/hostcontroller.cpp" "QT_OVERLAY=${QT_OVERLAY:-}"
make -j "${VESC_BUILD_JOBS:-2}"
install -m 755 paseo-vesc-dashboard-qt "$local_dir/bin/paseo-vesc-dashboard-qt"
install -m 755 "$root/native/launch.mjs" "$local_dir/bin/paseo-vesc-dashboard-renderer"
