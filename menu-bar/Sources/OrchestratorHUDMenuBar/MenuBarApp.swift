import SwiftUI

@main
struct OrchestratorHUDMenuBarApp: App {
  @StateObject private var model: MenuBarModel

  init() {
    let model = MenuBarModel()
    model.start()
    _model = StateObject(wrappedValue: model)
  }

  var body: some Scene {
    MenuBarExtra {
      MenuBarContentView(model: model)
    } label: {
      Label(model.badgeText, systemImage: "gauge")
        .labelStyle(.titleAndIcon)
        .foregroundStyle(model.needsAttention ? Color.orange : Color.primary)
    }
    .menuBarExtraStyle(.window)
  }
}
