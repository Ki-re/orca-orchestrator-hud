# Orchestrator HUD menu bar

A native macOS menu bar companion to the Orca plugin with a compact dark/light popover UI built in SwiftUI (`MenuBarExtra`). No Electron runtime, third-party menu bar framework, or renderer-private APIs.

![Orchestrator HUD menu bar preview](./assets/menubar-preview.png)

*Preview rendered with synthetic demo data (`--demo`).*

## What it shows

- **Live menu bar badge:** Custom **Command Constellation** template icon with the active stalled/input-request count (`2!`), working agent count (`1`), or an idle dash (`—`).
- **Unified logo identity:** Crisp geometric star-core emblem with orbital satellite nodes (lead node tinted by live state), matching the macOS bundle icon (`AppIcon.icns`) and the Orca plugin icon (`assets/icon.png`).
- **Direct Claude Code mode (no Orca required):** Switch seamlessly between **Orca**, **Claude**, and **Both** right under the logo or in **Settings**. Claude mode reads `claude agents --all --json`, live `~/.claude/sessions/*.json` PIDs + 64KB JSONL transcript tails (including `AskUserQuestion` choices and pending tool approvals), `~/.claude/tasks/*/*.json` + recent todos, optional `~/.claude/schedules/*.json`, and optional real-time `~/.claude/hud-state/*.json` hooks. Includes one-click **Copy resume** (`claude --resume <id>`), **Folder**, and copy-choice actions.
- **Expanded Vorssaint-style popover (`460pt`):** Generous card layout with contextual top banner (**Open**, **Resume**, **Review**, or **Retry**), icon-only 5-tab segmented bar (**Tasks**, **Agents**, **PR watchers**, **Schedules**, **Slots**), and balanced single-row filter chips (`All`, `Input`, `Active`, `Waiting`, `Queued` and `All`, `Working`, `Input`, `Waiting`, `Later`).
- **Structured question parity:** Displays Orca bot-item questions and Claude `AskUserQuestion` prompts with short summaries, collapsible **Full context**, and highlighted **Recommended** choices. Supports inline replies for pending Orca orchestration questions using `plugin:orchestrator-hud`.
- **Non-blocking slot loading:** Reads local stack slot commands independently so slow slot commands never block tasks, agents, watchers, or schedules. Supports JSON arrays, `{ "slots": [...] }`, and whitespace-aligned tables, with an interactive numbered chip grid and base-slot reservations.
- **Assigned agents:** Every PR watcher and schedule displays its assigned agent, triggers or cron schedule, and deadline or next run time.
- **In-app Settings:** Toggle **Claude Code integration** off completely (hiding the switcher and stopping all `~/.claude` reads), switch **Data source** (`Orca`, `Claude`, `Both`), toggle auto-refresh, choose refresh intervals (`10s`, `20s`, `30s`, `60s`), switch appearance (`Dark`, `System`, `Light`), copy the optional **Claude Code hooks** snippet, view resolved paths, and toggle **Launch at login** (`SMAppService`).

## Install from GitHub Releases

Download `Orchestrator-HUD-macOS-arm64.zip` (and optional `SHA256SUMS.txt`) from the latest `menubar-v*` release on GitHub:

```text
https://github.com/Ki-re/orca-orchestrator-hud/releases
```

Unzip and move `Orchestrator HUD.app` to `/Applications`.

> **Unsigned app note:** The bundle is ad-hoc signed rather than notarized with an Apple Developer ID. On first launch, macOS Gatekeeper may block it until you remove the quarantine attribute:
>
> ```bash
> xattr -dr com.apple.quarantine "/Applications/Orchestrator HUD.app"
> open "/Applications/Orchestrator HUD.app"
> ```

## Requirements

- macOS 13 or later (Apple Silicon)
- Orca running locally
- For building from source: Swift 6.2 or later (`xcode-select --install`)

## Build from source

```bash
cd menu-bar
./build.sh
open "dist/Orchestrator HUD.app"
```

Useful flags:

- `./build.sh --open` — build, verify, sign, and launch in one step.
- `./build.sh --zip` — also package `dist/Orchestrator-HUD-macOS-arm64.zip` and `dist/SHA256SUMS.txt`.

`build.sh` compiles the release binary, runs all 7 standalone verification checks against the production model, generates `AppIcon.icns` from `../assets/icon.png`, and ad-hoc signs + verifies the bundle. The app runs with `LSUIElement` so it stays out of the Dock.

## Demo preview mode

Launch with synthetic sample data (no Orca connection required):

```bash
open "dist/Orchestrator HUD.app" --args --demo
```

Render a static Retina `@2x` PNG headlessly for docs or checks:

```bash
"dist/Orchestrator HUD.app/Contents/MacOS/OrchestratorHUD" --render-preview ./assets/menubar-preview.png --tab tasks
```

Supported `--tab` values: `tasks`, `agents`, `watchers`, `schedules`, `slots`, `settings`.

## Settings

By default, the app reads the same local settings file as the Orca plugin:

```text
~/Library/Application Support/orca/plugins-data/ki-re.orchestrator-hud/settings.json
```

Supported fields are `botFilter`, `pollIntervalSeconds`, `stallThresholdMinutes`, `slotCommand`, `slotWorkingDir`, `maxSlots`, and `issueUrlTemplate`. Missing file or fields are fine: the app still shows bots, agents, and automations without a slot pool.

Overrides via environment variables:

- `ORCHESTRATOR_HUD_SETTINGS` — path to an alternate settings JSON file.
- `ORCA_CLI_COMMAND` — path to the Orca CLI (defaults to `/Applications/Orca.app/Contents/Resources/bin/orca`).

## Privacy & local execution

Orchestrator HUD menu bar runs strictly on your machine using Orca's local JSON CLI and your optional local `slotCommand`. It makes **zero external network requests**, includes **zero telemetry or analytics**, and never reads browser sessions, cookies, or credentials. External ticket and PR links (`http://` / `https://` only) open in your default browser only when you click them.

## Development

The verification executable links `Models.swift` directly with `Tests/OrchestratorHUDMenuBarTests/main.swift`, so it works with Command Line Tools alone (no XCTest or Swift Testing macros required). It covers:

1. Bot item parsing and `needs_you` detection, including issue keys, PR URLs, and dispatch IDs.
2. Structured bot-item question parsing (direct payloads and `events` history fallback).
3. Pending orchestration question parsing and item linking.
4. Watcher vs. schedule classification, assigned agents, and agent state distinction.
5. Slot parsing across JSON arrays, `{ "slots": [...] }`, and whitespace tables, plus base reservations and sibling `"1"` inference.
6. Safe `http`/`https` URL validation, stall detection, and summary counts.
7. Synthetic demo fixture sanity checks.
