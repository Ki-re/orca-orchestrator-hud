import AppKit
import SwiftUI

private let footerRelativeFormatter: RelativeDateTimeFormatter = {
  let formatter = RelativeDateTimeFormatter()
  formatter.unitsStyle = .short
  return formatter
}()

struct MenuBarContentView: View {
  @ObservedObject var model: MenuBarModel
  var useScrollView = true
  @Environment(\.colorScheme) private var systemScheme

  private var resolvedScheme: ColorScheme {
    model.appearance.colorScheme ?? systemScheme
  }

  var body: some View {
    let palette = HudPalette(scheme: resolvedScheme)

    VStack(spacing: 12) {
      // 1. Contextual Top Hero Banner
      if let banner = heroBanner(palette: palette) {
        banner
      }

      // 2. Centered Brand Header
      HStack {
        HStack(spacing: 5) {
          Circle()
            .fill(statusDotColor(palette))
            .frame(width: 6.5, height: 6.5)
          Text(model.headerStatusText)
            .font(.system(size: 11, weight: .medium))
            .foregroundStyle(palette.secondaryText)
            .lineLimit(1)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(palette.card, in: Capsule())
        .overlay(Capsule().strokeBorder(palette.cardBorder, lineWidth: 1))
        .frame(maxWidth: .infinity, alignment: .leading)

        HudEmblemView(dotColor: statusDotColor(palette))

        HStack(spacing: 2) {
          VorssaintHeaderIconButton(
            symbolName: "arrow.clockwise",
            help: "Refresh",
            isDisabled: model.isRefreshing,
            isSpinning: model.isRefreshing
          ) {
            Task { await model.refresh() }
          }
          VorssaintHeaderIconButton(
            symbolName: "arrow.up.forward.app",
            help: "Open in Orca"
          ) {
            model.openInOrca()
          }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
      }
      .padding(.top, 2)

      // 3. Icon-Only Segmented Tab Bar
      HStack(spacing: 4) {
        ForEach(HudTab.allCases) { tab in
          SegmentedTabButton(
            tab: tab,
            isSelected: !model.showingSettings && model.selectedTab == tab,
            dotColor: tabIndicatorColor(for: tab, palette: palette),
            count: model.snapshot.badgeCount(for: tab)
          ) {
            model.selectTab(tab)
          }
        }
      }
      .padding(4)
      .background(palette.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
      .overlay(
        RoundedRectangle(cornerRadius: 12, style: .continuous)
          .strokeBorder(palette.cardBorder, lineWidth: 1)
      )

      // 4. Uppercase Tracked Section Header
      HStack {
        Text(model.showingSettings ? "SETTINGS" : model.selectedTab.sectionHeader)
          .font(.system(size: 11, weight: .semibold))
          .tracking(0.8)
          .foregroundStyle(palette.secondaryText)
        Spacer()
        if let feedback = model.actionFeedback, model.isDemoMode {
          Text(feedback)
            .font(.system(size: 10.5))
            .foregroundStyle(palette.accentBlue)
        } else if !model.showingSettings && model.selectedTab == .slots && model.isLoadingSlots {
          Text("Loading slots…")
            .font(.system(size: 10.5))
            .foregroundStyle(palette.tertiaryText)
        } else if let lastUpdated = model.lastUpdated {
          Text(updatedLabel(for: lastUpdated))
            .font(.system(size: 10.5))
            .foregroundStyle(palette.tertiaryText)
        }
      }
      .padding(.horizontal, 2)

      // 5. Active Section Card
      Group {
        if useScrollView {
          ScrollView(.vertical, showsIndicators: false) {
            activeSectionContent
              .padding(.bottom, 2)
          }
          .frame(minHeight: 210, maxHeight: 390)
        } else {
          activeSectionContent
            .padding(.bottom, 2)
        }
      }

      // 6. Bottom 2-Button Footer
      HStack(spacing: 10) {
        VorssaintFooterButton(
          title: "Settings",
          symbolName: "gearshape",
          isActive: model.showingSettings
        ) {
          model.toggleSettings()
        }
        VorssaintFooterButton(
          title: "Quit",
          symbolName: "power"
        ) {
          model.stop()
          NSApplication.shared.terminate(nil)
        }
      }
    }
    .padding(14)
    .frame(width: 384)
    .background(palette.canvas)
    .preferredColorScheme(model.appearance.colorScheme)
  }

  @ViewBuilder
  private var activeSectionContent: some View {
    if model.showingSettings {
      SettingsCardView(model: model)
    } else {
      switch model.selectedTab {
      case .tasks:
        TasksCardView(model: model)
      case .agents:
        AgentsCardView(model: model)
      case .watchers:
        AutomationsCardView(automations: model.snapshot.watchers, isWatcher: true)
      case .schedules:
        AutomationsCardView(automations: model.snapshot.schedules, isWatcher: false)
      case .slots:
        SlotsCardView(model: model)
      }
    }
  }

  private func updatedLabel(for date: Date) -> String {
    let elapsed = Date().timeIntervalSince(date)
    if abs(elapsed) < 5 {
      return "Updated just now"
    }
    return "Updated \(footerRelativeFormatter.localizedString(for: date, relativeTo: Date()))"
  }

  private func heroBanner(palette: HudPalette) -> VorssaintBanner? {
    let s = model.snapshot
    if s.stalled > 0 || s.needsYou > 0 {
      let title: String
      if s.stalled > 0 && s.needsYou > 0 {
        title = "\(s.stalled) stalled · \(s.needsYou) waiting"
      } else if s.stalled > 0 {
        title = "\(s.stalled) \(s.stalled == 1 ? "task" : "tasks") stalled"
      } else {
        title = "\(s.needsYou) \(s.needsYou == 1 ? "decision" : "decisions") waiting"
      }
      let first = s.firstAttentionItem
      let subtitle = first?.title ?? s.unlinkedQuestions.first?.displaySubject ?? "Input needed in Orca"
      let canOpenSingleChat = s.stalled == 0 && s.needsYou == 1 && first?.chatId != nil

      return VorssaintBanner(
        title: title,
        subtitle: subtitle,
        symbolName: s.stalled > 0 ? "exclamationmark.triangle.fill" : "bell.badge.fill",
        buttonTitle: canOpenSingleChat ? "Open" : "Review",
        background: s.stalled > 0 ? palette.dangerBanner : palette.warningBanner
      ) {
        if canOpenSingleChat, let item = first, let chatId = item.chatId {
          model.openChat(bot: item.bot, chatId: chatId)
        } else {
          model.reviewAttention()
        }
      }
    }

    if let error = model.errorMessage {
      return VorssaintBanner(
        title: "Could not reach Orca",
        subtitle: error,
        symbolName: "wifi.exclamationmark",
        buttonTitle: "Retry",
        background: palette.dangerBanner
      ) {
        Task { await model.refresh() }
      }
    }

    return nil
  }

  private func statusDotColor(_ palette: HudPalette) -> Color {
    if model.snapshot.stalled > 0 || model.errorMessage != nil { return palette.danger }
    if model.snapshot.needsYou > 0 { return palette.warning }
    if model.snapshot.working > 0 { return palette.success }
    return palette.secondaryText
  }

  private func tabIndicatorColor(for tab: HudTab, palette: HudPalette) -> Color? {
    switch tab {
    case .tasks:
      if model.snapshot.stalled > 0 { return palette.danger }
      if model.snapshot.needsYou > 0 { return palette.warning }
      return nil
    case .agents:
      return model.snapshot.working > 0 ? palette.success : nil
    case .watchers:
      return nil
    case .schedules:
      return nil
    case .slots:
      return model.snapshot.slotsError != nil ? palette.warning : nil
    }
  }
}

private struct SegmentedTabButton: View {
  @Environment(\.colorScheme) private var colorScheme
  @StateObject private var hoverState = LocalBoolState()

  let tab: HudTab
  let isSelected: Bool
  let dotColor: Color?
  let count: Int
  let action: () -> Void

  var body: some View {
    let palette = HudPalette(scheme: colorScheme)
    Button(action: action) {
      ZStack(alignment: .topTrailing) {
        Image(systemName: tab.symbolName)
          .font(.system(size: 13.5, weight: isSelected ? .semibold : .medium))
          .foregroundStyle(isSelected ? palette.activeTabIcon : (hoverState.value ? palette.primaryText : palette.inactiveTabIcon))
          .frame(maxWidth: .infinity)
          .frame(height: 30)
          .background(
            RoundedRectangle(cornerRadius: 8, style: .continuous)
              .fill(isSelected ? palette.activeTabTint : (hoverState.value ? palette.chip.opacity(0.6) : Color.clear))
          )

        if let dotColor {
          Circle()
            .fill(dotColor)
            .frame(width: 5.5, height: 5.5)
            .offset(x: -10, y: 5)
        }
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(PressScaleButtonStyle())
    .onHover { hoverState.value = $0 }
    .help("\(tab.title) (\(count))")
    .accessibilityLabel("\(tab.title), \(count)")
  }
}
