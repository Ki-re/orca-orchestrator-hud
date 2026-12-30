#!/bin/zsh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

swift build -c release
BIN_DIR="$(swift build -c release --show-bin-path)"

VERIFICATION_BIN="$ROOT/.build/menu-bar-verification"
swiftc -o "$VERIFICATION_BIN" \
  "$ROOT/Sources/OrchestratorHUDMenuBar/Models.swift" \
  "$ROOT/Tests/OrchestratorHUDMenuBarTests/main.swift"
"$VERIFICATION_BIN"

APP="$ROOT/dist/Orchestrator HUD.app"

mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN_DIR/OrchestratorHUDMenuBar" "$APP/Contents/MacOS/OrchestratorHUD"
cp "$ROOT/Resources/Info.plist" "$APP/Contents/Info.plist"
chmod +x "$APP/Contents/MacOS/OrchestratorHUD"

printf 'Built %s\n' "$APP"
if [[ "${1:-}" == "--open" ]]; then
  open "$APP"
fi
