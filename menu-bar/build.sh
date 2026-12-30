#!/bin/zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

MODULE_CACHE="$ROOT/.build/module-cache"
TMP_DIR="$ROOT/.build/tmp"
mkdir -p "$MODULE_CACHE" "$TMP_DIR"
export CLANG_MODULE_CACHE_PATH="$MODULE_CACHE"
export SWIFTPM_MODULECACHE_OVERRIDE="$MODULE_CACHE"
export TMPDIR="$TMP_DIR"

APP_BIN=""
if swift build -c release --disable-sandbox 2>"$ROOT/.build/swiftpm.err"; then
  BIN_DIR="$(swift build -c release --disable-sandbox --show-bin-path)"
  APP_BIN="$BIN_DIR/OrchestratorHUDMenuBar"
elif grep -q 'couldNotFindTmpDir' "$ROOT/.build/swiftpm.err"; then
  mkdir -p "$ROOT/.build/manual-release"
  APP_BIN="$ROOT/.build/manual-release/OrchestratorHUDMenuBar"
  swiftc -O -parse-as-library \
    -module-cache-path "$MODULE_CACHE" \
    -swift-version 6 \
    -default-isolation MainActor \
    -target arm64-apple-macosx13.0 \
    -o "$APP_BIN" \
    "$ROOT"/Sources/OrchestratorHUDMenuBar/*.swift
else
  cat "$ROOT/.build/swiftpm.err" >&2
  exit 1
fi

VERIFICATION_BIN="$ROOT/.build/menu-bar-verification"
swiftc -module-cache-path "$MODULE_CACHE" -swift-version 6 -default-isolation MainActor -o "$VERIFICATION_BIN" \
  "$ROOT/Sources/OrchestratorHUDMenuBar/Models.swift" \
  "$ROOT/Tests/OrchestratorHUDMenuBarTests/main.swift"
"$VERIFICATION_BIN"

APP="$ROOT/dist/Orchestrator HUD.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$APP_BIN" "$APP/Contents/MacOS/OrchestratorHUD"
cp "$ROOT/Resources/Info.plist" "$APP/Contents/Info.plist"
chmod +x "$APP/Contents/MacOS/OrchestratorHUD"

ICON_SRC="$ROOT/../assets/icon.png"
if [[ -f "$ICON_SRC" ]]; then
  MAKE_ICNS_BIN="$ROOT/.build/make-icns"
  cat > "$TMP_DIR/make-icns.swift" <<'EOF'
import AppKit
import Foundation

let args = CommandLine.arguments
guard args.count == 3, let sourceImage = NSImage(contentsOfFile: args[1]) else {
  fputs("Usage: make-icns <src.png> <out.icns>\n", stderr)
  exit(1)
}
let specs: [(Int, String)] = [
  (16, "icp4"),
  (32, "icp5"),
  (32, "ic11"),
  (64, "icp6"),
  (64, "ic12"),
  (128, "ic07"),
  (256, "ic13"),
  (256, "ic08"),
  (512, "ic14"),
  (512, "ic09"),
  (1024, "ic10")
]

func appendUInt32BE(_ value: UInt32, to data: inout Data) {
  var be = value.bigEndian
  withUnsafeBytes(of: &be) { data.append(contentsOf: $0) }
}

var body = Data()
for (size, ostype) in specs {
  guard let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: size,
    pixelsHigh: size,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .calibratedRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
  ) else { exit(1) }
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  NSGraphicsContext.current?.imageInterpolation = .high
  sourceImage.draw(in: NSRect(x: 0, y: 0, width: size, height: size))
  NSGraphicsContext.restoreGraphicsState()
  guard let png = rep.representation(using: .png, properties: [:]) else { exit(1) }
  body.append(contentsOf: ostype.utf8)
  appendUInt32BE(UInt32(8 + png.count), to: &body)
  body.append(png)
}

var icns = Data()
icns.append(contentsOf: "icns".utf8)
appendUInt32BE(UInt32(8 + body.count), to: &icns)
icns.append(body)
try icns.write(to: URL(fileURLWithPath: args[2]), options: .atomic)
EOF
  swiftc -module-cache-path "$MODULE_CACHE" -o "$MAKE_ICNS_BIN" "$TMP_DIR/make-icns.swift"
  "$MAKE_ICNS_BIN" "$ICON_SRC" "$APP/Contents/Resources/AppIcon.icns"
fi

codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"
printf 'Built %s\n' "$APP"

DO_ZIP=0
DO_OPEN=0
for arg in "$@"; do
  case "$arg" in
    --zip) DO_ZIP=1 ;;
    --open) DO_OPEN=1 ;;
  esac
done

if [[ "$DO_ZIP" -eq 1 ]]; then
  ZIP_PATH="$ROOT/dist/Orchestrator-HUD-macOS-arm64.zip"
  rm -f "$ZIP_PATH" "$ROOT/dist/SHA256SUMS.txt"
  ditto -c -k --sequesterRsrc --keepParent "$APP" "$ZIP_PATH"
  (cd "$ROOT/dist" && shasum -a 256 "Orchestrator-HUD-macOS-arm64.zip" > SHA256SUMS.txt)
  printf 'Packaged %s\n' "$ZIP_PATH"
fi

if [[ "$DO_OPEN" -eq 1 ]]; then
  open "$APP"
fi
