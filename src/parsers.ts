import type {
  AgentState,
  HudAutomation,
  HudItem,
  HudItemQuestion,
  HudQuestion,
  HudSlot,
  HudSlotPool,
  HudWorkspaceAgent,
  ItemStatus
} from './protocol'

export type WorktreeHint = {
  workspaceId: string | null
  name: string | null
  path: string | null
  branch: string | null
  comment: string | null
  prUrl: string | null
  issueUrl: string | null
  lastAsked: string | null
  lastSaid: string | null
  dispatchIds: string[]
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim().length > 0) {
    const num = Number(value)
    if (Number.isFinite(num)) return num
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

export function parseTimestamp(value: unknown): number | null {
  const num = asNumber(value)
  if (num === null) return null
  // Treat small Unix epoch values as seconds and normalize to milliseconds.
  return num > 0 && num < 10_000_000_000 ? num * 1000 : num
}

export function unwrapOrcaEnvelope(raw: unknown): unknown {
  const rec = asRecord(raw)
  if (!rec) return raw
  if ('result' in rec && ('ok' in rec || 'id' in rec || '_meta' in rec)) {
    return rec.result
  }
  return raw
}

function pickArray(raw: unknown, keys: readonly string[]): unknown[] {
  const unwrapped = unwrapOrcaEnvelope(raw)
  if (Array.isArray(unwrapped)) return unwrapped
  const rec = asRecord(unwrapped)
  if (!rec) return []
  for (const key of keys) {
    if (Array.isArray(rec[key])) return rec[key] as unknown[]
  }
  return []
}

export function normalizeItemStatus(raw: unknown): ItemStatus {
  const text = (asString(raw) ?? '').toLowerCase().replace(/[\s_]+/g, '-')
  if (text === 'needs-you' || text === 'needsyou' || text === 'blocked' || text === 'attention') {
    return 'needs-you'
  }
  if (text === 'in-progress' || text === 'inprogress' || text === 'active' || text === 'working') {
    return 'in-progress'
  }
  if (text === 'waiting' || text === 'queued' || text === 'paused') return 'waiting'
  if (text === 'done' || text === 'closed' || text === 'completed') return 'done'
  if (text === 'canceled' || text === 'cancelled' || text === 'dropped') return 'canceled'
  return 'planned'
}

export function normalizeAgentState(raw: unknown): AgentState {
  const text = (asString(raw) ?? '').toLowerCase().replace(/[\s_]+/g, '-')
  if (text === 'working' || text === 'running' || text === 'active' || text === 'busy') {
    return 'working'
  }
  if (text === 'permission' || text === 'needs-input' || text === 'needs-you' || text === 'input-required' || text === 'awaiting-input') {
    return 'needs-input'
  }
  if (text === 'blocked') return 'blocked'
  if (text === 'scheduled' || text === 'scheduled-for-later' || text === 'awaiting-schedule' || text === 'snoozed') {
    return 'scheduled'
  }
  if (text === 'waiting' || text === 'paused') return 'waiting'
  if (text === 'done' || text === 'completed' || text === 'finished') return 'done'
  return 'idle'
}

export function parseBotList(raw: unknown): string[] {
  const rows = pickArray(raw, ['bots', 'items', 'data'])
  const names = new Set<string>()
  for (const row of rows) {
    if (typeof row === 'string') {
      const name = row.trim()
      if (name) names.add(name)
      continue
    }
    const rec = asRecord(row)
    const name = asString(rec?.name) ?? asString(rec?.id)
    if (name) names.add(name)
  }
  return [...names]
}

function collectLinkStrings(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    out.push(value)
    return
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectLinkStrings(entry, out)
    return
  }
  const rec = asRecord(value)
  if (!rec) return
  for (const key of ['ref', 'url', 'href', 'link', 'value', 'id', 'target']) {
    if (typeof rec[key] === 'string') out.push(rec[key] as string)
  }
}

function collectLinkIds(value: unknown, dispatchIds: Set<string>, automationIds: Set<string>): void {
  if (Array.isArray(value)) {
    for (const entry of value) collectLinkIds(entry, dispatchIds, automationIds)
    return
  }
  const rec = asRecord(value)
  if (!rec) return
  const kind = (asString(rec.kind) ?? '').toLowerCase()
  const ref = asString(rec.ref) ?? asString(rec.id)
  if (!ref) return
  if (kind === 'dispatch') {
    dispatchIds.add(ref.replace(/^dispatch:/, ''))
    const latest = asString(rec.latest)
    if (latest) dispatchIds.add(latest.replace(/^dispatch:/, ''))
  }
  if (kind === 'automation') automationIds.add(ref.replace(/^automation:/, ''))
}

function extractPrUrl(text: string): string | null {
  const urlMatch = text.match(/https?:\/\/(?:github\.com|gitlab\.com)\/[^\s)>\]"'`]+(?:\/pull\/\d+|\/-\/merge_requests\/\d+)/i)
  if (urlMatch) return urlMatch[0]
  const shortMatch = text.match(/^pr:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)$/i)
  if (shortMatch) return `https://github.com/${shortMatch[1]}/pull/${shortMatch[2]}`
  return null
}

const ISSUE_URL_PATTERNS = [
  /https:\/\/linear\.app\/[^/\s]+\/issue\/[A-Za-z][A-Za-z0-9]{1,9}-\d+(?:\/[^\s)>\]"'`]*)?/i,
  /https:\/\/[^\s/]+\.atlassian\.net\/browse\/[A-Za-z][A-Za-z0-9]{1,9}-\d+/i,
  /https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/\d+/i,
  /https:\/\/gitlab\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/-\/issues\/\d+/i
]

export function extractIssueUrl(text: string): string | null {
  for (const pattern of ISSUE_URL_PATTERNS) {
    const match = text.match(pattern)
    if (match) return match[0]
  }
  return null
}

export function extractIssueKey(...texts: Array<string | null | undefined>): string | null {
  for (const raw of texts) {
    if (!raw) continue
    const match = raw.match(/\b([A-Z][A-Z0-9]{1,9}-\d+)\b/i)
    if (match) return match[1].toUpperCase()
  }
  for (const raw of texts) {
    if (!raw) continue
    const ghMatch = raw.match(/\/(?:-\/)?issues\/(\d+)\b/i)
    if (ghMatch) return `#${ghMatch[1]}`
  }
  return null
}

export function resolveIssueUrl(
  explicitUrl: string | null,
  issueKey: string | null,
  template: string
): string | null {
  if (explicitUrl && /^https?:\/\//i.test(explicitUrl)) return explicitUrl
  const trimmed = template.trim()
  if (
    issueKey &&
    !issueKey.startsWith('#') &&
    /^https?:\/\//i.test(trimmed) &&
    trimmed.includes('{key}')
  ) {
    return trimmed.replace(/\{key\}/g, encodeURIComponent(issueKey))
  }
  return null
}

function latestCommentText(rec: Record<string, unknown>): { text: string | null; at: number | null } {
  const direct = asString(rec.latestComment) ?? asString(rec.lastComment)
  if (direct) return { text: direct, at: null }
  const directObj = asRecord(rec.latestComment) ?? asRecord(rec.lastComment)
  if (directObj) {
    return {
      text: asString(directObj.text) ?? asString(directObj.body),
      at: parseTimestamp(directObj.createdAt ?? directObj.updatedAt ?? directObj.at)
    }
  }
  const list = Array.isArray(rec.comments) ? rec.comments : Array.isArray(rec.activity) ? rec.activity : []
  for (let i = list.length - 1; i >= 0; i--) {
    const entry = asRecord(list[i])
    const text = asString(entry?.text) ?? asString(entry?.body) ?? asString(entry?.message)
    if (text) {
      return {
        text,
        at: parseTimestamp(entry?.createdAt ?? entry?.updatedAt ?? entry?.at ?? entry?.timestamp)
      }
    }
  }
  return { text: null, at: null }
}

function parseSinglePrompt(row: unknown): HudItemQuestion['prompts'][number] | null {
  const prompt = asRecord(row)
  if (!prompt) return null
  const text = asString(prompt.prompt) ?? asString(prompt.question) ?? asString(prompt.label) ?? asString(prompt.title)
  if (!text) return null
  const rawOptions = Array.isArray(prompt.options) ? prompt.options : Array.isArray(prompt.choices) ? prompt.choices : []
  const options = rawOptions.flatMap((option, index) => {
    const optionRec = asRecord(option)
    const rawLabel = asString(option) ?? asString(optionRec?.label) ?? asString(optionRec?.text) ?? asString(optionRec?.title)
    if (!rawLabel) return []
    let label = rawLabel
    let detail = asString(optionRec?.detail) ?? asString(optionRec?.description) ?? asString(optionRec?.hint)
    if (!detail && rawLabel.includes(' | ')) {
      const sepIdx = rawLabel.indexOf(' | ')
      const head = rawLabel.slice(0, sepIdx).trim()
      const tail = rawLabel.slice(sepIdx + 3).trim()
      if (head && tail) {
        label = head
        detail = tail
      }
    }
    const recommended =
      optionRec?.recommended === true ||
      (typeof prompt.recommended === 'number' && prompt.recommended === index) ||
      (typeof prompt.recommended === 'string' && (prompt.recommended === label || prompt.recommended === rawLabel))
    return [{ label, detail, recommended }]
  })
  return { prompt: text, options }
}

function parseQuestionCandidate(candidate: unknown): HudItemQuestion | null {
  const direct = asRecord(candidate)
  const rec = asRecord(direct?.ask) ?? direct
  if (!rec) return null
  const context = asString(rec.context) ?? asString(rec.gist) ?? asString(rec.text)
  const promptRows = Array.isArray(rec.questions)
    ? rec.questions
    : Array.isArray(rec.decisions)
      ? rec.decisions
      : Array.isArray(rec.prompts)
        ? rec.prompts
        : []
  const prompts = promptRows.flatMap((entry) => {
    const parsed = parseSinglePrompt(entry)
    return parsed ? [parsed] : []
  })

  // Flat single-question fallback: { prompt/question/text, options/choices, recommended }
  const flatOptions = Array.isArray(rec.options) ? rec.options : Array.isArray(rec.choices) ? rec.choices : []
  if (prompts.length === 0 && flatOptions.length > 0) {
    const promptText = asString(rec.prompt) ?? asString(rec.question) ?? asString(rec.label) ?? asString(rec.title) ?? asString(rec.text) ?? 'Choose an option'
    const parsed = parseSinglePrompt({ ...rec, prompt: promptText, options: flatOptions })
    if (parsed) prompts.push(parsed)
  }

  if (!context && prompts.length === 0) return null
  return { context, prompts }
}

export function parseBotItemQuestion(raw: unknown): HudItemQuestion | null {
  const root = asRecord(unwrapOrcaEnvelope(raw))
  if (!root) return null
  const item = asRecord(root.item)
  const candidates: unknown[] = [
    item?.ask,
    item?.pendingAsk,
    item?.question,
    root.ask,
    root.pendingAsk,
    root.question,
    root
  ]

  const events = Array.isArray(root.events) ? root.events : []
  for (let index = events.length - 1; index >= 0; index--) {
    const event = asRecord(events[index])
    const data = asRecord(event?.data)
    candidates.push(data?.ask, data?.pendingAsk, data?.question, event?.ask, event?.question)
    const fallbackText = asString(data?.text) ?? asString(event?.text)
    if (fallbackText) candidates.push({ text: fallbackText })
  }

  for (const key of ['comments', 'activity'] as const) {
    const entries = Array.isArray(root[key]) ? (root[key] as unknown[]) : []
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = asRecord(entries[index])
      const data = asRecord(entry?.data)
      candidates.push(entry?.ask, entry?.question, data?.ask, data?.question)
    }
  }

  for (const asksSource of [item?.asks, root.asks]) {
    if (Array.isArray(asksSource)) {
      for (let index = asksSource.length - 1; index >= 0; index--) {
        candidates.push(asksSource[index])
      }
    }
  }

  let bestContext: string | null = null
  let firstWithPrompts: HudItemQuestion | null = null

  for (const candidate of candidates) {
    const parsed = parseQuestionCandidate(candidate)
    if (!parsed) continue
    bestContext ??= parsed.context
    if (parsed.prompts.length > 0) {
      if (parsed.prompts.some((prompt) => prompt.options.length > 0)) {
        return { context: parsed.context ?? bestContext, prompts: parsed.prompts }
      }
      firstWithPrompts ??= parsed
    }
  }

  if (firstWithPrompts) {
    return { context: firstWithPrompts.context ?? bestContext, prompts: firstWithPrompts.prompts }
  }
  return bestContext ? { context: bestContext, prompts: [] } : null
}

export function parseBotItems(raw: unknown, defaultBot = 'bot'): HudItem[] {
  const rows = pickArray(raw, ['items', 'rows', 'data'])
  const items: HudItem[] = []
  for (const row of rows) {
    const rec = asRecord(row)
    if (!rec) continue
    const rawId = rec.number ?? rec.id ?? rec.key
    const id = rawId === undefined || rawId === null ? '' : String(rawId).trim()
    const title = asString(rec.title) ?? asString(rec.summary) ?? (id ? `Item ${id}` : '')
    if (!id && !title) continue

    const bot =
      asString(rec.bot) ??
      asString(rec.botName) ??
      asString(asRecord(rec.assignee)?.name) ??
      defaultBot

    const linkStrings: string[] = []
    collectLinkStrings(rec.links, linkStrings)
    collectLinkStrings(rec.refs, linkStrings)
    collectLinkStrings(rec.prs, linkStrings)
    collectLinkStrings(rec.workers, linkStrings)
    collectLinkStrings(rec.automations, linkStrings)
    collectLinkStrings(rec.issue, linkStrings)
    collectLinkStrings(rec.linearIssue, linkStrings)
    if (typeof rec.pr === 'string') linkStrings.push(rec.pr)
    if (typeof rec.prUrl === 'string') linkStrings.push(rec.prUrl)
    if (typeof rec.issueUrl === 'string') linkStrings.push(rec.issueUrl)
    if (typeof rec.note === 'string') linkStrings.push(rec.note)

    const comment = latestCommentText(rec)
    if (comment.text) linkStrings.push(comment.text)

    const prUrls = new Set<string>()
    const dispatchIds = new Set<string>()
    const automationIds = new Set<string>()
    collectLinkIds(rec.links, dispatchIds, automationIds)
    collectLinkIds(rec.refs, dispatchIds, automationIds)
    collectLinkIds(rec.workers, dispatchIds, automationIds)
    collectLinkIds(rec.automations, dispatchIds, automationIds)
    let explicitIssueUrl: string | null = asString(rec.issueUrl)
    if (explicitIssueUrl && !/^https?:\/\//i.test(explicitIssueUrl)) explicitIssueUrl = null
    for (const s of linkStrings) {
      const pr = extractPrUrl(s)
      if (pr) prUrls.add(pr)
      explicitIssueUrl ??= extractIssueUrl(s)
      for (const match of s.matchAll(/dispatch:([A-Za-z0-9._-]+)/gi)) {
        dispatchIds.add(match[1])
      }
      for (const match of s.matchAll(/automation:([A-Za-z0-9._-]+)/gi)) {
        automationIds.add(match[1])
      }
    }

    const issueKey = extractIssueKey(title, explicitIssueUrl, ...linkStrings)

    const updatedAt =
      parseTimestamp(rec.updatedAt ?? rec.lastActivityAt ?? rec.changedAt ?? rec.modifiedAt) ??
      comment.at ??
      parseTimestamp(rec.createdAt)
    const wait = asRecord(rec.wait)
    const question = asRecord(rec.question)
    const note =
      asString(rec.note) ??
      asString(wait?.text) ??
      asString(rec.waitingOn) ??
      asString(rec.question) ??
      asString(question?.text) ??
      asString(question?.gist)

    items.push({
      id: id || title,
      bot,
      title,
      status: normalizeItemStatus(rec.status ?? rec.state),
      note,
      latestComment: comment.text,
      doneMeans: asString(rec.doneMeans) ?? asString(rec.done_means),
      prUrls: [...prUrls],
      issueKey,
      issueUrl: explicitIssueUrl,
      dispatchIds: [...dispatchIds],
      automationIds: [...automationIds],
      itemQuestion: parseBotItemQuestion(rec.question),
      questionIds: [],
      scheduledFor: parseTimestamp(rec.snoozedUntil),
      chatId: asString(asRecord(rec.chat)?.id),
      workspaceId: asString(rec.workspaceId) ?? asString(rec.worktreeId),
      terminalId: asString(rec.terminalId),
      updatedAt,
      stalled: false,
      stallMinutes: 0,
      stallReason: null
    })
  }
  return items
}

export function parseWorktreePs(raw: unknown): WorktreeHint[] {
  const rows = pickArray(raw, ['worktrees', 'workspaces', 'rows', 'items'])
  const hints: WorktreeHint[] = []
  for (const row of rows) {
    const rec = asRecord(row)
    if (!rec) continue
    const agents = Array.isArray(rec.agents) ? rec.agents : []
    let lastAsked: string | null = null
    let lastSaid: string | null = null
    const dispatchIds = new Set<string>()
    for (const a of agents) {
      const ar = asRecord(a)
      if (!ar) continue
      lastAsked ??= asString(ar.lastAsked) ?? asString(ar.lastPrompt) ?? asString(ar.prompt)
      lastSaid ??= asString(ar.lastSaid) ?? asString(ar.lastAssistantMessage)
      const disp = asString(ar.dispatchId)
      if (disp) dispatchIds.add(disp.replace(/^dispatch:/i, ''))
    }
    const prRec = asRecord(rec.pr) ?? asRecord(rec.linkedPR)
    const prUrl =
      asString(rec.prUrl) ??
      asString(rec.linkedPR) ??
      asString(prRec?.url) ??
      (typeof rec.pr === 'string' ? extractPrUrl(rec.pr) : null) ??
      null
    const issueRec = asRecord(rec.issue) ?? asRecord(rec.linearIssue) ?? asRecord(rec.linkedLinearIssue)
    const issueUrl = asString(rec.issueUrl) ?? asString(rec.linkedLinearIssue) ?? asString(issueRec?.url) ?? null

    hints.push({
      workspaceId: asString(rec.id) ?? asString(rec.workspaceId) ?? asString(rec.worktreeId),
      name: asString(rec.displayName) ?? asString(rec.name) ?? asString(rec.workspace),
      path: asString(rec.path),
      branch: asString(rec.branch),
      comment: asString(rec.comment) ?? asString(rec.statusComment),
      prUrl,
      issueUrl,
      lastAsked,
      lastSaid,
      dispatchIds: [...dispatchIds]
    })
  }
  return hints
}

export function parseAgentList(raw: unknown): HudWorkspaceAgent[] {
  const rows = pickArray(raw, ['agents', 'sessions', 'rows', 'items'])
  const result: HudWorkspaceAgent[] = []
  for (const row of rows) {
    const rec = asRecord(row)
    if (!rec) continue
    const sessionId = asString(rec.orcaSessionId) ?? asString(rec.sessionId)
    const terminalId = asString(rec.terminalId) ?? asString(rec.handle)
    const workspaceId = asString(rec.worktreeId) ?? asString(rec.workspaceId)
    const id = sessionId ?? terminalId ?? asString(rec.paneKey) ?? asString(rec.id)
    if (!id) continue
    const updatedAt = parseTimestamp(rec.updatedAt ?? rec.stateStartedAt ?? rec.lastActivityAt) ?? Date.now()
    const workspaceName = asString(rec.workspace) ?? asString(rec.workspaceName)
    const branch = asString(rec.branch)
    const title = asString(rec.title) ?? asString(asRecord(rec.task)?.title)
    result.push({
      id,
      workspaceId,
      workspaceName,
      branch,
      terminalId,
      sessionId,
      agent: asString(rec.agent) ?? asString(rec.provider),
      title,
      state: normalizeAgentState(rec.state ?? rec.mainAgentState),
      stateStartedAt: updatedAt,
      stageComment: null,
      lastMessage: asString(rec.lastAssistantMessage) ?? asString(rec.lastSaid),
      prUrl: null,
      issueKey: extractIssueKey(title, branch, workspaceName),
      issueUrl: null,
      totalTokens: asNumber(rec.totalTokens),
      stalled: false,
      stallMinutes: 0
    })
  }
  return result
}

function parseOptions(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => {
      if (typeof entry === 'string') return asString(entry)
      const rec = asRecord(entry)
      return asString(rec?.label) ?? asString(rec?.value) ?? asString(rec?.text)
    })
    .filter((entry): entry is string => Boolean(entry))
}

export function parseAutomations(raw: unknown): HudAutomation[] {
  const rows = pickArray(raw, ['automations', 'items', 'data'])
  const result: HudAutomation[] = []
  for (const row of rows) {
    const rec = asRecord(row)
    const id = asString(rec?.id)
    const name = asString(rec?.name)
    if (!rec || !id || !name) continue

    const on = Array.isArray(rec.on) ? rec.on : []
    const events = on
      .map((entry) => {
        const trigger = asRecord(entry)
        return asString(trigger?.event) ?? asString(trigger?.source)
      })
      .filter((entry): entry is string => Boolean(entry))
    const uniqueEvents = [...new Set(events)]
    const kind = uniqueEvents.length > 0 ? 'watcher' : 'schedule'
    const trigger = uniqueEvents.length > 0
      ? `${uniqueEvents.slice(0, 3).map((event) => event.replaceAll('_', ' ')).join(' · ')}${uniqueEvents.length > 3 ? ` +${uniqueEvents.length - 3}` : ''}`
      : null
    const bot = asRecord(rec.bot)
    const agentSetup = asRecord(bot?.agentSetup)
    result.push({
      id,
      name,
      agent: asString(rec.agentId) ?? asString(rec.agent) ?? asString(agentSetup?.agent) ?? 'agent',
      kind,
      trigger,
      schedule: asString(rec.rrule) ?? asString(rec.schedule) ?? (rec.once ? 'Once' : null),
      timezone: asString(rec.timezone) ?? 'local',
      enabled: typeof rec.enabled === 'boolean' ? rec.enabled : true,
      nextRunAt: parseTimestamp(rec.nextRunAt ?? rec.nextRun),
      lastRunAt: parseTimestamp(rec.lastRunAt),
      deadlineAt: parseTimestamp(asRecord(rec.once)?.by)
    })
  }
  return result
}

export function parsePendingQuestions(raw: unknown): HudQuestion[] {
  const rows = pickArray(raw, ['messages', 'items', 'data'])
  const result: HudQuestion[] = []
  for (const row of rows) {
    const rec = asRecord(row)
    if (!rec) continue
    const type = asString(rec.type)
    const questionStatus = asString(rec.question_status) ?? asString(rec.questionStatus)
    if (questionStatus ? questionStatus !== 'pending' : type !== 'question') continue

    const id = asString(rec.id)
    let payload = asRecord(rec.payload)
    if (!payload && typeof rec.payload === 'string') {
      try {
        payload = asRecord(JSON.parse(rec.payload))
      } catch {
        payload = null
      }
    }
    const body = asString(rec.body) ?? asString(rec.question) ?? asString(payload?.question)
    if (!id || !body) continue

    const fromHandle = asString(rec.from_handle) ?? asString(rec.from)
    const toHandle = asString(rec.to_handle) ?? asString(rec.to)
    const dispatchId =
      asString(payload?.dispatchId) ??
      asString(rec.dispatchId) ??
      fromHandle?.match(/^(?:dispatch:)?(ctx_[A-Za-z0-9._-]+)$/)?.[1] ??
      null
    const runId =
      asString(rec.run_id) ??
      asString(rec.runId) ??
      toHandle?.match(/^run:(run_[A-Za-z0-9._-]+)$/)?.[1] ??
      null
    result.push({
      id,
      sender: fromHandle?.replace(/^dispatch:/, '') ?? 'agent',
      subject: asString(rec.subject) ?? 'Agent question',
      body,
      options: parseOptions(payload?.options ?? rec.options),
      runId,
      taskId: asString(payload?.taskId) ?? asString(rec.taskId),
      dispatchId,
      itemId: null,
      createdAt: parseTimestamp(rec.created_at ?? rec.createdAt ?? rec.delivered_at ?? rec.deliveredAt)
    })
  }
  return result
}

function classifySlotStatus(status: string, holder: string | null): {
  running: boolean
  held: boolean
  reserved: boolean
} {
  const s = status.toLowerCase()
  const h = (holder ?? '').toLowerCase()
  const reserved = h === 'base' || s.includes('base') || s.includes('reserved')
  const running = /\b(running|up|active|healthy|started)\b/.test(s)
  const held =
    reserved ||
    /\b(held|claimed|busy|locked|in-use)\b/.test(s) ||
    (h.length > 0 && h !== '-' && h !== 'none' && h !== 'free' && h !== 'available')
  return { running, held, reserved }
}

function parseSlotRowsFromJson(raw: unknown): HudSlot[] | null {
  let list: unknown[] | null = null
  if (Array.isArray(raw)) {
    list = raw
  } else {
    const rec = asRecord(raw)
    if (rec && Array.isArray(rec.slots)) list = rec.slots
  }
  if (!list) return null
  const rows: HudSlot[] = []
  for (const entry of list) {
    const rec = asRecord(entry)
    if (!rec) continue
    const slot = asString(rec.slot) ?? asString(rec.name) ?? asString(rec.project) ?? asString(rec.id)
    if (!slot) continue
    const status = asString(rec.status) ?? asString(rec.state) ?? 'unknown'
    const holder = asString(rec.holder) ?? asString(rec.owner) ?? asString(rec.lease)
    const task = asString(rec.issue) ?? asString(rec.task) ?? asString(rec.branch)
    const flags = classifySlotStatus(status, holder)
    if (rec.base === true) flags.reserved = true
    const issueUrl = task ? extractIssueUrl(task) : null
    const issueKey = extractIssueKey(task, holder, issueUrl)
    rows.push({ slot, status, holder, task, issueKey, issueUrl, ...flags })
  }
  return rows
}

function stripAnsi(input: string): string {
  return input.replace(/\x1b\[[0-9;]*m/g, '')
}

export function parseSlotOutput(stdout: string, maxSlots: number, configured = true): HudSlotPool {
  if (!configured) {
    return { configured: false, running: 0, held: 0, free: 0, maxSlots, rows: [], error: null }
  }
  const clean = stripAnsi(stdout).trim()
  if (!clean) {
    return { configured: true, running: 0, held: 0, free: Math.max(0, maxSlots), maxSlots, rows: [], error: null }
  }

  let rows: HudSlot[] | null = null
  if (clean.startsWith('{') || clean.startsWith('[')) {
    try {
      rows = parseSlotRowsFromJson(JSON.parse(clean))
    } catch {
      rows = null
    }
  }

  if (!rows) {
    rows = []
    const lines = clean.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    const firstColumns = (lines[0] ?? '').split(/\t+|\s{2,}/).map((part) => part.trim().toLowerCase())
    if (firstColumns[0] === 'stack' && firstColumns.includes('ram')) {
      return {
        configured: true,
        running: 0,
        held: 0,
        free: 0,
        maxSlots,
        rows: [],
        error: 'This stack table has RAM and idle columns; use its JSON output instead.'
      }
    }
    let headerSeen = false
    for (const line of lines) {
      if (/^[-=+─│┌┐└┘├┤┬┴┼\s]+$/.test(line)) continue
      const cols = line.split(/\t+|\s{2,}/).map((part) => part.trim()).filter(Boolean)
      if (cols.length < 2) continue
      const firstLower = cols[0].toLowerCase()
      if (!headerSeen && (firstLower === 'slot' || firstLower === 'stack' || firstLower === 'name' || firstLower === '#')) {
        headerSeen = true
        continue
      }
      if (/^(total|summary|running:|note:)/i.test(line)) continue
      const slot = cols[0]
      const status = cols[1]
      const holder = cols[2] && cols[2] !== '-' ? cols[2] : null
      const task = cols.slice(3).filter((c) => c !== '-').join(' · ') || null
      const flags = classifySlotStatus(status, holder)
      const issueUrl = task ? extractIssueUrl(task) : null
      const issueKey = extractIssueKey(task, holder, issueUrl)
      rows.push({ slot, status, holder, task, issueKey, issueUrl, ...flags })
    }
  }

  const running = rows.filter((r) => r.running).length
  const held = rows.filter((r) => r.held && !r.reserved).length
  const totalSlots = maxSlots > 0 ? maxSlots : rows.length
  const busyOrReserved = rows.filter((r) => r.running || r.held || r.reserved).length
  const free = Math.max(0, totalSlots - busyOrReserved)

  return {
    configured: true,
    running,
    held,
    free,
    maxSlots,
    rows,
    error: null
  }
}
