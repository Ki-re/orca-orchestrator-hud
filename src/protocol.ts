export type ItemStatus = 'needs-you' | 'in-progress' | 'waiting' | 'planned' | 'done' | 'canceled'
export type AgentState = 'working' | 'blocked' | 'waiting' | 'done' | 'idle'

export type HudItem = {
  id: string
  bot: string
  title: string
  status: ItemStatus
  note: string | null
  latestComment: string | null
  doneMeans: string | null
  prUrls: string[]
  issueKey: string | null
  issueUrl: string | null
  dispatchIds: string[]
  automationIds: string[]
  workspaceId: string | null
  terminalId: string | null
  updatedAt: number | null
  stalled: boolean
  stallMinutes: number
  stallReason: string | null
}

export type HudWorkspaceAgent = {
  id: string
  workspaceId: string | null
  workspaceName: string | null
  branch: string | null
  terminalId: string | null
  sessionId: string | null
  agent: string | null
  title: string | null
  state: AgentState
  stateStartedAt: number
  stageComment: string | null
  lastMessage: string | null
  prUrl: string | null
  issueKey: string | null
  issueUrl: string | null
  totalTokens: number | null
  stalled: boolean
  stallMinutes: number
}

export type HudSlot = {
  slot: string
  status: string
  holder: string | null
  task: string | null
  issueKey: string | null
  issueUrl: string | null
  running: boolean
  held: boolean
  reserved: boolean
}

export type HudSlotPool = {
  configured: boolean
  running: number
  held: number
  free: number
  maxSlots: number
  rows: HudSlot[]
  error: string | null
}

export type HudAutomation = {
  id: string
  name: string
  agent: string
  schedule: string | null
  timezone: string
  enabled: boolean
  nextRunAt: number | null
  lastRunAt: number | null
}

export type HudSummary = {
  needsYou: number
  inProgress: number
  waiting: number
  working: number
  blockedAgents: number
  stalled: number
  slotsRunning: number
  maxSlots: number
}

export type HudSettings = {
  botFilter: string
  pollIntervalSeconds: number
  stallThresholdMinutes: number
  notifyOnStall: boolean
  notifyOnNeedsYou: boolean
  slotCommand: string
  slotWorkingDir: string
  maxSlots: number
  issueUrlTemplate: string
}

export type HudSnapshot = {
  updatedAt: number
  summary: HudSummary
  items: HudItem[]
  agents: HudWorkspaceAgent[]
  slots: HudSlotPool
  automations: HudAutomation[]
  warnings: string[]
  settings: Pick<HudSettings, 'botFilter' | 'stallThresholdMinutes' | 'maxSlots' | 'issueUrlTemplate'>
}

declare module 'orca' {
  interface PluginRequests {
    'hud.snapshot': { output: HudSnapshot }
    'hud.refresh': { output: HudSnapshot }
    'hud.focus': {
      input: { workspaceId?: string; terminalId?: string }
      output: { ok: boolean; reason?: string }
    }
  }
  interface PluginPanelEvents {
    'hud.updated': HudSnapshot
  }
}
