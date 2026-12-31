#!/usr/bin/env bash
# Installiert den Agenten für den angemeldeten Nutzer, aus dem Repo oder einem entpackten Release.
set -euo pipefail

src=$(cd "$(dirname "$0")" && pwd)
base="$HOME/.local/share/r-worktime-agent"
version=$("$src/r-worktime-agent" --version)
"$src/r-worktime-agent" selftest

mkdir -p "$base/versions" "$HOME/.local/bin" "$HOME/.config/systemd/user"
stage=$(mktemp -d "$base/versions/.neu.XXXXXX")
trap 'rm -rf "$stage"' EXIT
cp -r "$src/r-worktime-agent" "$src/rworktime_agent" "$src/plugin" "$src/r-worktime-agent.service" "$src/install.sh" "$stage/"
chmod 755 "$stage"
rm -rf "$base/versions/$version"
mv "$stage" "$base/versions/$version"
ln -sfn "versions/$version" "$base/current"
ln -sfn "$base/current/r-worktime-agent" "$HOME/.local/bin/r-worktime-agent"

install -m 644 "$src/r-worktime-agent.service" "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user enable r-worktime-agent.service
systemctl --user restart r-worktime-agent.service

# Symbol in der Omarchy-Leiste
if command -v omarchy >/dev/null; then
  plugin="$HOME/.config/omarchy/plugins/rubenvitt.worktime"
  mkdir -p "$plugin"
  cp -r "$src/plugin/." "$plugin/"
  omarchy bar put rubenvitt.worktime --section right
fi
echo "Installiert: $version"
