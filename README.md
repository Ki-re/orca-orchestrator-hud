![Orchestrator HUD](./assets/cover.jpg)

# Orchestrator HUD

A lightweight, local-only control room for **Orca** bots and parallel coding agents. Stop switching across terminals, polling your orchestrator for status, or discovering three hours later that an agent stalled out.

Orchestrator HUD keeps live progress, stalled-work alerts, issue links, PR links, and optional dev-stack slot capacity one glance away in Orca's status bar and sidebar.

## Preview

![Orchestrator HUD preview](./assets/preview.jpg)

*Example view showing KPI counters, a stalled-task callout with one-click jump, filterable bot items linked to issues and PRs, and the color-coded status bar pill.*

## What it does

- **Always-visible status bar pill:** Displays live counts (`stalled · needs you · working · waiting · slots`) right in Orca's status bar, color-coded by urgency (red for stalled, amber for needs you, green for working). Click it or press `Cmd+Shift+O` (`Ctrl+Shift+O`) to open and refresh.
- **Tasks control room:** Opens with a plain-English live verdict and a single calm metric strip, then groups tasks by attention (**Needs attention**, **Active**, and collapsible **Waiting**). Includes search, status filtering with one-click reset, issue and PR links, and **Jump** to the linked workspace or terminal.
- **Agents view:** Lists active chat and terminal agents sorted by attention priority (`blocked`/`waiting` first, then `working`), with reconciled totals, branch, worktree stage comment, last assistant message preview, session token count (when reported by Orca), and **Open**.
- **Stall detection & deduplicated alerts:** Automatically flags `in-progress` tasks with no matching active agent past your threshold, keeps them at the top of **Tasks** (and shows a compact stall banner on other tabs), and sends one deduplicated desktop notification per stall or new `Needs you` item (persisted in plugin storage so reloads do not re-spam).
- **Issue-tracker linking:** Auto-detects **Linear**, **Jira**, **GitHub**, and **GitLab** issue URLs on bot tasks, workspaces, and slots. Also supports an optional `issueUrlTemplate` setting (using `{key}`) to turn key-only tickets like `APP-42` into one-click links.
- **Optional Slots tab:** Point `slotCommand` (for example `make status`) and `slotWorkingDir` at any command emitting JSON or a whitespace-aligned table to track slot usage, leases, reserved slots, and capacity against `maxSlots`.
- **Schedules tab:** Lists scheduled and event-driven Orca automations with enabled/paused counts, schedule, and live relative next-run times.

## Installation

### From the Orca Plugin Directory

Open `https://www.onorca.dev/plugins/Ki-re/orca-orchestrator-hud`, or install directly from the Git repository under **Settings → Plugins**:

```text
https://github.com/Ki-re/orca-orchestrator-hud
```

### Local development

```bash
orca plugin dev load /path/to/orca-orchestrator-hud --json
# Review the printed capabilities, then re-run with --approve <fingerprint>
orca plugin open local.orchestrator-hud --panel hud
```

## Settings

Configure under **Settings → Plugins → Orchestrator HUD**:

| Setting | Default | Description |
| --- | --- | --- |
| `botFilter` | `""` | Track all bots (empty) or limit item tracking to one bot name |
| `pollIntervalSeconds` | `20` | Refresh interval in seconds (5–300) |
| `stallThresholdMinutes` | `25` | Minutes without active progress before flagging a stall (5–240) |
| `notifyOnStall` | `true` | Deduplicated desktop alert when an `in-progress` item stalls |
| `notifyOnNeedsYou` | `true` | Deduplicated desktop alert for new `Needs you` items |
| `slotCommand` | `""` | Optional command that outputs JSON or a status table for local slot pools |
| `slotWorkingDir` | `""` | Optional working directory for `slotCommand` (supports leading `~/`) |
| `maxSlots` | `0` | Optional capacity limit for the progress bar and status bar pill (`0` disables) |
| `issueUrlTemplate` | `""` | Optional URL template (with `{key}`) to link detected issue keys like `APP-42` |

### Slot status formats

Your `slotCommand` can return either JSON (an array or `{ "slots": [...] }`):

```json
{
  "slots": [
    { "slot": "s1", "status": "running", "holder": "alice", "task": "APP-42" },
    { "slot": "s2", "status": "running", "holder": "base", "task": "shared" },
    { "slot": "s3", "status": "stopped", "holder": "", "task": "" }
  ]
}
```

or a whitespace-separated status table:

```text
SLOT   STATUS    HOLDER   TASK
s1     running   alice    APP-42
s2     running   base     shared
s3     stopped   -        -
```

## Privacy & local execution

Orchestrator HUD runs strictly on your machine using Orca's local host APIs, local Orca CLI commands, and your optional `slotCommand`. It makes **zero external network requests** and stores only notification deduplication keys in Orca's plugin storage. External issue and PR links open only when you click them.

## Development

```bash
orca plugin types . --json
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
```

## License

MIT
