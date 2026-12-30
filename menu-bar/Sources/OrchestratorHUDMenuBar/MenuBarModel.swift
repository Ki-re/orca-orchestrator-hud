import AppKit
import Combine
import Foundation
import ServiceManagement

final class MenuBarModel: ObservableObject {
  private let dataSource: CLIClient
  private let defaults: UserDefaults
  private var pollingTask: Task<Void, Never>?
  private var slotsTask: Task<Void, Never>?

  private enum Keys {
    static let autoRefresh = "hud.autoRefreshEnabled"
    static let refreshInterval = "hud.refreshIntervalSeconds"
    static let appearance = "hud.appearance"
  }

  let isDemoMode: Bool
  let resolvedOrcaPath: String
  let resolvedSettingsPath: String

  @Published private(set) var snapshot: HudSnapshot = .empty
  @Published var selectedTab: HudTab = .tasks
  @Published var showingSettings = false
  @Published var taskFilter: TaskFilterChip = .all
  @Published var agentFilter: AgentFilterChip = .all
  @Published var selectedSlotId: String?
  @Published var answerDrafts: [String: String] = [:]
  @Published private(set) var answeringQuestionId: String?
  @Published private(set) var isRefreshing = false
  @Published private(set) var isLoadingSlots = false
  @Published private(set) var errorMessage: String?
  @Published private(set) var actionFeedback: String?
  @Published private(set) var lastUpdated: Date?
  @Published private(set) var settingsSummary: HudSettings = .defaults
  @Published var autoRefreshEnabled: Bool {
    didSet {
      defaults.set(autoRefreshEnabled, forKey: Keys.autoRefresh)
      if !isDemoMode { restartPolling() }
    }
  }
  @Published var refreshIntervalSeconds: Int {
    didSet {
      defaults.set(refreshIntervalSeconds, forKey: Keys.refreshInterval)
      if !isDemoMode { restartPolling() }
    }
  }
  @Published var appearance: HudAppearance {
    didSet {
      defaults.set(appearance.rawValue, forKey: Keys.appearance)
    }
  }
  @Published private(set) var launchAtLogin = false
  @Published private(set) var launchAtLoginError: String?

  init(
    dataSource: CLIClient = .live,
    demoMode: Bool = false,
    defaults: UserDefaults = .standard
  ) {
    self.dataSource = dataSource
    self.isDemoMode = demoMode
    self.defaults = defaults
    self.resolvedOrcaPath = dataSource.orcaExecutable
    self.resolvedSettingsPath = dataSource.settingsURL.path

    let loadedSettings = demoMode ? .defaults : dataSource.loadSettingsSafe()
    self.settingsSummary = loadedSettings

    if defaults.object(forKey: Keys.autoRefresh) != nil {
      self.autoRefreshEnabled = defaults.bool(forKey: Keys.autoRefresh)
    } else {
      self.autoRefreshEnabled = true
    }

    let savedInterval = defaults.integer(forKey: Keys.refreshInterval)
    if [10, 20, 30, 60].contains(savedInterval) {
      self.refreshIntervalSeconds = savedInterval
    } else if let settingsInterval = loadedSettings.pollIntervalSeconds, [10, 20, 30, 60].contains(settingsInterval) {
      self.refreshIntervalSeconds = settingsInterval
    } else {
      self.refreshIntervalSeconds = 20
    }

    if let rawAppearance = defaults.string(forKey: Keys.appearance),
       let parsed = HudAppearance(rawValue: rawAppearance) {
      self.appearance = parsed
    } else {
      self.appearance = .dark
    }

    self.launchAtLogin = SMAppService.mainApp.status == .enabled

    if demoMode {
      let demo = HudSnapshot.demo
      self.snapshot = demo
      self.selectedSlotId = demo.slots.first?.id
      self.lastUpdated = Date()
      self.settingsSummary = HudSettings(
        botFilter: nil,
        pollIntervalSeconds: 20,
        stallThresholdMinutes: 25,
        slotCommand: "make status JSON=1",
        slotWorkingDir: "~/projects/dev-stacks",
        maxSlots: 9,
        issueUrlTemplate: "https://linear.app/acme/issue/{key}"
      )
    }
  }

  var badgeText: String {
    if snapshot.stalled > 0 { return "\(snapshot.stalled + snapshot.needsYou)!" }
    if snapshot.needsYou > 0 { return "\(snapshot.needsYou)!" }
    if snapshot.working > 0 { return String(snapshot.working) }
    return "—"
  }

  var needsAttention: Bool {
    snapshot.stalled > 0 || snapshot.needsYou > 0 || errorMessage != nil
  }

  var headerStatusText: String {
    if snapshot.stalled > 0 { return "\(snapshot.stalled) stalled" }
    if snapshot.needsYou > 0 { return "\(snapshot.needsYou) needs input" }
    if snapshot.working > 0 { return "\(snapshot.working) active" }
    if snapshot.queued > 0 { return "\(snapshot.queued) queued" }
    return "Idle"
  }

  func start() {
    guard !isDemoMode else { return }
    guard pollingTask == nil else { return }
    restartPolling(immediate: true)
  }

  func stop() {
    pollingTask?.cancel()
    pollingTask = nil
    slotsTask?.cancel()
    slotsTask = nil
  }

  private func restartPolling(immediate: Bool = false) {
    pollingTask?.cancel()
    pollingTask = nil
    guard !isDemoMode, autoRefreshEnabled else {
      if immediate {
        Task { await refresh() }
      }
      return
    }
    let interval = max(10, refreshIntervalSeconds)
    pollingTask = Task { [weak self] in
      guard let self else { return }
      if immediate {
        await self.refresh()
      }
      while !Task.isCancelled {
        do {
          try await Task.sleep(for: .seconds(interval))
        } catch {
          return
        }
        await self.refresh()
      }
    }
  }

  func refresh() async {
    if isDemoMode {
      lastUpdated = Date()
      actionFeedback = "Demo snapshot refreshed"
      return
    }
    guard !isRefreshing else { return }
    isRefreshing = true
    defer { isRefreshing = false }

    let settings = dataSource.loadSettingsSafe()
    settingsSummary = settings

    // Start slow slot command independently so core tasks/agents/schedules appear immediately.
    if slotsTask == nil {
      let hasSlotCmd = !(settings.slotCommand?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true)
      if hasSlotCmd {
        isLoadingSlots = true
        slotsTask = Task { [weak self] in
          guard let self else { return }
          let result = await self.dataSource.loadSlots(settings: settings)
          var updated = self.snapshot
          updated.slots = result.slots
          updated.slotsConfigured = result.configured
          updated.slotsError = result.error
          updated.maxSlots = settings.maxSlots ?? result.slots.count
          self.snapshot = updated
          if self.selectedSlotId == nil || !result.slots.contains(where: { $0.id == self.selectedSlotId }) {
            self.selectedSlotId = result.slots.first?.id
          }
          self.isLoadingSlots = false
          self.slotsTask = nil
        }
      } else {
        isLoadingSlots = false
      }
    }

    do {
      let core = try await dataSource.loadCoreData(settings: settings)
      let currentSlots = snapshot.slots
      let currentSlotsConfigured = snapshot.slotsConfigured || !(settings.slotCommand?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true)
      let currentSlotsError = snapshot.slotsError
      snapshot = HudSnapshot(
        items: core.items,
        questions: core.questions,
        agents: core.agents,
        automations: core.automations,
        slots: currentSlots,
        maxSlots: settings.maxSlots ?? currentSlots.count,
        slotsConfigured: currentSlotsConfigured,
        slotsError: currentSlotsError
      )
      lastUpdated = Date()
      errorMessage = nil
    } catch {
      errorMessage = error.localizedDescription
    }
  }

  func retrySlots() {
    guard !isDemoMode, slotsTask == nil else { return }
    let settings = dataSource.loadSettingsSafe()
    settingsSummary = settings
    isLoadingSlots = true
    slotsTask = Task { [weak self] in
      guard let self else { return }
      let result = await self.dataSource.loadSlots(settings: settings)
      var updated = self.snapshot
      updated.slots = result.slots
      updated.slotsConfigured = result.configured
      updated.slotsError = result.error
      updated.maxSlots = settings.maxSlots ?? result.slots.count
      self.snapshot = updated
      if self.selectedSlotId == nil || !result.slots.contains(where: { $0.id == self.selectedSlotId }) {
        self.selectedSlotId = result.slots.first?.id
      }
      self.isLoadingSlots = false
      self.slotsTask = nil
    }
  }

  func selectTab(_ tab: HudTab) {
    showingSettings = false
    selectedTab = tab
  }

  func toggleSettings() {
    showingSettings.toggle()
  }

  func reviewAttention() {
    showingSettings = false
    selectedTab = .tasks
    taskFilter = .attention
  }

  func toggleTaskFilter(_ chip: TaskFilterChip) {
    if chip == .all || taskFilter == chip {
      taskFilter = .all
    } else {
      taskFilter = chip
    }
  }

  func toggleAgentFilter(_ chip: AgentFilterChip) {
    if chip == .all || agentFilter == chip {
      agentFilter = .all
    } else {
      agentFilter = chip
    }
  }

  func setLaunchAtLogin(_ enabled: Bool) {
    launchAtLoginError = nil
    if isDemoMode {
      launchAtLogin = enabled
      return
    }
    do {
      if enabled {
        try SMAppService.mainApp.register()
      } else {
        try SMAppService.mainApp.unregister()
      }
      launchAtLogin = SMAppService.mainApp.status == .enabled
    } catch {
      launchAtLogin = SMAppService.mainApp.status == .enabled
      launchAtLoginError = "Move the app to /Applications to change login launch."
    }
  }

  func openInOrca() {
    if isDemoMode {
      actionFeedback = "Demo: opens Orchestrator HUD in Orca"
      return
    }
    Task {
      do {
        try await dataSource.openInOrca()
      } catch {
        errorMessage = error.localizedDescription
      }
    }
  }

  func openChat(bot: String, chatId: String) {
    if isDemoMode {
      actionFeedback = "Demo: opens chat for \(bot)"
      return
    }
    Task {
      do {
        try await dataSource.openChat(bot: bot, chatId: chatId)
      } catch {
        errorMessage = error.localizedDescription
      }
    }
  }

  func openExternalURL(_ urlString: String) {
    guard let safe = safeHttpURLString(urlString), let url = URL(string: safe) else { return }
    if isDemoMode {
      actionFeedback = "Demo: opens \(url.host ?? "link")"
      return
    }
    NSWorkspace.shared.open(url)
  }

  func answerQuestion(_ question: HudQuestion, body: String) {
    let trimmed = body.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, answeringQuestionId == nil else { return }
    if isDemoMode {
      actionFeedback = "Demo: sent answer"
      answerDrafts[question.id] = ""
      return
    }
    answeringQuestionId = question.id
    errorMessage = nil
    Task {
      defer { answeringQuestionId = nil }
      do {
        try await dataSource.answerQuestion(id: question.id, body: trimmed, runId: question.runId)
        answerDrafts[question.id] = ""
        await refresh()
      } catch {
        errorMessage = error.localizedDescription
      }
    }
  }
}
