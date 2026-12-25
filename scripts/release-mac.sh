#!/bin/bash
# Builds Pane on this Mac and gets everything ready for a GitHub release:
#   npm run release-mac
# Makes release/vX.Y.Z/ with the .dmg (for people downloading Pane), Pane.app.tar.gz and
# latest.json (for automatic updates). Upload all three to the GitHub release.
# Needs the signing key from `npm run setup-updater`.
set -euo pipefail
cd "$(dirname "$0")/.."

KEY="$HOME/.tauri/pane.key"
if [ ! -f "$KEY" ]; then
  echo "No update signing key yet. Run: npm run setup-updater" >&2
  exit 1
fi
VERSION=$(node -p "require('./src-tauri/tauri.conf.json').version")
REPO="sachinth19/pane"
export TAURI_SIGNING_PRIVATE_KEY="$(cat "$KEY")"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD=""

rustup target add aarch64-apple-darwin x86_64-apple-darwin >/dev/null
npm install
npm run tauri build -- --target universal-apple-darwin

B="src-tauri/target/universal-apple-darwin/release/bundle"
OUT="release/v$VERSION"
rm -rf "$OUT"
mkdir -p "$OUT"
cp "$B"/dmg/*.dmg "$OUT/"
cp "$B/macos/Pane.app.tar.gz" "$OUT/Pane.app.tar.gz"

# latest.json tells installed copies of Pane where the new version is.
SIG=$(cat "$B/macos/Pane.app.tar.gz.sig")
URL="https://github.com/$REPO/releases/download/v$VERSION/Pane.app.tar.gz"
VERSION="$VERSION" SIG="$SIG" URL="$URL" OUTFILE="$OUT/latest.json" node -e '
  const { VERSION, SIG, URL, OUTFILE } = process.env;
  const p = { signature: SIG, url: URL };
  // The CHANGELOG section for this version, shown in the update window.
  const log = require("fs").readFileSync("CHANGELOG.md", "utf8").split("\n");
  const start = log.indexOf("## " + VERSION);
  let notes = "";
  if (start >= 0) { const end = log.findIndex((l, i) => i > start && l.startsWith("## ")); notes = log.slice(start + 1, end < 0 ? undefined : end).join("\n").trim(); }
  const json = { version: VERSION, notes: notes || "See CHANGELOG.md", pub_date: new Date().toISOString(),
    platforms: { "darwin-aarch64": p, "darwin-x86_64": p, "darwin-universal": p } };
  require("fs").writeFileSync(OUTFILE, JSON.stringify(json, null, 2) + "\n");
'
test -s "$OUT/latest.json" || { echo "latest.json wasn't written" >&2; exit 1; }

echo
echo "Ready in $OUT:"
ls -1 "$OUT"
echo
echo "Create the release at https://github.com/$REPO/releases/new with the tag v$VERSION"
echo "and upload all three files."
open "$OUT"
