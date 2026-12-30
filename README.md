# Orchestrator HUD

A lightweight Orca plugin that gives you an always-visible control room for Orca bots, parallel coding agents, stalled tasks, scheduled automations, and optional local dev-stack slot pools.

## Features

- **Status bar pill:** Shows live counts (`stalled · needs you · working · waiting · slots`) right in Orca's status bar, color-coded by urgency. Click it or press `Cmd+Shift+O` (`Ctrl+Shift+O`) to open/refresh.
- **Bot Items view:** Searchable, filterable list of open bot items with issue-tracker links (Linear, Jira, GitHub/GitLab), PR links, latest stage note/comment, relative age, and one-click **Jump** to the linked workspace or terminal.
- **Fleet activity view:** Live chat and terminal agents sorted by attention priority (`blocked`/`waiting` first, then `working`), showing branch, stage comment, last assistant message, token count (when reported), and **Open**.
- **Stall detection & alerts:** Flags `in-progress` items with no matching active agent past a configurable threshold, highlights them in a callout, and sends a deduplicated desktop notification once per stall or new `Needs you` item.
- **Optional slot-pool tab:** Point `slotCommand` (e.g. `make status`) and `slotWorkingDir` at any script returning JSON or a whitespace-aligned table to track slot utilization against `maxSlots`.
- **Automations tab:** Displays scheduled and event-driven automations with next/last run times.

## Installation

### From the Orca Plugin Directory

Browse `https://www.onorca.dev/plugins/Ki-re/orca-orchestrator-hud` or install directly via Git URL in **Settings → Plugins**:

```text
https://github.com/Ki-re/orca-orchestrator-hud
```

### Local development

```bash
orca plugin dev load /path/to/orca-orchestrator-hud --json
# Review the printed access list, then re-run with --approve <fingerprint>
orca plugin open local.orchestrator-hud --panel hud
```

## Settings

Configure under **Settings → Plugins → Orchestrator HUD**:

| Setting | Default | Description |
| --- | --- | --- |
| `botFilter` | `""` | Track all bots (empty) or one bot name |
| `pollIntervalSeconds` | `20` | Refresh interval in seconds (5–300) |
| `stallThresholdMinutes` | `25` | Minutes without active progress before flagging a stall |
| `notifyOnStall` | `true` | Deduplicated desktop alert when an item stalls |
| `notifyOnNeedsYou` | `true` | Deduplicated desktop alert for new Needs You items |
| `slotCommand` | `""` | Optional status command (JSON or table output) |
| `slotWorkingDir` | `""` | Optional working directory for `slotCommand` |
| `maxSlots` | `0` | Optional capacity limit for progress bar & status bar pill |
| `issueUrlTemplate` | `""` | Optional URL template (with `{key}`) to link detected issue keys like `APP-42` to Linear, Jira, or another tracker |

### Slot status JSON format

If your `slotCommand` outputs JSON, return either an array or `{ "slots": [...] }`:

```json
{
  "slots": [
    { "slot": "s1", "status": "running", "holder": "alice", "task": "APP-42" },
    { "slot": "s2", "status": "stopped", "holder": "", "task": "" }
  ]
}
```

## Development

```bash
orca plugin types . --json
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
```

## License

MIT
