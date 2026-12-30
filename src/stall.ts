import type {
  HudItem,
  HudSlotPool,
  HudSummary,
  HudWorkspaceAgent
} from './protocol'

export type StatusBarView = {
  text: string
  tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
  tooltip: string
}

function clamp(text: string, maxLen: number): string {
  return text.length <= maxLen ? text : `${text.slice(0, maxLen - 1)}…`
}

function normalize(value: string | null | undefined): string {
  return (value ?? '').toLowerCase()
}

function itemMatchesAgent(item: HudItem, agent: HudWorkspaceAgent): boolean {
  if (item.terminalId && agent.terminalId && item.terminalId === agent.terminalId) return true
  if (item.workspaceId && agent.workspaceId && item.workspaceId === agent.workspaceId) return true
  const issueKeys = item.title.match(/\b[A-Z]{2,10}-\d+\b/g) ?? []
  if (issueKeys.length > 0) {
    const haystack = `${normalize(agent.title)} ${normalize(agent.branch)} ${normalize(agent.workspaceName)}`
    return issueKeys.some((key) => haystack.includes(key.toLowerCase()))
  }
  return false
}

export function applyStallDetection(
  items: readonly HudItem[],
  agents: readonly HudWorkspaceAgent[],
  thresholdMinutes: number,
  now = Date.now()
): { items: HudItem[]; agents: HudWorkspaceAgent[] } {
  const thresholdMs = Math.max(1, thresholdMinutes) * 60_000

  const nextAgents = agents.map((agent) => {
    const elapsedMs = Math.max(0, now - agent.stateStartedAt)
    const elapsedMin = Math.floor(elapsedMs / 60_000)
    const stalled =
      (agent.state === 'blocked' || agent.state === 'waiting') && elapsedMs >= thresholdMs
    return {
      ...agent,
      stalled,
      stallMinutes: stalled ? elapsedMin : 0
    }
  })

  const nextItems = items.map((item) => {
    if (item.status !== 'in-progress') {
      return { ...item, stalled: false, stallMinutes: 0, stallReason: null }
    }
    const matching = nextAgents.filter((agent) => itemMatchesAgent(item, agent))
    const hasWorkingAgent = matching.some((agent) => agent.state === 'working')
    if (hasWorkingAgent) {
      return { ...item, stalled: false, stallMinutes: 0, stallReason: null }
    }

    const latestAgentTs = matching.reduce(
      (max, agent) => Math.max(max, agent.stateStartedAt),
      0
    )
    const effectiveTs = Math.max(item.updatedAt ?? 0, latestAgentTs)
    if (effectiveTs <= 0) {
      return { ...item, stalled: false, stallMinutes: 0, stallReason: null }
    }
    const elapsedMs = Math.max(0, now - effectiveTs)
    if (elapsedMs < thresholdMs) {
      return { ...item, stalled: false, stallMinutes: 0, stallReason: null }
    }

    const stallMinutes = Math.floor(elapsedMs / 60_000)
    const reason =
      matching.length === 0
        ? `No active agent seen for ${stallMinutes}m`
        : `No working agent for ${stallMinutes}m (last state: ${matching[0].state})`
    return {
      ...item,
      stalled: true,
      stallMinutes,
      stallReason: reason
    }
  })

  return { items: nextItems, agents: nextAgents }
}

export function buildSummary(
  items: readonly HudItem[],
  agents: readonly HudWorkspaceAgent[],
  slots: HudSlotPool
): HudSummary {
  const needsYou = items.filter((item) => item.status === 'needs-you').length
  const inProgress = items.filter((item) => item.status === 'in-progress').length
  const waiting = items.filter((item) => item.status === 'waiting').length
  const stalledItems = items.filter((item) => item.stalled).length
  const working = agents.filter((agent) => agent.state === 'working').length
  const blockedAgents = agents.filter(
    (agent) => agent.state === 'blocked' || agent.state === 'waiting'
  ).length
  return {
    needsYou,
    inProgress,
    waiting,
    working,
    blockedAgents,
    stalled: stalledItems,
    slotsRunning: slots.running,
    maxSlots: slots.maxSlots
  }
}

export function formatStatusBar(summary: HudSummary): StatusBarView {
  const parts: string[] = []
  if (summary.stalled > 0) parts.push(`${summary.stalled} stalled`)
  if (summary.needsYou > 0) parts.push(`${summary.needsYou} needs you`)
  if (summary.working > 0) parts.push(`${summary.working} working`)
  if (summary.waiting > 0) parts.push(`${summary.waiting} waiting`)
  if (summary.maxSlots > 0) {
    parts.push(`${summary.slotsRunning}/${summary.maxSlots} slots`)
  } else if (summary.slotsRunning > 0) {
    parts.push(`${summary.slotsRunning} slots`)
  }

  const text = parts.length > 0 ? clamp(parts.join(' · '), 64) : 'HUD: idle'
  let tone: StatusBarView['tone'] = 'neutral'
  if (summary.stalled > 0) tone = 'danger'
  else if (summary.needsYou > 0 || summary.blockedAgents > 0) tone = 'warning'
  else if (summary.working > 0) tone = 'success'

  const tooltipLines = [
    'Orchestrator HUD — click to open',
    `Needs you: ${summary.needsYou} · In progress: ${summary.inProgress} · Waiting: ${summary.waiting}`,
    `Active agents: ${summary.working} working · ${summary.blockedAgents} waiting on input · ${summary.stalled} stalled`
  ]
  if (summary.maxSlots > 0 || summary.slotsRunning > 0) {
    const slotText =
      summary.maxSlots > 0
        ? `${summary.slotsRunning}/${summary.maxSlots} running`
        : `${summary.slotsRunning} running`
    tooltipLines.push(`Slots: ${slotText}`)
  }

  return {
    text,
    tone,
    tooltip: clamp(tooltipLines.join('\n'), 256)
  }
}

export function formatVerdict(summary: HudSummary, items: readonly HudItem[]): string {
  const maxStallMin = items.reduce(
    (max, item) => (item.stalled ? Math.max(max, item.stallMinutes) : max),
    0
  )
  const stallAge = maxStallMin > 0 ? ` (${maxStallMin}m)` : ''
  if (summary.stalled > 0 && summary.needsYou > 0) {
    return `${summary.stalled} stalled${stallAge} · ${summary.needsYou} waiting on you`
  }
  if (summary.stalled > 0) {
    const noun = summary.stalled === 1 ? 'task' : 'tasks'
    return `${summary.stalled} ${noun} stalled${stallAge} — inspect or jump`
  }
  if (summary.needsYou > 0) {
    const noun = summary.needsYou === 1 ? 'decision' : 'decisions'
    return `${summary.needsYou} ${noun} waiting on you`
  }
  if (summary.working > 0) {
    const noun = summary.working === 1 ? 'agent' : 'agents'
    const base = `Active · ${summary.working} ${noun} running`
    return summary.waiting > 0 ? `${base} · ${summary.waiting} waiting on review` : base
  }
  if (summary.waiting > 0) {
    return `Quiet · ${summary.waiting} waiting on review or external`
  }
  return 'All clear · no open work'
}
