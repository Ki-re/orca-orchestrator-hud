import Foundation

nonisolated struct HudChat: Decodable, Sendable {
  let id: String
}

nonisolated struct HudText: Decodable, Sendable {
  let text: String?
}

nonisolated struct HudLink: Decodable, Sendable {
  let kind: String
  let ref: String
}

nonisolated struct HudItem: Decodable, Identifiable, Sendable {
  let uid: String?
  let number: Int?
  let title: String
  let status: String
  let note: String?
  let wait: HudText?
  let question: HudText?
  let chat: HudChat?
  let links: [HudLink]?

  var id: String { uid ?? number.map(String.init) ?? title }
  var normalizedStatus: String { status.replacingOccurrences(of: "_", with: "-").lowercased() }
  var needsInput: Bool { normalizedStatus == "needs-you" }
  var isQueued: Bool { normalizedStatus == "planned" }
  var isWaiting: Bool { normalizedStatus == "waiting" }
  var detail: String? { note ?? wait?.text ?? question?.text }
  var chatId: String? { chat?.id }
  var statusLabel: String {
    if needsInput { return "Needs input" }
    if isQueued { return "Queued" }
    if isWaiting { return "Waiting" }
    if normalizedStatus == "in-progress" { return "In progress" }
    return normalizedStatus.capitalized
  }
}

nonisolated struct HudAgent: Decodable, Identifiable, Sendable {
  let orcaSessionId: String?
  let paneKey: String?
  let title: String?
  let agent: String?
  let state: String
  let workspace: String?

  var id: String { orcaSessionId ?? paneKey ?? title ?? agent ?? "agent" }
  var isWorking: Bool { state == "working" }
  var needsInput: Bool { state == "blocked" || state == "needs-input" || state == "waiting" }
  var displayTitle: String { title ?? workspace ?? agent ?? "Agent" }
  var stateLabel: String {
    if needsInput { return "Needs input" }
    if state == "scheduled" { return "Scheduled" }
    return state.capitalized
  }
}

nonisolated struct HudTrigger: Decodable, Sendable {
  let source: String?
  let event: String?
}

nonisolated struct HudOnce: Decodable, Sendable {
  let by: Double?
}

nonisolated struct HudAgentSetup: Decodable, Sendable {
  let agent: String?
}

nonisolated struct HudBot: Decodable, Sendable {
  let agentSetup: HudAgentSetup?
}

nonisolated struct HudAutomation: Decodable, Identifiable, Sendable {
  let id: String
  let name: String
  let agentId: String?
  let rrule: String?
  let on: [HudTrigger]?
  let once: HudOnce?
  let nextRunAt: Double?
  let lastRunAt: Double?
  let enabled: Bool?
  let bot: HudBot?

  var isWatcher: Bool { !(on ?? []).isEmpty }
  var agent: String { agentId ?? bot?.agentSetup?.agent ?? "agent" }
  var isEnabled: Bool { enabled ?? true }
  var schedule: String { rrule ?? (once == nil ? "Event" : "Once") }
  var deadline: Date? {
    guard let milliseconds = nextRunAt ?? once?.by else { return nil }
    return Date(timeIntervalSince1970: milliseconds / 1000)
  }
  var triggerLabel: String {
    let events = (on ?? []).compactMap(\.event)
    guard !events.isEmpty else { return "Event" }
    let unique = Array(NSOrderedSet(array: events)) as? [String] ?? events
    return unique.prefix(3).map { $0.replacingOccurrences(of: "_", with: " ") }.joined(separator: " · ") +
      (unique.count > 3 ? " +\(unique.count - 3)" : "")
  }
}

nonisolated struct HudSlot: Decodable, Identifiable, Sendable {
  let n: Int?
  let project: String?
  let state: String
  let holder: String?
  let issue: String?
  let base: Bool?

  var id: String { project ?? n.map { "s\($0)" } ?? "slot" }
  var displayNumber: String {
    if let n { return String(n) }
    if let project, let suffix = project.range(of: #"\d+$"#, options: .regularExpression) {
      return String(project[suffix])
    }
    return project ?? "—"
  }
  var isRunning: Bool { state == "running" }
  var isHeld: Bool {
    guard let holder = holder?.lowercased(), !holder.isEmpty else { return false }
    return !["free", "available", "none", "-"].contains(holder)
  }
  var isReserved: Bool { base == true || holder == "base" }
}

nonisolated struct HudSettings: Decodable, Sendable {
  let botFilter: String?
  let slotCommand: String?
  let slotWorkingDir: String?
  let maxSlots: Int?
  let issueUrlTemplate: String?

  static let defaults = HudSettings(
    botFilter: nil,
    slotCommand: nil,
    slotWorkingDir: nil,
    maxSlots: nil,
    issueUrlTemplate: nil
  )
}

nonisolated struct HudSnapshot: Sendable {
  var items: [HudItem]
  var agents: [HudAgent]
  var automations: [HudAutomation]
  var slots: [HudSlot]
  var maxSlots: Int

  static let empty = HudSnapshot(items: [], agents: [], automations: [], slots: [], maxSlots: 0)
  var needsYou: Int { items.filter(\.needsInput).count }
  var working: Int { agents.filter(\.isWorking).count }
  var waiting: Int { items.filter(\.isWaiting).count }
  var queued: Int { items.filter(\.isQueued).count }
  var watchers: [HudAutomation] { automations.filter(\.isWatcher) }
  var schedules: [HudAutomation] { automations.filter { !$0.isWatcher } }
  var slotsRunning: Int { slots.filter(\.isRunning).count }
}

nonisolated struct OrcaEnvelope<Value: Decodable>: Decodable {
  let result: Value
}

nonisolated struct ItemsResult: Decodable {
  let items: [HudItem]
}

nonisolated struct AgentsResult: Decodable {
  let agents: [HudAgent]
}

nonisolated struct AutomationsResult: Decodable {
  let automations: [HudAutomation]
}

nonisolated func decodeOrcaResult<Value: Decodable>(_ type: Value.Type, from data: Data) throws -> Value {
  try JSONDecoder().decode(OrcaEnvelope<Value>.self, from: data).result
}
