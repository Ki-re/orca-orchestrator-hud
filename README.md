![Orchestrator HUD](./assets/cover.jpg)

# Orchestrator HUD

A lightweight, local-only control room for **Orca** bots and parallel coding agents. Stop switching across terminals, polling your orchestrator for status, or discovering three hours later that an agent stalled out.

Orchestrator HUD keeps live progress, stalled-work alerts, issue links, PR links, and optional dev-stack slot capacity one glance away in Orca's status bar and sidebar.

## Preview

![Orchestrator HUD preview](./assets/preview.jpg)

*Example view showing KPI counters, a stalled-task callout with one-click jump, filterable bot items linked to issues and PRs, and the color-coded status bar pill.*

## What it does

- **Always-visible status bar pill:** Displays live counts (`stalled · needs input · working · waiting · queued · scheduled · slots`) right in Orca's status bar, color-coded by urgency. Click it or press `Cmd+Shift+O` (`Ctrl+Shift+O`) to open and refresh.
- **Unified control-room HUD:** Shares the **Command Constellation** logo and card-and-chip layout with the macOS menu bar companion—featuring a contextual attention banner, filter chips on **Tasks** and **Agents**, an interactive numbered **Slots** chip grid (with a collapsible full table), and card-based **Watchers** and **Schedules**.
- **Tasks control room:** Groups work by **Needs attention**, **Active**, **Scheduled**, **Waiting**, **Queued**, and **Closed**. Includes search, pill filter chips with one-click reset, issue and PR links, **Jump** to the linked workspace or terminal, and **Open chat** for bot-item questions. By default, **Needs input** reflects only explicit `needs-you` bot items escalated by your Dispatcher bot—leaving internal worker-to-coordinator questions out of your alert count unless you enable `includeWorkerQuestions`.
- **Clear Tasks vs. Agents metrics:** Top KPI cards track bot tasks (`Needs input`, `Active tasks`, `Waiting`, `Stalled`), while live coding agent sessions (leads, parallel workers, and standalone chats) are shown separately on their own **Agents** line and tab so multi-worker slots never look like inflated task counts.
- **Inline answers for worker questions:** When `includeWorkerQuestions` is enabled (for setups without a Dispatcher bot), pending orchestration questions open with a readable summary and expandable Markdown context instead of a wall of text. Bot-item questions render each prompt separately, with recommended choices clearly marked; choosing one opens the owning chat. Answers are sent only on an explicit click with the HUD's own `plugin:orchestrator-hud` sender identity—never by polling or by borrowing another agent's mailbox. Bot-item quick replies without a supported owner-answer API use **Open chat** instead.
- **Agents view:** Distinguishes **Working**, **Needs input**, **Waiting**, and **Scheduled** states, with branch, worktree stage comment, last assistant message preview, session token count (when reported by Orca), and **Open**.
- **Stall detection & deduplicated alerts:** Automatically flags `in-progress` tasks with no matching active agent past your threshold, keeps them at the top of **Tasks** (and shows a compact stall banner on other tabs), and sends one deduplicated desktop notification per stall or new input request (persisted in plugin storage so reloads do not re-spam).
- **Issue-tracker linking:** Auto-detects **Linear**, **Jira**, **GitHub**, and **GitLab** issue URLs on bot tasks, workspaces, and slots. Also supports an optional `issueUrlTemplate` setting (using `{key}`) to turn key-only tickets like `APP-42` into one-click links.
- **Optional Slots tab:** Point `slotCommand` (for example `make status JSON=1`) and `slotWorkingDir` at any command emitting JSON or a whitespace-aligned table to track slot usage, leases, reserved slots, and capacity against `maxSlots`. Compact slot labels show just the number when a numbered family and its base slot can be inferred.
- **Watchers and Schedules tabs:** Separates GitHub/event-driven PR watchers from recurring and one-time schedules using real automation triggers. Watchers show event triggers and their `once.by` deadline; schedules show cron/one-shot timing and the next run. Every watcher and schedule also shows its assigned agent.
- **Native macOS menu bar companion:** Orchestrator HUD Bar lives in its own standalone repository at [Ki-re/orchestrator-hud-bar](https://github.com/Ki-re/orchestrator-hud-bar) with an expanded dark/light popover, Command Constellation icon, **Orca / Claude / Both** toggle, Dispatcher-only `Needs input` default, structured questions, non-blocking slots, and in-app settings. Download prebuilt `v*` builds from [GitHub Releases](https://github.com/Ki-re/orchestrator-hud-bar/releases).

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
| `notifyOnNeedsYou` | `true` | Deduplicated desktop alert for new bot items (and worker questions if `includeWorkerQuestions` is enabled) that need input |
| `includeWorkerQuestions` | `false` | Also surface internal worker-to-coordinator orchestration questions and blocked agents as **Needs input** (leave `false` when a Dispatcher bot triages worker questions and escalates only `needs-you` items) |
| `slotCommand` | `""` | Optional command that outputs JSON or a status table for local slot pools (for example `make status JSON=1`) |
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

Rows may identify a slot with `slot`, `name`, `project`, or `id`; `base: true` marks the slot as reserved. JSON is preferred because extra fields such as RAM and idle time do not affect holder/task parsing.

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
