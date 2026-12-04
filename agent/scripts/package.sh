#!/bin/bash
# Baut "R-Worktime Agent.app" (universal), signiert sie und packt DMG (Download) und ZIP (Auto-Update).
#
#   scripts/package.sh <Version> [Signier-Identität]
#
# Ohne Identität wird ad hoc signiert (nur lokal lauffähig, kein Auto-Update).
# Mit NOTARY_KEY_PATH, NOTARY_KEY_ID und NOTARY_ISSUER_ID wird notarisiert und geheftet.
set -euo pipefail

VERSION=${1:?Version fehlt, z. B. 1.0.0}
IDENTITY=${2:--}
cd "$(dirname "$0")/.."

OUT=dist
APP="$OUT/R-Worktime Agent.app"
DMG="$OUT/R-Worktime-Agent.dmg"
ZIP="$OUT/R-Worktime-Agent.zip"

swift build -c release --arch arm64 --arch x86_64
BIN=$(swift build -c release --arch arm64 --arch x86_64 --show-bin-path)/r-worktime-agent

rm -rf "$OUT"
mkdir -p "$APP/Contents/MacOS"
cp "$BIN" "$APP/Contents/MacOS/r-worktime-agent"
sed "s/__VERSION__/$VERSION/g" Resources/Info.plist > "$APP/Contents/Info.plist"
plutil -lint "$APP/Contents/Info.plist" >/dev/null

SIGN_ARGS=(--force --options runtime --entitlements Resources/agent.entitlements --sign "$IDENTITY")
[[ "$IDENTITY" != "-" ]] && SIGN_ARGS+=(--timestamp)
codesign "${SIGN_ARGS[@]}" "$APP"
codesign --verify --strict --deep "$APP"

STAGE=$(mktemp -d)
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
hdiutil create -volname "R-Worktime Agent" -srcfolder "$STAGE" -ov -format UDZO "$DMG" >/dev/null
rm -rf "$STAGE"
[[ "$IDENTITY" != "-" ]] && codesign --force --timestamp --sign "$IDENTITY" "$DMG"

if [[ -n "${NOTARY_KEY_PATH:-}" ]]; then
  # Die Notarisierung des DMG deckt die App darin mit ab; danach beide heften
  xcrun notarytool submit "$DMG" --wait \
    --key "$NOTARY_KEY_PATH" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER_ID"
  xcrun stapler staple "$DMG"
  xcrun stapler staple "$APP"
fi

# Das ZIP erst nach dem Heften, damit die App das Ticket mitbringt
ditto -c -k --keepParent "$APP" "$ZIP"
echo "Fertig: $DMG, $ZIP"
