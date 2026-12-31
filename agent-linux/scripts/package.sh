#!/usr/bin/env bash
# Baut dist/r-worktime-agent-linux.tar.gz: scripts/package.sh <Version>
set -euo pipefail
version=${1:?Version fehlt, z. B. 1.0.3}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Ungültige Version: $version" >&2; exit 1; }
cd "$(dirname "$0")/.."
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp -r r-worktime-agent r-worktime-agent.service install.sh rworktime_agent plugin "$stage/"
find "$stage" -name __pycache__ -type d -prune -exec rm -rf {} +
sed -i "s/^VERSION = .*/VERSION = \"$version\"/" "$stage/rworktime_agent/__init__.py"
mkdir -p dist
tar -czf dist/r-worktime-agent-linux.tar.gz -C "$stage" r-worktime-agent r-worktime-agent.service install.sh rworktime_agent plugin
echo "dist/r-worktime-agent-linux.tar.gz ($version)"
