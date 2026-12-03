#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -s)" == Darwin ]] || { echo 'Build the Mac app on macOS.' >&2; exit 1; }
root="$PWD"
output="$root/build/macos"
mkdir -p "$output"
stage="$(mktemp -d "$output/.package.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
bundle="$stage/Project Loop.app"
contents="$bundle/Contents"
resources="$contents/Resources"
runtime="$resources/runtime"
mkdir -p "$runtime" "$contents/MacOS" "$contents/Helpers"
npm run build
cp desktop/macos/Info.plist "$contents/"
xcrun swiftc -O -target "$(uname -m)-apple-macos14.0" desktop/macos/ProjectLoop.swift -o "$contents/MacOS/ProjectLoop"
nodebin="$(node -p 'process.execPath')"
if [[ "$(lipo -archs "$nodebin")" == *" "* ]]; then
  lipo "$nodebin" -thin "$(uname -m)" -output "$contents/Helpers/node"
else
  cp "$nodebin" "$contents/Helpers/node"
fi
# Homebrew runtimes can refer to libraries outside the app bundle.
if otool -L "$contents/Helpers/node" | tail -n +2 | awk '{print $1}' | grep -Ev '^(/usr/lib/|/System/Library/)' >/dev/null; then
  echo 'Use a standalone Node.js distribution from nodejs.org to build the Mac app.' >&2
  exit 1
fi
if [[ -n "${PROJECT_LOOP_NODE_LICENSE:-}" ]]; then
  cp "$PROJECT_LOOP_NODE_LICENSE" "$resources/Node-LICENSE"
else
  curl -fsSL --retry 2 "https://raw.githubusercontent.com/nodejs/node/$(node -p 'process.version')/LICENSE" -o "$resources/Node-LICENSE"
fi
cp -R dist server shared bridge examples scripts package.json package-lock.json LICENSE "$runtime/"
(cd "$runtime" && npm ci --omit=dev --ignore-scripts --prefer-offline --no-audit --no-fund)
iconset="$stage/ProjectLoop.iconset"
mkdir "$iconset"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" client/project-loop.png --out "$iconset/icon_${size}x${size}.png" >/dev/null
  sips -z "$((size*2))" "$((size*2))" client/project-loop.png --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$iconset" -o "$resources/ProjectLoop.icns"
codesign --force --sign - "$contents/Helpers/node"
codesign --force --sign - "$bundle"
codesign --verify --strict --deep "$bundle"
# Publish the completed build only after signing and validation succeed.
previous="$output/Project Loop.app"
if [[ -e "$previous" ]]; then mv "$previous" "$stage/previous.app"; fi
if ! mv "$bundle" "$previous"; then
  if [[ -e "$stage/previous.app" ]]; then mv "$stage/previous.app" "$previous"; fi
  exit 1
fi
printf '%s\n' "$previous"
