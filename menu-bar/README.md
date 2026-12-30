# Orchestrator HUD menu bar

A native macOS menu bar companion to the Orca plugin. It uses SwiftUI's `MenuBarExtra`, with no Electron runtime, third-party menu bar framework, or renderer-private APIs.

## What it shows

- A gauge icon with the current input-request count, active-agent count, or an idle dash.
- Needs input, working, waiting, queued, and running-slot totals.
- Tasks, agents, PR watchers, schedules, and local stack slots.
- Assigned agents for every watcher and schedule.
- Automatic refresh every 20 seconds, manual refresh, and **Open in Orca**.

The app reads the same local settings as the Orca plugin and calls Orca's local JSON CLI. It does not make external network requests or read browser sessions.

## Requirements

- macOS 13 or later
- Swift 6.2 or later (`xcode-select --install`)
- Orca running locally
- The Orchestrator HUD plugin settings file at the normal location, or `ORCHESTRATOR_HUD_SETTINGS` pointing to it

The default Orca CLI is `/Applications/Orca.app/Contents/Resources/bin/orca`. Set `ORCA_CLI_COMMAND` to override it.

## Build and run

```bash
cd menu-bar
./build.sh
open "dist/Orchestrator HUD.app"
```

To build and launch in one step:

```bash
./build.sh --open
```

`build.sh` also runs the parser tests. The app bundle is unsigned and intended for local use; it does not appear in the Dock (`LSUIElement`).

## Settings

By default, the app reads:

```text
~/Library/Application Support/orca/plugins-data/ki-re.orchestrator-hud/settings.json
```

Supported fields are `botFilter`, `slotCommand`, `slotWorkingDir`, `maxSlots`, and `issueUrlTemplate`. Missing file or fields are fine: the app shows bots, agents, and automations without a slot pool.

For a different settings file:

```bash
export ORCHESTRATOR_HUD_SETTINGS="$HOME/.config/orchestrator-hud.json"
./build.sh --open
```

## Development

```bash
swift build
```

`build.sh` compiles and runs four standalone verification checks with the production model, covering bot item states, chat links, watcher/schedule classification and agents, project slot labels, base reservations, and summary counts. This works with Command Line Tools alone and needs no test framework.
