import Foundation

private func expect(_ condition: @autoclosure () -> Bool, _ message: String) {
  precondition(condition(), message)
}

let itemData = Data(#"{"ok":true,"result":{"items":[{"number":12,"title":"APP-42 Add rate limiter","status":"needs_you","wait":{"text":"Choose a rollout"},"chat":{"id":"chat-9"},"links":[{"kind":"dispatch","ref":"ctx_abc"}]}]}}"#.utf8)
let items = try decodeOrcaResult(ItemsResult.self, from: itemData).items
expect(items.count == 1, "Expected one bot item")
expect(items[0].id == "12", "Bot item number was not preserved")
expect(items[0].needsInput, "Needs You was not detected")
expect(items[0].detail == "Choose a rollout", "wait.text was not preserved")
expect(items[0].chatId == "chat-9", "chat.id was not preserved")

let automationData = Data(#"{"ok":true,"result":{"automations":[{"id":"watch-1","name":"PR acme/api#88","agentId":"antigravity","enabled":true,"once":{"by":1700000300000},"on":[{"source":"github","event":"ci_finished"},{"source":"github","event":"review"}]},{"id":"schedule-1","name":"Weekday sweep","agentId":"claude","rrule":"30 9 * * 1-5","nextRunAt":1700000200000,"enabled":true}]}}"#.utf8)
let automations = try decodeOrcaResult(AutomationsResult.self, from: automationData).automations
expect(automations[0].isWatcher, "PR watcher was not classified as a watcher")
expect(automations[0].agent == "antigravity", "Watcher agent was not preserved")
expect(automations[0].triggerLabel == "ci finished · review", "Watcher triggers were not preserved")
expect(automations[0].deadline == Date(timeIntervalSince1970: 1_700_000_300), "Watcher deadline was not preserved")
expect(!automations[1].isWatcher, "Schedule was incorrectly classified as a watcher")
expect(automations[1].agent == "claude", "Schedule agent was not preserved")
expect(automations[1].schedule == "30 9 * * 1-5", "Cron schedule was not preserved")

let slotData = Data(#"[{"n":1,"project":"dev-stack","state":"running","base":false,"holder":null,"issue":null},{"n":8,"project":"dev-stack-8","state":"parked","base":true,"holder":null,"issue":"APP-42"}]"#.utf8)
let slots = try JSONDecoder().decode([HudSlot].self, from: slotData)
expect(slots[0].displayNumber == "1", "Base slot label is not numeric")
expect(slots[0].isRunning, "Running slot was not detected")
expect(slots[1].displayNumber == "8", "Numbered slot label is not numeric")
expect(slots[1].isReserved, "base:true was not marked as reserved")
expect(slots[1].issue == "APP-42", "Slot issue was not preserved")

let snapshot = HudSnapshot(
  items: [
    HudItem(uid: nil, number: 1, title: "Needs input", status: "needs_you", note: nil, wait: nil, question: nil, chat: nil, links: nil),
    HudItem(uid: nil, number: 2, title: "Queued", status: "planned", note: nil, wait: nil, question: nil, chat: nil, links: nil)
  ],
  agents: [
    HudAgent(orcaSessionId: "session-1", paneKey: nil, title: "Worker", agent: "claude", state: "working", workspace: "slot-1")
  ],
  automations: [
    HudAutomation(id: "watch-1", name: "PR acme/api#88", agentId: "claude", rrule: nil, on: [HudTrigger(source: "github", event: "review")], once: nil, nextRunAt: nil, lastRunAt: nil, enabled: true, bot: nil),
    HudAutomation(id: "schedule-1", name: "Sweep", agentId: "claude", rrule: "30 9 * * 1-5", on: nil, once: nil, nextRunAt: nil, lastRunAt: nil, enabled: true, bot: nil)
  ],
  slots: [HudSlot(n: 1, project: "dev-stack", state: "running", holder: nil, issue: nil, base: false)],
  maxSlots: 9
)
expect(snapshot.needsYou == 1, "Incorrect input-request count")
expect(snapshot.working == 1, "Incorrect active-agent count")
expect(snapshot.queued == 1, "Incorrect queued count")
expect(snapshot.watchers.count == 1, "Incorrect watcher count")
expect(snapshot.schedules.count == 1, "Incorrect schedule count")
expect(snapshot.slotsRunning == 1, "Incorrect running-slot count")

print("All 4 menu bar verification checks passed")
