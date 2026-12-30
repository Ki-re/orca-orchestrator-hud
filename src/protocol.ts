export type ItemStatus = 'needs-you' | 'in-progress' | 'waiting' | 'planned' | 'done' | 'canceled'
export type AgentState = 'working' | 'blocked' | 'needs-input' | 'waiting' | 'scheduled' | 'done' | 'idle'
export type AutomationKind = 'schedule' | 'watcher'

export type HudItemQuestionChoice = {
  label: string
  detail?: string | null
  recommended: boolean
}

export type HudItemPrompt = {
  prompt: string
  options: HudItemQuestionChoice[]
}

export type HudItemQuestion = {
  context: string | null
  prompts: HudItemPrompt[]
}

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
  itemQuestion: HudItemQuestion | null
  questionIds: string[]
  scheduledFor: number | null
  chatId: string | null
  workspaceId: string | null
  terminalId: string | null
  updatedAt: number | null
  stalled: boolean
  stallMinutes: number
  stallReason: string | null
}

export type HudQuestion = {
  id: string
  sender: string
  subject: string
  body: string
  options: string[]
  runId: string | null
  taskId: string | null
  dispatchId: string | null
  itemId: string | null
  createdAt: number | null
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
  kind: AutomationKind
  trigger: string | null
  schedule: string | null
  timezone: string
  enabled: boolean
  nextRunAt: number | null
  lastRunAt: number | null
  deadlineAt: number | null
}

export type HudSummary = {
  needsYou: number
  inProgress: number
  waiting: number
  queued: number
  scheduled: number
  working: number
  blockedAgents: number
  agentsNeedingInput: number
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
  includeWorkerQuestions: boolean
  slotCommand: string
  slotWorkingDir: string
  maxSlots: number
  issueUrlTemplate: string
}

export type HudSnapshot = {
  updatedAt: number
  summary: HudSummary
  items: HudItem[]
  questions: HudQuestion[]
  agents: HudWorkspaceAgent[]
  slots: HudSlotPool
  automations: HudAutomation[]
  warnings: string[]
  settings: Pick<HudSettings, 'botFilter' | 'stallThresholdMinutes' | 'maxSlots' | 'issueUrlTemplate' | 'includeWorkerQuestions'>
}

declare module 'orca' {
  interface PluginRequests {
    'hud.snapshot': { output: HudSnapshot }
    'hud.refresh': { output: HudSnapshot }
    'hud.focus': {
      input: { workspaceId?: string; terminalId?: string }
      output: { ok: boolean; reason?: string }
    }
    'hud.answer': {
      input: { questionId: string; body: string; runId?: string }
      output: { ok: boolean; reason?: string }
    }
    'hud.openChat': {
      input: { bot: string; chatId: string }
      output: { ok: boolean; reason?: string }
    }
  }
  interface PluginPanelEvents {
    'hud.updated': HudSnapshot
  }
}
