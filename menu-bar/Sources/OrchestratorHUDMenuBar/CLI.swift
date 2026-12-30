import Foundation

private enum CLIError: LocalizedError {
  case commandFailed(String)

  var errorDescription: String? {
    if case .commandFailed(let message) = self { return message }
    return "Command failed"
  }
}

nonisolated struct CLIClient: Sendable {
  let orcaExecutable: String
  let settingsURL: URL

  static let live = CLIClient(
    orcaExecutable: ProcessInfo.processInfo.environment["ORCA_CLI_COMMAND"]
      ?? "/Applications/Orca.app/Contents/Resources/bin/orca",
    settingsURL: ProcessInfo.processInfo.environment["ORCHESTRATOR_HUD_SETTINGS"].map {
      URL(fileURLWithPath: NSString(string: $0).expandingTildeInPath)
    } ?? FileManager.default.homeDirectoryForCurrentUser.appending(
      path: "Library/Application Support/orca/plugins-data/ki-re.orchestrator-hud/settings.json"
    )
  )

  func loadSnapshot() async throws -> HudSnapshot {
    let settings = (try? loadSettings()) ?? .defaults
    async let items = loadItems(botFilter: settings.botFilter)
    async let agents = loadAgents()
    async let automations = loadAutomations()
    async let slots = loadSlots(settings: settings)
    let (itemRows, agentRows, automationRows, slotRows) = try await (items, agents, automations, slots)
    return HudSnapshot(
      items: itemRows,
      agents: agentRows,
      automations: automationRows,
      slots: slotRows,
      maxSlots: settings.maxSlots ?? slotRows.count
    )
  }

  func openInOrca() async throws {
    _ = try await runOrca(["plugin", "open", "ki-re.orchestrator-hud", "--panel", "hud"])
  }

  private func loadSettings() throws -> HudSettings {
    try JSONDecoder().decode(HudSettings.self, from: Data(contentsOf: settingsURL))
  }

  private func loadItems(botFilter: String?) async throws -> [HudItem] {
    let botNames: [String]
    if let botFilter, !botFilter.isEmpty {
      botNames = [botFilter]
    } else {
      nonisolated struct BotListResult: Decodable { let bots: [BotRecord] }
      nonisolated struct BotRecord: Decodable { let name: String }
      let data = try await runOrca(["bot", "list", "--json"])
      botNames = try decodeOrcaResult(BotListResult.self, from: data).bots.map(\.name)
    }

    var items: [HudItem] = []
    for name in botNames {
      let data = try await runOrca(["bot", "item", "list", "--bot", name, "--limit", "100", "--json"])
      items.append(contentsOf: try decodeOrcaResult(ItemsResult.self, from: data).items)
    }
    return items
  }

  private func loadAgents() async throws -> [HudAgent] {
    let data = try await runOrca(["agent", "list", "--json"])
    return try decodeOrcaResult(AgentsResult.self, from: data).agents
  }

  private func loadAutomations() async throws -> [HudAutomation] {
    let data = try await runOrca(["automations", "list", "--json"])
    return try decodeOrcaResult(AutomationsResult.self, from: data).automations
  }

  private func loadSlots(settings: HudSettings) async throws -> [HudSlot] {
    guard let command = settings.slotCommand?.trimmingCharacters(in: .whitespacesAndNewlines), !command.isEmpty else {
      return []
    }
    let parts = splitCommand(command)
    guard let executable = parts.first else { return [] }
    let data = try await runProcess(
      executable: executable,
      args: Array(parts.dropFirst()),
      cwd: settings.slotWorkingDir.map { URL(fileURLWithPath: NSString(string: $0).expandingTildeInPath) }
    )
    return try JSONDecoder().decode([HudSlot].self, from: data)
  }

  private func runOrca(_ args: [String]) async throws -> Data {
    try await runProcess(executable: orcaExecutable, args: args)
  }

  @concurrent
  private func runProcess(executable: String, args: [String], cwd: URL? = nil) async throws -> Data {
    let process = Process()
    let stdout = Pipe()
    let stderr = Pipe()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    process.arguments = [executable] + args
    process.currentDirectoryURL = cwd
    process.standardOutput = stdout
    process.standardError = stderr
    try process.run()
    let output = stdout.fileHandleForReading.readDataToEndOfFile()
    let errorOutput = stderr.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    guard process.terminationStatus == 0 else {
      let message = String(decoding: errorOutput, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
      throw CLIError.commandFailed(message.isEmpty ? "\(executable) exited with status \(process.terminationStatus)" : String(message.prefix(240)))
    }
    return output
  }
}

private nonisolated func splitCommand(_ command: String) -> [String] {
  var result: [String] = []
  var current = ""
  var quote: Character?
  var escaped = false
  for character in command {
    if escaped {
      current.append(character)
      escaped = false
      continue
    }
    if character == "\\" && quote != "'" {
      escaped = true
      continue
    }
    if character == "\"" || character == "'" {
      if quote == character {
        quote = nil
      } else if quote == nil {
        quote = character
      } else {
        current.append(character)
      }
      continue
    }
    if character.isWhitespace && quote == nil {
      if !current.isEmpty {
        result.append(current)
        current = ""
      }
      continue
    }
    current.append(character)
  }
  if !current.isEmpty { result.append(current) }
  return result
}
