import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import {
  defaultCommandRunner,
  expandHome,
  resolveOrcaCli,
  splitCommand,
  type CommandRunner
} from './cli'
import {
  extractIssueKey,
  parseAgentList,
  parseAutomations,
  parseBotItemQuestion,
  parseBotItems,
  parseBotList,
  parsePendingQuestions,
  parseSlotOutput,
  parseWorktreePs,
  resolveIssueUrl,
  type WorktreeHint
} from './parsers'
import type {
  HudAutomation,
  HudItem,
  HudQuestion,
  HudSettings,
  HudSlotPool,
  HudSnapshot,
  HudWorkspaceAgent
} from './protocol'
import { applyStallDetection, buildSummary, formatStatusBar } from './stall'

const STATUS_BAR_ITEM_ID = 'fleet-status'
const NOTIFIED_STORAGE_KEY = 'notifiedKeys'

const DEFAULT_SETTINGS: HudSettings = {
  botFilter: '',
  pollIntervalSeconds: 20,
  stallThresholdMinutes: 25,
  notifyOnStall: true,
  notifyOnNeedsYou: true,
  includeWorkerQuestions: false,
  slotCommand: '',
  slotWorkingDir: '',
  maxSlots: 0,
  issueUrlTemplate: ''
}

export type WorkerDeps = {
  runner?: CommandRunner
  cliPath?: string
  now?: () => number
  enablePolling?: boolean
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback
  return Math.max(min, Math.min(max, num))
}

function parseSettings(raw: Record<string, JsonValue>): HudSettings {
  return {
    botFilter: typeof raw.botFilter === 'string' ? raw.botFilter.trim() : DEFAULT_SETTINGS.botFilter,
    pollIntervalSeconds: clampInt(raw.pollIntervalSeconds, DEFAULT_SETTINGS.pollIntervalSeconds, 5, 300),
    stallThresholdMinutes: clampInt(raw.stallThresholdMinutes, DEFAULT_SETTINGS.stallThresholdMinutes, 5, 240),
    notifyOnStall: typeof raw.notifyOnStall === 'boolean' ? raw.notifyOnStall : DEFAULT_SETTINGS.notifyOnStall,
    notifyOnNeedsYou: typeof raw.notifyOnNeedsYou === 'boolean' ? raw.notifyOnNeedsYou : DEFAULT_SETTINGS.notifyOnNeedsYou,
    includeWorkerQuestions: typeof raw.includeWorkerQuestions === 'boolean' ? raw.includeWorkerQuestions : DEFAULT_SETTINGS.includeWorkerQuestions,
    slotCommand: typeof raw.slotCommand === 'string' ? raw.slotCommand.trim() : DEFAULT_SETTINGS.slotCommand,
    slotWorkingDir: typeof raw.slotWorkingDir === 'string' ? raw.slotWorkingDir.trim() : DEFAULT_SETTINGS.slotWorkingDir,
    maxSlots: clampInt(raw.maxSlots, DEFAULT_SETTINGS.maxSlots, 0, 64),
    issueUrlTemplate: typeof raw.issueUrlTemplate === 'string' ? raw.issueUrlTemplate.trim() : DEFAULT_SETTINGS.issueUrlTemplate
  }
}

function emptySlotPool(maxSlots: number, configured = false, error: string | null = null): HudSlotPool {
  return { configured, running: 0, held: 0, free: 0, maxSlots, rows: [], error }
}

function emptySnapshot(now: number, settings: HudSettings): HudSnapshot {
  return {
    updatedAt: now,
    summary: {
      needsYou: 0,
      inProgress: 0,
      waiting: 0,
      queued: 0,
      scheduled: 0,
      working: 0,
      blockedAgents: 0,
      agentsNeedingInput: 0,
      stalled: 0,
      slotsRunning: 0,
      maxSlots: settings.maxSlots
    },
    items: [],
    questions: [],
    agents: [],
    slots: emptySlotPool(settings.maxSlots, Boolean(settings.slotCommand)),
    automations: [],
    warnings: [],
    settings: {
      botFilter: settings.botFilter,
      stallThresholdMinutes: settings.stallThresholdMinutes,
      maxSlots: settings.maxSlots,
      issueUrlTemplate: settings.issueUrlTemplate,
      includeWorkerQuestions: settings.includeWorkerQuestions
    }
  }
}

function normalizeLower(value: string | null | undefined): string | null {
  const trimmed = value?.trim().toLowerCase()
  return trimmed && trimmed.length > 0 ? trimmed : null
}

function agentsMatch(a: HudWorkspaceAgent, b: HudWorkspaceAgent): boolean {
  if (a.sessionId && b.sessionId && a.sessionId === b.sessionId) return true
  if (a.terminalId && b.terminalId && a.terminalId === b.terminalId) return true
  if (a.id === b.id) return true
  if (
    (a.sessionId && (a.sessionId === b.id || a.sessionId === b.terminalId)) ||
    (b.sessionId && (b.sessionId === a.id || b.sessionId === a.terminalId))
  ) {
    return true
  }
  if (a.sessionId && b.sessionId && a.sessionId !== b.sessionId) return false
  if (a.terminalId && b.terminalId && a.terminalId !== b.terminalId) return false

  const aWsName = normalizeLower(a.workspaceName)
  const bWsName = normalizeLower(b.workspaceName)
  const aBranch = normalizeLower(a.branch)
  const bBranch = normalizeLower(b.branch)
  const sameWorkspace =
    Boolean(a.workspaceId && b.workspaceId && a.workspaceId === b.workspaceId) ||
    Boolean(aWsName && bWsName && aWsName === bWsName && (!aBranch || !bBranch || aBranch === bBranch))
  if (!sameWorkspace) return false

  const aProvider = normalizeLower(a.agent)
  const bProvider = normalizeLower(b.agent)
  const sameProvider = !aProvider || !bProvider || aProvider === bProvider

  const aTitle = normalizeLower(a.title)
  const bTitle = normalizeLower(b.title)
  const sameTitle = !aTitle || !bTitle || aTitle === bTitle
  return sameProvider && sameTitle
}

function combineAgent(existing: HudWorkspaceAgent, incoming: HudWorkspaceAgent): HudWorkspaceAgent {
  return {
    ...existing,
    ...incoming,
    workspaceId: incoming.workspaceId ?? existing.workspaceId,
    terminalId: incoming.terminalId ?? existing.terminalId,
    sessionId: incoming.sessionId ?? existing.sessionId,
    workspaceName: incoming.workspaceName ?? existing.workspaceName,
    branch: incoming.branch ?? existing.branch,
    agent: incoming.agent ?? existing.agent,
    title: incoming.title ?? existing.title,
    stageComment: incoming.stageComment ?? existing.stageComment,
    lastMessage: incoming.lastMessage ?? existing.lastMessage,
    prUrl: incoming.prUrl ?? existing.prUrl,
    issueKey: incoming.issueKey ?? existing.issueKey,
    issueUrl: incoming.issueUrl ?? existing.issueUrl,
    totalTokens: incoming.totalTokens ?? existing.totalTokens
  }
}

export function mergeAgents(primary: HudWorkspaceAgent[], secondary: HudWorkspaceAgent[]): HudWorkspaceAgent[] {
  const merged: HudWorkspaceAgent[] = []
  for (const agent of secondary) {
    const idx = merged.findIndex((existing) => agentsMatch(existing, agent))
    if (idx >= 0) {
      merged[idx] = combineAgent(merged[idx], agent)
    } else {
      merged.push(agent)
    }
  }
  for (const agent of primary) {
    const idx = merged.findIndex((existing) => agentsMatch(existing, agent))
    if (idx >= 0) {
      merged[idx] = combineAgent(merged[idx], agent)
    } else {
      merged.push(agent)
    }
  }
  return merged
}

function parseJsonSafe(text: string): unknown | null {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function mergeHints(
  items: HudItem[],
  agents: HudWorkspaceAgent[],
  hints: WorktreeHint[],
  sessionTokensByWorkspace: Map<string, number>,
  sessionTokensById: Map<string, number>,
  issueUrlTemplate: string
): { items: HudItem[]; agents: HudWorkspaceAgent[] } {
  const hintByWorkspaceId = new Map<string, WorktreeHint>()
  const hintByBranch = new Map<string, WorktreeHint>()
  const hintByDispatch = new Map<string, WorktreeHint>()

  for (const hint of hints) {
    if (hint.workspaceId) hintByWorkspaceId.set(hint.workspaceId, hint)
    if (hint.branch) hintByBranch.set(hint.branch, hint)
    for (const disp of hint.dispatchIds) hintByDispatch.set(disp, hint)
  }

  const enrichedAgents = agents.map((agent) => {
    const hint =
      (agent.workspaceId ? hintByWorkspaceId.get(agent.workspaceId) : undefined) ??
      (agent.branch ? hintByBranch.get(agent.branch) : undefined)
    const tokens =
      (agent.sessionId ? sessionTokensById.get(agent.sessionId) : undefined) ??
      (agent.workspaceId ? sessionTokensByWorkspace.get(agent.workspaceId) : undefined) ??
      agent.totalTokens
    const workspaceName = agent.workspaceName ?? hint?.name ?? null
    const branch = agent.branch ?? hint?.branch ?? null
    const explicitIssueUrl = agent.issueUrl ?? hint?.issueUrl ?? null
    const issueKey = agent.issueKey ?? extractIssueKey(agent.title, branch, workspaceName, explicitIssueUrl)
    return {
      ...agent,
      workspaceName,
      branch,
      stageComment: hint?.comment ?? agent.stageComment,
      lastMessage: agent.lastMessage ?? hint?.lastSaid ?? null,
      prUrl: agent.prUrl ?? hint?.prUrl ?? null,
      issueKey,
      issueUrl: resolveIssueUrl(explicitIssueUrl, issueKey, issueUrlTemplate),
      totalTokens: tokens ?? null
    }
  })

  const enrichedItems = items.map((item) => {
    let workspaceId = item.workspaceId
    let terminalId = item.terminalId
    let explicitIssueUrl = item.issueUrl
    const prUrls = new Set(item.prUrls)

    for (const disp of item.dispatchIds) {
      const hint = hintByDispatch.get(disp)
      if (!hint) continue
      workspaceId ??= hint.workspaceId
      if (hint.prUrl) prUrls.add(hint.prUrl)
      explicitIssueUrl ??= hint.issueUrl
    }

    if (workspaceId) {
      const directHint = hintByWorkspaceId.get(workspaceId)
      if (directHint) {
        if (directHint.prUrl) prUrls.add(directHint.prUrl)
        explicitIssueUrl ??= directHint.issueUrl
      }
    }

    const initialKey = item.issueKey ?? extractIssueKey(item.title, explicitIssueUrl)
    if (!workspaceId && initialKey && !initialKey.startsWith('#')) {
      const matchedHint = hints.find((h) => {
        const hay = `${h.name ?? ''} ${h.branch ?? ''} ${h.comment ?? ''} ${h.issueUrl ?? ''}`.toLowerCase()
        return hay.includes(initialKey.toLowerCase())
      })
      if (matchedHint) {
        workspaceId = matchedHint.workspaceId
        if (matchedHint.prUrl) prUrls.add(matchedHint.prUrl)
        explicitIssueUrl ??= matchedHint.issueUrl
      }
    }

    if (!terminalId && workspaceId) {
      const liveAgent = enrichedAgents.find((a) => a.workspaceId === workspaceId && a.terminalId)
      if (liveAgent?.terminalId) terminalId = liveAgent.terminalId
    }

    const issueKey = item.issueKey ?? extractIssueKey(item.title, explicitIssueUrl)
    return {
      ...item,
      workspaceId,
      terminalId,
      prUrls: [...prUrls],
      issueKey,
      issueUrl: resolveIssueUrl(explicitIssueUrl, issueKey, issueUrlTemplate)
    }
  })

  return { items: enrichedItems, agents: enrichedAgents }
}

function stateSortRank(state: HudWorkspaceAgent['state']): number {
  if (state === 'blocked' || state === 'needs-input') return 0
  if (state === 'waiting') return 1
  if (state === 'working') return 2
  if (state === 'scheduled') return 3
  if (state === 'done') return 4
  return 5
}

function itemSortRank(item: HudItem): number {
  if (item.stalled) return 0
  if (item.status === 'needs-you' || (item.questionIds ?? []).length > 0) return 1
  if (item.status === 'in-progress') return 2
  if (item.status === 'waiting' && item.scheduledFor != null) return 3
  if (item.status === 'waiting') return 4
  return 5
}

function linkItemsAndQuestions(
  items: HudItem[],
  questions: HudQuestion[],
  automations: HudAutomation[]
): { items: HudItem[]; questions: HudQuestion[] } {
  const automationById = new Map(automations.map((auto) => [auto.id, auto]))
  const nextItems = items.map((item) => {
    const runTimes = item.automationIds
      .map((id) => automationById.get(id)?.nextRunAt)
      .filter((at): at is number => typeof at === 'number')
    return {
      ...item,
      questionIds: [...(item.questionIds ?? [])],
      scheduledFor: runTimes.length > 0 ? Math.min(...runTimes) : item.scheduledFor
    }
  })
  const nextQuestions = questions.map((question) => ({ ...question }))

  for (const question of nextQuestions) {
    let item = question.taskId ? nextItems.find((entry) => entry.id === question.taskId) : undefined
    if (!item && question.dispatchId) {
      item = nextItems.find((entry) => entry.dispatchIds.includes(question.dispatchId!))
    }
    if (!item) {
      const issueKey = extractIssueKey(question.subject, question.body)
      if (issueKey) item = nextItems.find((entry) => entry.issueKey === issueKey)
    }
    if (!item) continue
    question.itemId = `${item.bot}:${item.id}`
    if (!(item.questionIds ?? []).includes(question.id)) item.questionIds.push(question.id)
  }

  return { items: nextItems, questions: nextQuestions }
}

export type WorkerController = {
  refresh(): Promise<HudSnapshot>
  getSnapshot(): HudSnapshot
  dispose(): void
}

export function createWorkerController(orca: OrcaWorkerApi, deps: WorkerDeps = {}): WorkerController {
  const runner = deps.runner ?? defaultCommandRunner
  const cliPath = deps.cliPath ?? resolveOrcaCli()
  const now = deps.now ?? (() => Date.now())
  const enablePolling = deps.enablePolling ?? true

  let settings: HudSettings = { ...DEFAULT_SETTINGS }
  let snapshot: HudSnapshot = emptySnapshot(now(), settings)
  let inFlight: Promise<HudSnapshot> | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let disposed = false
  let notifiedLoaded = false
  let notifiedKeys = new Set<string>()
  const disposables: { dispose(): void }[] = []

  async function loadNotifiedKeys(): Promise<void> {
    if (notifiedLoaded) return
    notifiedLoaded = true
    try {
      const stored = await orca.storage.get(NOTIFIED_STORAGE_KEY)
      if (Array.isArray(stored)) {
        notifiedKeys = new Set(stored.filter((entry): entry is string => typeof entry === 'string'))
      }
    } catch {
      notifiedKeys = new Set()
    }
  }

  async function saveNotifiedKeys(): Promise<void> {
    try {
      await orca.storage.set(NOTIFIED_STORAGE_KEY, [...notifiedKeys])
    } catch {
      // Non-fatal: notifications still work in-memory for this session.
    }
  }

  async function updateStatusBar(next: HudSnapshot): Promise<void> {
    if (!orca.host.has('statusBar.update')) return
    const view = formatStatusBar(next.summary)
    try {
      await orca.host.call('statusBar.update', {
        id: STATUS_BAR_ITEM_ID,
        text: view.text,
        tone: view.tone,
        tooltip: view.tooltip,
        visible: true
      })
    } catch (err) {
      orca.log(`statusBar.update failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  async function maybeNotify(next: HudSnapshot): Promise<void> {
    await loadNotifiedKeys()
    const activeKeys = new Set<string>()
    let dirty = false

    for (const item of next.items) {
      if (settings.notifyOnStall && item.stalled) {
        const key = `stall:${item.bot}:${item.id}`
        activeKeys.add(key)
        if (!notifiedKeys.has(key)) {
          notifiedKeys.add(key)
          dirty = true
          if (orca.host.has('notifications.show')) {
            try {
              await orca.host.call('notifications.show', {
                title: `Stalled: ${item.title}`,
                body: item.stallReason ?? `No active agent seen for ${item.stallMinutes}m.`
              })
            } catch {
              // Ignore desktop notification failures.
            }
          }
        }
      }
      if (settings.notifyOnNeedsYou && (item.status === 'needs-you' || (item.questionIds ?? []).length > 0)) {
        const key = `needs-you:${item.bot}:${item.id}`
        activeKeys.add(key)
        if (!notifiedKeys.has(key)) {
          notifiedKeys.add(key)
          dirty = true
          if (orca.host.has('notifications.show')) {
            try {
              await orca.host.call('notifications.show', {
                title: `Needs input: ${item.title}`,
                body: item.note ?? `Open ${item.bot} to answer this item.`
              })
            } catch {
              // Ignore desktop notification failures.
            }
          }
        }
      }
    }

    for (const question of next.questions) {
      if (!settings.notifyOnNeedsYou || question.itemId) continue
      const key = `question:${question.id}`
      activeKeys.add(key)
      if (notifiedKeys.has(key)) continue
      notifiedKeys.add(key)
      dirty = true
      if (orca.host.has('notifications.show')) {
        try {
          await orca.host.call('notifications.show', {
            title: `Needs input: ${question.subject}`,
            body: question.body.slice(0, 180)
          })
        } catch {
          // Ignore desktop notification failures.
        }
      }
    }

    for (const existing of [...notifiedKeys]) {
      if (!activeKeys.has(existing)) {
        notifiedKeys.delete(existing)
        dirty = true
      }
    }
    if (dirty) await saveNotifiedKeys()
  }

  function publish(next: HudSnapshot): void {
    snapshot = next
    orca.panels.post('hud.updated', next)
  }

  function recomputeFromCurrent(mutator?: (items: HudItem[], agents: HudWorkspaceAgent[]) => { items: HudItem[]; agents: HudWorkspaceAgent[] }): void {
    const base = mutator ? mutator(snapshot.items, snapshot.agents) : { items: snapshot.items, agents: snapshot.agents }
    const detected = applyStallDetection(base.items, base.agents, settings.stallThresholdMinutes, now())
    const sortedItems = [...detected.items].sort((a, b) => itemSortRank(a) - itemSortRank(b) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    const sortedAgents = [...detected.agents].sort((a, b) => stateSortRank(a.state) - stateSortRank(b.state) || b.stateStartedAt - a.stateStartedAt)
    const next: HudSnapshot = {
      ...snapshot,
      updatedAt: now(),
      items: sortedItems,
      agents: sortedAgents,
      summary: buildSummary(sortedItems, sortedAgents, snapshot.slots, snapshot.questions, {
        includeWorkerQuestions: settings.includeWorkerQuestions
      }),
      settings: {
        botFilter: settings.botFilter,
        stallThresholdMinutes: settings.stallThresholdMinutes,
        maxSlots: settings.maxSlots,
        issueUrlTemplate: settings.issueUrlTemplate,
        includeWorkerQuestions: settings.includeWorkerQuestions
      }
    }
    publish(next)
    void updateStatusBar(next)
  }

  async function runCliJson(args: readonly string[], warnings: string[], label: string): Promise<unknown | null> {
    const res = await runner(cliPath, args, { timeoutMs: 8000 })
    if (!res.ok) {
      if (res.error && !res.error.includes('runtime_access_denied')) {
        warnings.push(`${label}: ${res.error}`)
      }
      return null
    }
    const parsed = parseJsonSafe(res.stdout)
    if (parsed === null && res.stdout.trim().length > 0) {
      warnings.push(`${label}: returned non-JSON output`)
    }
    return parsed
  }

  async function loadHostData(): Promise<{
    workspaces: Array<{
      id: string
      name: string
      branch: string | null
      status?: { state: 'working' | 'permission' | 'done' | 'active' | 'inactive'; lastActivityAt: number | null }
    }>
    hostAgents: HudWorkspaceAgent[]
    automations: HudAutomation[]
    tokensByWorkspace: Map<string, number>
    tokensBySession: Map<string, number>
  }> {
    let workspaces: Array<{
      id: string
      name: string
      branch: string | null
      status?: { state: 'working' | 'permission' | 'done' | 'active' | 'inactive'; lastActivityAt: number | null }
    }> = []
    const hostAgents: HudWorkspaceAgent[] = []
    let automations: HudAutomation[] = []
    const tokensByWorkspace = new Map<string, number>()
    const tokensBySession = new Map<string, number>()

    if (orca.host.has('workspace.list')) {
      try {
        const res = await orca.host.call('workspace.list', { includeStatus: true })
        workspaces = res.workspaces.map((ws) => ({
          id: ws.id,
          name: ws.name,
          branch: ws.branch,
          status: ws.status ? { state: ws.status.state, lastActivityAt: ws.status.lastActivityAt } : undefined
        }))
      } catch {
        // Leave empty if unavailable.
      }
    }

    if (orca.host.has('agents.list')) {
      const canQueryByWorkspace = orca.api.minor >= 10 && workspaces.length > 0
      const targets = canQueryByWorkspace ? workspaces.slice(0, 20).map((ws) => ws.id) : [undefined]
      const seen = new Set<string>()
      for (const workspaceId of targets) {
        try {
          const res = await orca.host.call('agents.list', workspaceId ? { workspaceId } : undefined)
          const wsMeta = workspaceId ? workspaces.find((ws) => ws.id === workspaceId) : undefined
          for (const a of res.agents) {
            const key = a.sessionId ?? a.terminalId ?? `${workspaceId ?? 'focused'}:${a.title ?? a.agent ?? 'agent'}`
            if (seen.has(key)) continue
            seen.add(key)
            hostAgents.push({
              id: key,
              workspaceId: workspaceId ?? null,
              workspaceName: wsMeta?.name ?? null,
              branch: wsMeta?.branch ?? null,
              terminalId: a.terminalId,
              sessionId: a.sessionId ?? null,
              agent: a.agent,
              title: a.title ?? a.task?.title ?? null,
              state: a.state,
              stateStartedAt: a.stateStartedAt,
              stageComment: null,
              lastMessage: null,
              prUrl: null,
              issueKey: extractIssueKey(a.title ?? a.task?.title, wsMeta?.branch, wsMeta?.name),
              issueUrl: null,
              totalTokens: null,
              stalled: false,
              stallMinutes: 0
            })
          }
        } catch {
          // Ignore individual workspace read errors.
        }
      }
    }

    if (orca.host.has('automation.list')) {
      try {
        const res = await orca.host.call('automation.list')
        automations = res.automations.map((auto) => ({
          id: auto.id,
          name: auto.name,
          agent: auto.agent,
          kind: 'schedule',
          trigger: null,
          schedule: auto.schedule,
          timezone: auto.timezone,
          enabled: auto.enabled,
          nextRunAt: auto.nextRunAt,
          lastRunAt: auto.lastRunAt,
          deadlineAt: null
        }))
      } catch {
        // Leave empty if unavailable.
      }
    }

    if (orca.host.has('agent.listSessions')) {
      try {
        const res = await orca.host.call('agent.listSessions', { limit: 50 })
        for (const s of res.sessions) {
          if (s.totalTokens > 0) {
            tokensBySession.set(s.sessionId, s.totalTokens)
            if (s.workspaceId && !tokensByWorkspace.has(s.workspaceId)) {
              tokensByWorkspace.set(s.workspaceId, s.totalTokens)
            }
          }
        }
      } catch {
        // Leave empty if unavailable.
      }
    }

    return { workspaces, hostAgents, automations, tokensByWorkspace, tokensBySession }
  }

  async function loadCliData(warnings: string[]): Promise<{
    items: HudItem[]
    questions: HudQuestion[]
    cliAgents: HudWorkspaceAgent[]
    hints: WorktreeHint[]
    slots: HudSlotPool
    automations: HudAutomation[] | null
  }> {
    const items: HudItem[] = []
    const targetBots: string[] = []
    if (settings.botFilter) {
      targetBots.push(settings.botFilter)
    } else {
      const botListRaw = await runCliJson(['bot', 'list', '--json'], warnings, 'bot list')
      if (botListRaw !== null) targetBots.push(...parseBotList(botListRaw))
    }

    const [worktreeRaw, agentListRaw, slotPool, automationsRaw, inboxRaw] = await Promise.all([
      runCliJson(['worktree', 'ps', '--limit', '40', '--json'], warnings, 'worktree ps'),
      runCliJson(['agent', 'list', '--json'], warnings, 'agent list'),
      loadSlots(warnings),
      runCliJson(['automations', 'list', '--json'], warnings, 'automations list'),
      settings.includeWorkerQuestions
        ? runCliJson(['orchestration', 'inbox', '--pending-questions', '--full', '--json'], warnings, 'pending questions')
        : Promise.resolve(null)
    ])

    for (const botName of targetBots) {
      const raw = await runCliJson(['bot', 'item', 'list', '--bot', botName, '--limit', '100', '--json'], warnings, `items (${botName})`)
      if (raw === null) continue
      const parsed = parseBotItems(raw, botName)
      await Promise.all(parsed.map(async (item) => {
        if (item.status !== 'needs-you') return
        const detailed = await runCliJson(['bot', 'item', 'show', item.id, '--json'], warnings, `item ${item.id}`)
        if (detailed !== null) item.itemQuestion = parseBotItemQuestion(detailed) ?? item.itemQuestion
      }))
      items.push(...parsed)
    }

    const hints = worktreeRaw ? parseWorktreePs(worktreeRaw) : []
    const cliAgents = agentListRaw ? parseAgentList(agentListRaw) : []
    return {
      items,
      questions: inboxRaw ? parsePendingQuestions(inboxRaw) : [],
      cliAgents,
      hints,
      slots: slotPool,
      automations: automationsRaw ? parseAutomations(automationsRaw) : null
    }
  }

  async function loadSlots(warnings: string[]): Promise<HudSlotPool> {
    if (!settings.slotCommand) {
      return emptySlotPool(settings.maxSlots, false, null)
    }
    const parts = splitCommand(settings.slotCommand)
    if (parts.length === 0) {
      return emptySlotPool(settings.maxSlots, true, 'Slot command is empty.')
    }
    const cwd = settings.slotWorkingDir ? expandHome(settings.slotWorkingDir) : undefined
    const res = await runner(parts[0], parts.slice(1), { cwd, timeoutMs: 30_000 })
    if (!res.ok) {
      const msg = res.error ?? 'Failed to run slot status command.'
      warnings.push(`slots: ${msg}`)
      return emptySlotPool(settings.maxSlots, true, msg)
    }
    return parseSlotOutput(res.stdout, settings.maxSlots, true)
  }

  async function refreshInternal(): Promise<HudSnapshot> {
    try {
      const rawSettings = await orca.settings.get()
      settings = parseSettings(rawSettings)
    } catch {
      // Keep current settings if settings.get fails.
    }

    const warnings: string[] = []
    const [hostData, cliData] = await Promise.all([loadHostData(), loadCliData(warnings)])

    const combinedAgents = mergeAgents(cliData.cliAgents, hostData.hostAgents)
    const hintMerged = mergeHints(
      cliData.items,
      combinedAgents,
      cliData.hints,
      hostData.tokensByWorkspace,
      hostData.tokensBySession,
      settings.issueUrlTemplate
    )
    const automations = cliData.automations ?? hostData.automations
    const linked = linkItemsAndQuestions(hintMerged.items, cliData.questions, automations)

    const enrichedSlots: HudSlotPool = {
      ...cliData.slots,
      rows: cliData.slots.rows.map((row) => ({
        ...row,
        issueUrl: resolveIssueUrl(row.issueUrl, row.issueKey, settings.issueUrlTemplate)
      }))
    }

    // Surface workspaces marked working/permission even when agents.list omitted them.
    for (const ws of hostData.workspaces) {
      if (!ws.status || ws.status.state === 'inactive') continue
      const wsNameLower = normalizeLower(ws.name)
      const wsBranchLower = normalizeLower(ws.branch)
      const alreadyCovered = hintMerged.agents.some(
        (a) =>
          a.workspaceId === ws.id ||
          (wsNameLower !== null && normalizeLower(a.workspaceName) === wsNameLower) ||
          (wsBranchLower !== null && normalizeLower(a.branch) === wsBranchLower)
      )
      if (alreadyCovered) continue
      if (ws.status.state === 'working' || ws.status.state === 'permission') {
        const wsIssueKey = extractIssueKey(ws.name, ws.branch)
        hintMerged.agents.push({
          id: `ws:${ws.id}`,
          workspaceId: ws.id,
          workspaceName: ws.name,
          branch: ws.branch,
          terminalId: null,
          sessionId: null,
          agent: null,
          title: ws.name,
          state: ws.status.state === 'permission' ? 'blocked' : 'working',
          stateStartedAt: ws.status.lastActivityAt ?? now(),
          stageComment: null,
          lastMessage: null,
          prUrl: null,
          issueKey: wsIssueKey,
          issueUrl: resolveIssueUrl(null, wsIssueKey, settings.issueUrlTemplate),
          totalTokens: hostData.tokensByWorkspace.get(ws.id) ?? null,
          stalled: false,
          stallMinutes: 0
        })
      }
    }

    const detected = applyStallDetection(
      linked.items,
      hintMerged.agents,
      settings.stallThresholdMinutes,
      now()
    )
    const sortedItems = [...detected.items].sort(
      (a, b) => itemSortRank(a) - itemSortRank(b) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
    )
    const sortedAgents = [...detected.agents].sort(
      (a, b) => stateSortRank(a.state) - stateSortRank(b.state) || b.stateStartedAt - a.stateStartedAt
    )

    const next: HudSnapshot = {
      updatedAt: now(),
      summary: buildSummary(sortedItems, sortedAgents, enrichedSlots, linked.questions, {
        includeWorkerQuestions: settings.includeWorkerQuestions
      }),
      items: sortedItems,
      questions: [...linked.questions].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)),
      agents: sortedAgents,
      slots: enrichedSlots,
      automations,
      warnings,
      settings: {
        botFilter: settings.botFilter,
        stallThresholdMinutes: settings.stallThresholdMinutes,
        maxSlots: settings.maxSlots,
        issueUrlTemplate: settings.issueUrlTemplate,
        includeWorkerQuestions: settings.includeWorkerQuestions
      }
    }

    publish(next)
    await updateStatusBar(next)
    await maybeNotify(next)
    return next
  }

  function refresh(): Promise<HudSnapshot> {
    if (disposed) return Promise.resolve(snapshot)
    if (!inFlight) {
      inFlight = refreshInternal().finally(() => {
        inFlight = null
      })
    }
    return inFlight
  }

  function schedulePolling(): void {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (!enablePolling || disposed) return
    const ms = settings.pollIntervalSeconds * 1000
    pollTimer = setInterval(() => {
      void refresh()
    }, ms)
    pollTimer.unref?.()
  }

  // Register panel handlers.
  disposables.push(orca.panels.handle('hud.snapshot', async () => snapshot))
  disposables.push(orca.panels.handle('hud.refresh', async () => refresh()))
  disposables.push(
    orca.panels.handle('hud.answer', async ({ questionId, body, runId }) => {
      const answer = body.trim()
      if (!answer) return { ok: false, reason: 'Write an answer before sending.' }
      const question = snapshot.questions.find((entry) => entry.id === questionId)
      if (!question) return { ok: false, reason: 'This question is no longer pending. Refresh and try again.' }
      const args = ['orchestration', 'reply', '--id', questionId, '--body', answer]
      const targetRun = question.runId ?? runId
      if (targetRun) args.push('--run', targetRun)
      args.push('--from', 'plugin:orchestrator-hud', '--json')
      const res = await runner(cliPath, args, { timeoutMs: 15_000 })
      if (!res.ok) return { ok: false, reason: res.error ?? 'Could not deliver the answer.' }
      const parsed = parseJsonSafe(res.stdout)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && (parsed as { ok?: boolean }).ok === false) {
        const error = (parsed as { error?: { message?: string } }).error
        return { ok: false, reason: error?.message ?? 'Orca rejected the answer.' }
      }
      await refresh()
      return { ok: true }
    })
  )
  disposables.push(
    orca.panels.handle('hud.openChat', async ({ bot, chatId }) => {
      if (!bot.trim() || !chatId.trim()) return { ok: false, reason: 'No owning chat is available for this item.' }
      const res = await runner(cliPath, ['bot', 'chats', 'open', chatId, '--bot', bot, '--focus', '--json'], {
        timeoutMs: 10_000
      })
      if (!res.ok) return { ok: false, reason: res.error ?? 'Could not open the owning chat.' }
      return { ok: true }
    })
  )
  disposables.push(
    orca.panels.handle('hud.focus', async ({ workspaceId, terminalId }) => {
      if (terminalId && orca.host.has('terminal.focus')) {
        try {
          const res = await orca.host.call('terminal.focus', { terminalId })
          if (res.focused) return { ok: true }
        } catch {
          // Fall back to workspace.open below.
        }
      }
      if (workspaceId && orca.host.has('workspace.open')) {
        try {
          await orca.host.call('workspace.open', { workspaceId })
          return { ok: true }
        } catch (err) {
          return { ok: false, reason: err instanceof Error ? err.message : String(err) }
        }
      }
      return { ok: false, reason: 'No matching workspace or terminal available.' }
    })
  )

  // Register commands.
  disposables.push(
    orca.commands.register('orchestrator-hud.open', async () => {
      void refresh()
      if (orca.host.has('commands.run')) {
        try {
          await orca.host.call('commands.run', { action: 'sidebar.right.toggle' })
        } catch {
          // Non-fatal if desktop window is unavailable.
        }
      }
      return 'Orchestrator HUD refreshed.'
    })
  )
  disposables.push(
    orca.commands.register('orchestrator-hud.refresh', async () => {
      const next = await refresh()
      return formatStatusBar(next.summary).text
    })
  )

  // Live event listeners.
  disposables.push(
    orca.events.on('agent.status.changed', (payload) => {
      const wsId = payload.workspaceListId ?? payload.workspaceId
      const targetId = payload.sessionId ?? payload.terminalId ?? payload.paneKey
      recomputeFromCurrent((items, agents) => {
        const idx = agents.findIndex(
          (a) =>
            (payload.terminalId && a.terminalId === payload.terminalId) ||
            (payload.sessionId && a.sessionId === payload.sessionId) ||
            a.id === targetId ||
            (wsId && a.id === `ws:${wsId}`)
        )
        const nextAgents = [...agents]
        if (idx >= 0) {
          const prev = nextAgents[idx]
          const nextTitle = payload.title ?? prev.title
          const issueKey = prev.issueKey ?? extractIssueKey(nextTitle, prev.branch, prev.workspaceName)
          nextAgents[idx] = {
            ...prev,
            workspaceId: prev.workspaceId ?? wsId,
            terminalId: payload.terminalId ?? prev.terminalId,
            sessionId: payload.sessionId ?? prev.sessionId,
            title: nextTitle,
            state: payload.state,
            stateStartedAt: payload.mainAgent?.stateStartedAt ?? payload.receivedAt,
            issueKey,
            issueUrl: resolveIssueUrl(prev.issueUrl, issueKey, settings.issueUrlTemplate)
          }
        } else {
          const title = payload.title ?? 'Agent'
          const issueKey = extractIssueKey(title)
          nextAgents.push({
            id: targetId,
            workspaceId: wsId,
            workspaceName: null,
            branch: null,
            terminalId: payload.terminalId ?? null,
            sessionId: payload.sessionId ?? null,
            agent: null,
            title,
            state: payload.state,
            stateStartedAt: payload.mainAgent?.stateStartedAt ?? payload.receivedAt,
            stageComment: null,
            lastMessage: null,
            prUrl: null,
            issueKey,
            issueUrl: resolveIssueUrl(null, issueKey, settings.issueUrlTemplate),
            totalTokens: null,
            stalled: false,
            stallMinutes: 0
          })
        }
        return { items, agents: nextAgents }
      })
    })
  )
  disposables.push(orca.events.on('workspace.created', () => void refresh()))
  disposables.push(orca.events.on('workspace.removed', () => void refresh()))
  disposables.push(orca.events.on('workspace.changed', () => void refresh()))

  disposables.push(
    orca.settings.onDidChange(() => {
      void refresh().then(() => schedulePolling())
    })
  )

  void refresh().then(() => schedulePolling())

  return {
    refresh,
    getSnapshot: () => snapshot,
    dispose: () => {
      disposed = true
      if (pollTimer) {
        clearInterval(pollTimer)
        pollTimer = null
      }
      for (const d of disposables) d.dispose()
    }
  }
}

let activeController: WorkerController | null = null

export default function activate(orca: OrcaWorkerApi): void {
  activeController?.dispose()
  activeController = createWorkerController(orca)
}

export function deactivate(): void {
  activeController?.dispose()
  activeController = null
}
