#!/bin/zsh
# Builds the SlopMedia menu bar app into dist/SlopMedia.app.
#   npm run mac-app              build
#   npm run mac-app -- --install build and copy to ~/Applications
# Needs the Xcode Command Line Tools (xcode-select --install).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/dist/SlopMedia.app"

if ! command -v swiftc >/dev/null; then
  echo "swiftc not found. Install the Xcode Command Line Tools: xcode-select --install" >&2
  exit 1
fi

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

swiftc -O -o "$APP/Contents/MacOS/SlopMedia" "$ROOT/macos/SlopMedia.swift" \
  -framework AppKit -framework CoreImage -framework ServiceManagement 2>&1 | grep -v "^$" || true
[[ -x "$APP/Contents/MacOS/SlopMedia" ]] || { echo "Build failed" >&2; exit 1; }

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>SlopMedia</string>
  <key>CFBundleDisplayName</key><string>SlopMedia</string>
  <key>CFBundleIdentifier</key><string>local.slopmedia.menubar</string>
  <key>CFBundleExecutable</key><string>SlopMedia</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>SlopMediaRepo</key><string>$ROOT</string>
</dict>
</plist>
PLIST

[[ -f "$ROOT/macos/AppIcon.icns" ]] && cp "$ROOT/macos/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"

# Ad-hoc signature so macOS will run it and allow Open at Login.
codesign --force --sign - "$APP" >/dev/null 2>&1 || true

echo "Built $APP"

if [[ "${1:-}" == "--install" ]]; then
  mkdir -p "$HOME/Applications"
  rm -rf "$HOME/Applications/SlopMedia.app"
  cp -R "$APP" "$HOME/Applications/"
  echo "Installed to $HOME/Applications/SlopMedia.app"
  echo "Open it with: open ~/Applications/SlopMedia.app"
fi
