import Combine
import Foundation

final class MenuBarModel: ObservableObject {
  private let dataSource: CLIClient
  private var pollingTask: Task<Void, Never>?

  @Published private(set) var snapshot: HudSnapshot = .empty
  @Published private(set) var isRefreshing = false
  @Published private(set) var errorMessage: String?
  @Published private(set) var lastUpdated: Date?

  init(dataSource: CLIClient = .live) {
    self.dataSource = dataSource
  }

  var badgeText: String {
    if snapshot.needsYou > 0 { return "\(snapshot.needsYou)!" }
    if snapshot.working > 0 { return String(snapshot.working) }
    return "—"
  }

  var needsAttention: Bool { snapshot.needsYou > 0 || errorMessage != nil }

  func start() {
    guard pollingTask == nil else { return }
    pollingTask = Task { [weak self] in
      guard let self else { return }
      await self.refresh()
      while !Task.isCancelled {
        do {
          try await Task.sleep(for: .seconds(20))
        } catch {
          return
        }
        await self.refresh()
      }
    }
  }

  func stop() {
    pollingTask?.cancel()
    pollingTask = nil
  }

  func refresh() async {
    guard !isRefreshing else { return }
    isRefreshing = true
    defer { isRefreshing = false }
    do {
      snapshot = try await dataSource.loadSnapshot()
      lastUpdated = Date()
      errorMessage = nil
    } catch {
      errorMessage = error.localizedDescription
    }
  }

  func openInOrca() {
    Task {
      do {
        try await dataSource.openInOrca()
      } catch {
        errorMessage = error.localizedDescription
      }
    }
  }
}
