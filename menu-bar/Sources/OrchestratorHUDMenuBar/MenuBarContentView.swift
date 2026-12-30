import AppKit
import SwiftUI

private let relativeFormatter: RelativeDateTimeFormatter = {
  let formatter = RelativeDateTimeFormatter()
  formatter.unitsStyle = .short
  return formatter
}()

struct MenuBarContentView: View {
  @ObservedObject var model: MenuBarModel

  var body: some View {
    VStack(spacing: 0) {
      HStack {
        Text("Orchestrator HUD")
          .font(.headline)
        Spacer()
        if model.isRefreshing {
          ProgressView()
            .controlSize(.small)
        }
        Button("Refresh", systemImage: "arrow.clockwise") {
          Task { await model.refresh() }
        }
        .disabled(model.isRefreshing)
        .controlSize(.small)
      }
      .padding(12)

      if let errorMessage = model.errorMessage {
        Label(errorMessage, systemImage: "exclamationmark.triangle")
          .font(.caption)
          .foregroundStyle(.orange)
          .lineLimit(2)
          .padding([.leading, .trailing, .bottom], 12)
      }

      Divider()

      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          HStack(spacing: 18) {
            Metric(title: "Needs input", value: model.snapshot.needsYou, tone: .orange)
            Metric(title: "Working", value: model.snapshot.working, tone: .green)
            Metric(title: "Waiting", value: model.snapshot.waiting, tone: .secondary)
            Metric(title: "Queued", value: model.snapshot.queued, tone: .secondary)
            Metric(title: "Slots", value: model.snapshot.slotsRunning, tone: .blue)
          }

          if model.snapshot.items.isEmpty && model.snapshot.agents.isEmpty && model.snapshot.automations.isEmpty {
            VStack(spacing: 8) {
              Image(systemName: "checkmark.circle")
                .font(.title2)
                .foregroundStyle(.secondary)
              Text("No open work")
                .font(.headline)
              Text("Open bot tasks and active agents appear here.")
                .font(.caption)
                .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 24)
          } else {
            if !model.snapshot.items.isEmpty {
              Section("Tasks (\(model.snapshot.items.count))") {
                ForEach(model.snapshot.items) { item in
                  VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline) {
                      StatusPill(text: item.statusLabel, tone: item.needsInput ? .orange : .secondary)
                      Spacer()
                    }
                    Text(item.title)
                      .font(.callout)
                      .lineLimit(2)
                    if let detail = item.detail {
                      Text(detail)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                    }
                  }
                  .padding(.vertical, 2)
                }
              }
            }

            if !model.snapshot.agents.isEmpty {
              Section("Agents (\(model.snapshot.agents.count))") {
                ForEach(model.snapshot.agents) { agent in
                  HStack(alignment: .firstTextBaseline) {
                    Text(agent.displayTitle)
                      .font(.callout)
                      .lineLimit(1)
                    Spacer()
                    Text(agent.stateLabel)
                      .font(.caption)
                      .foregroundStyle(agent.needsInput ? .orange : .secondary)
                  }
                  if let agentName = agent.agent {
                    Text(agentName)
                      .font(.caption)
                      .foregroundStyle(.secondary)
                  }
                }
              }
            }

            if !model.snapshot.watchers.isEmpty {
              Section("PR watchers (\(model.snapshot.watchers.count))") {
                ForEach(model.snapshot.watchers) { automation in
                  AutomationRow(automation: automation, showTrigger: true)
                }
              }
            }

            if !model.snapshot.schedules.isEmpty {
              Section("Schedules (\(model.snapshot.schedules.count))") {
                ForEach(model.snapshot.schedules) { automation in
                  AutomationRow(automation: automation, showTrigger: false)
                }
              }
            }

            if !model.snapshot.slots.isEmpty {
              Section("Slots (\(model.snapshot.slotsRunning)/\(model.snapshot.maxSlots))") {
                ForEach(model.snapshot.slots) { slot in
                  HStack {
                    Text(slot.displayNumber)
                      .font(.callout.monospacedDigit())
                      .frame(minWidth: 24, alignment: .leading)
                    Text(slot.state)
                      .font(.caption)
                      .foregroundStyle(slot.isRunning ? .green : .secondary)
                    Spacer()
                    Text(slot.issue ?? slot.holder ?? (slot.isReserved ? "Reserved" : "—"))
                      .font(.caption)
                      .foregroundStyle(.secondary)
                      .lineLimit(1)
                  }
                }
              }
            }
          }
        }
        .padding(12)
      }

      Divider()

      HStack {
        if let lastUpdated = model.lastUpdated {
          Text("Updated \(relativeFormatter.localizedString(for: lastUpdated, relativeTo: Date()))")
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        Spacer()
        Button("Open in Orca", systemImage: "arrow.up.forward.app") {
          model.openInOrca()
        }
        .controlSize(.small)
        Button("Quit", systemImage: "power") {
          model.stop()
          NSApplication.shared.terminate(nil)
        }
        .controlSize(.small)
      }
      .padding(12)
    }
    .frame(width: 420, height: 640)
  }
}

private struct Metric: View {
  let title: String
  let value: Int
  let tone: Color

  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      Text(title)
        .font(.caption2)
        .foregroundStyle(.secondary)
      Text("\(value)")
        .font(.title3)
        .fontWeight(.semibold)
        .foregroundStyle(tone)
    }
  }
}

private struct StatusPill: View {
  let text: String
  let tone: Color

  var body: some View {
    Text(text)
      .font(.caption2)
      .fontWeight(.medium)
      .foregroundStyle(tone)
      .padding(.horizontal, 6)
      .padding(.vertical, 2)
      .background(tone.opacity(0.12), in: Capsule())
  }
}

private struct AutomationRow: View {
  let automation: HudAutomation
  let showTrigger: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      Text(automation.name)
        .font(.callout)
        .lineLimit(2)
      HStack(spacing: 6) {
        Text(automation.agent)
        Text("·")
        Text(automation.isEnabled ? (automation.isWatcher ? "Watching" : "Enabled") : "Paused")
        Text("·")
        Text(showTrigger ? automation.triggerLabel : automation.schedule)
      }
      .font(.caption)
      .foregroundStyle(.secondary)
      if let deadline = automation.deadline {
        Text("\(showTrigger ? "Deadline" : "Next") \(relativeFormatter.localizedString(for: deadline, relativeTo: Date()))")
          .font(.caption)
          .foregroundStyle(.secondary)
      }
    }
    .padding(.vertical, 2)
  }
}
