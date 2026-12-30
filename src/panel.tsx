import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Code,
  Collapsible,
  derived,
  EmptyState,
  Grid,
  Heading,
  IconButton,
  Image,
  Input,
  Markdown,
  on,
  plugin,
  Progress,
  read,
  RelativeTime,
  Row,
  Separator,
  set,
  shell,
  Skeleton,
  Stack,
  Tab,
  Table,
  Tabs,
  Text,
  Textarea,
  type PanelContext,
  type TableColumn,
  type TableRow,
  type Tone
} from 'orca'
import type { HudAutomation, HudItem, HudQuestion, HudSnapshot, HudWorkspaceAgent } from './protocol'
import { formatVerdict } from './stall'

const snapshotAtom = atom<HudSnapshot | null>(null)
const loadingAtom = atom<boolean>(false)
const errorAtom = atom<string | null>(null)
const activeTabAtom = atom('activeTab', 'items', { persist: 'plugin' })
const searchAtom = atom('searchQuery', '', { persist: 'plugin' })
const statusFilterAtom = atom('statusFilter', 'all', { persist: 'plugin' })
const agentFilterAtom = atom('agentFilter', 'all', { persist: 'plugin' })
const selectedSlotAtom = atom<string | null>(null)
const answerDraftsAtom = atom<Record<string, string>>({})
const answeringAtom = atom<string | null>(null)

const filteredItemsAtom = derived(() => {
  const snap = read(snapshotAtom)
  if (!snap) return []
  const query = read(searchAtom).trim().toLowerCase()
  const status = read(statusFilterAtom)
  const questionsById = new Map((snap.questions ?? []).map((question) => [question.id, question]))
  return snap.items.filter((item) => {
    const needsInput = item.status === 'needs-you' || (item.questionIds ?? []).length > 0
    if (status === 'attention' && !item.stalled && !needsInput) return false
    if (status === 'stalled' && !item.stalled) return false
    if (status === 'needs-you' && !needsInput) return false
    if (status === 'scheduled' && item.scheduledFor == null) return false
    if (!['all', 'attention', 'stalled', 'needs-you', 'scheduled'].includes(status) && item.status !== status) {
      return false
    }
    if (!query) return true
    const questionText = (item.questionIds ?? []).map((id) => questionsById.get(id)?.body ?? '').join(' ')
    const hay = [item.title, item.bot, item.note ?? '', item.latestComment ?? '', item.id, questionText]
      .join(' ')
      .toLowerCase()
    return hay.includes(query)
  })
})

function needsInput(item: HudItem): boolean {
  return item.status === 'needs-you' || (item.questionIds ?? []).length > 0
}

function isScheduled(item: HudItem): boolean {
  return item.status === 'waiting' && item.scheduledFor != null
}

function itemTone(item: HudItem): Tone {
  if (item.stalled) return 'danger'
  if (needsInput(item)) return 'warning'
  if (isScheduled(item)) return 'accent'
  if (item.status === 'in-progress') return 'success'
  return 'neutral'
}

function itemLabel(item: HudItem): string {
  if (item.stalled) return `Stalled ${item.stallMinutes}m`
  if (needsInput(item)) return 'Needs input'
  if (isScheduled(item)) return 'Scheduled'
  if (item.status === 'in-progress') return 'In progress'
  if (item.status === 'waiting') return 'Waiting'
  if (item.status === 'done') return 'Done'
  if (item.status === 'canceled') return 'Canceled'
  return 'Queued'
}

function matchesBrandToken(value: string, token: string): boolean {
  if (value === token) return true
  for (const sep of ['-', '_', ' ', '/']) {
    if (value.startsWith(`${token}${sep}`) || value.endsWith(`${sep}${token}`)) return true
    if (value.includes(`${sep}${token}${sep}`)) return true
  }
  return false
}

function resolveAgentLogo(agent: string | null | undefined): { src: string; alt: string } | null {
  const normalized = (agent ?? '').trim().toLowerCase()
  if (!normalized) return null
  if (normalized.includes('claude') || normalized.includes('anthropic')) {
    return { src: 'assets/claude.png', alt: 'Claude' }
  }
  if (normalized.includes('antigravity') || matchesBrandToken(normalized, 'agy')) {
    return { src: 'assets/antigravity.png', alt: 'Antigravity' }
  }
  if (normalized.includes('opencode') || normalized.includes('open-code') || normalized.includes('open_code')) {
    return { src: 'assets/opencode.png', alt: 'OpenCode' }
  }
  if (normalized.includes('codex') || normalized.includes('openai') || matchesBrandToken(normalized, 'gpt')) {
    return { src: 'assets/codex.png', alt: 'Codex' }
  }
  if (normalized.includes('gemini')) {
    return { src: 'assets/gemini.png', alt: 'Gemini' }
  }
  if (normalized.includes('cursor')) {
    return { src: 'assets/cursor.png', alt: 'Cursor' }
  }
  if (normalized.includes('copilot')) {
    return { src: 'assets/copilot.png', alt: 'Copilot' }
  }
  if (normalized.includes('deepseek') || matchesBrandToken(normalized, 'dsh')) {
    return { src: 'assets/deepseek.png', alt: 'DeepSeek' }
  }
  if (normalized.includes('windsurf') || normalized.includes('codeium')) {
    return { src: 'assets/windsurf.png', alt: 'Windsurf' }
  }
  if (normalized.includes('aider')) {
    return { src: 'assets/aider.png', alt: 'Aider' }
  }
  if (matchesBrandToken(normalized, 'amp')) {
    return { src: 'assets/amp.png', alt: 'Amp' }
  }
  if (matchesBrandToken(normalized, 'pi')) {
    return { src: 'assets/pi.png', alt: 'Pi' }
  }
  return null
}

function AgentBrandBadge({ agent, enabled = true }: { agent: string; enabled?: boolean }) {
  const logo = resolveAgentLogo(agent)
  if (logo) {
    return <Image src={logo.src} alt={logo.alt} size="xs" fit="contain" />
  }
  return <Badge tone={enabled ? 'accent' : 'neutral'}>{agent}</Badge>
}

function agentTone(agent: HudWorkspaceAgent): Tone {
  if (agent.stalled) return 'danger'
  if (agent.state === 'blocked' || agent.state === 'needs-input' || agent.state === 'waiting') return 'warning'
  if (agent.state === 'scheduled') return 'accent'
  if (agent.state === 'working') return 'success'
  return 'neutral'
}

function agentLabel(agent: HudWorkspaceAgent): string {
  if (agent.stalled) return `Stalled ${agent.stallMinutes}m`
  if (agent.state === 'blocked' || agent.state === 'needs-input') return 'Needs input'
  if (agent.state === 'waiting') return 'Waiting'
  if (agent.state === 'scheduled') return 'Scheduled'
  if (agent.state === 'working') return 'Working'
  if (agent.state === 'done') return 'Done'
  return 'Idle'
}

function slotDisplayNames(labels: readonly string[]): Map<string, string> {
  const result = new Map<string, string>()
  for (const label of labels) {
    const suffix = label.match(/(\d+)$/)
    if (suffix) result.set(label, String(Number(suffix[1])))
  }
  for (const label of labels) {
    if (result.has(label)) continue
    const isBase = labels.some(
      (other) => other !== label && /(\d+)$/.test(other) && (other.startsWith(`${label}-`) || other.startsWith(`${label}_`))
    )
    result.set(label, isBase ? '1' : label)
  }
  return result
}

function formatTokens(tokens: number | null): string | null {
  if (tokens === null || tokens <= 0) return null
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M tok`
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k tok`
  return `${tokens} tok`
}

async function loadSnapshot(forceRefresh: boolean): Promise<void> {
  set(loadingAtom, true)
  set(errorAtom, null)
  try {
    const next = forceRefresh
      ? await plugin.request('hud.refresh')
      : await plugin.request('hud.snapshot')
    set(snapshotAtom, next)
  } catch (err) {
    set(errorAtom, err instanceof Error ? err.message : String(err))
  } finally {
    set(loadingAtom, false)
  }
}

async function focusTarget(workspaceId: string | null, terminalId: string | null): Promise<void> {
  if (!workspaceId && !terminalId) return
  try {
    const res = await plugin.request('hud.focus', {
      workspaceId: workspaceId ?? undefined,
      terminalId: terminalId ?? undefined
    })
    if (!res.ok && res.reason) set(errorAtom, res.reason)
  } catch (err) {
    set(errorAtom, err instanceof Error ? err.message : String(err))
  }
}

async function openChatSafe(bot: string, chatId: string): Promise<void> {
  try {
    const res = await plugin.request('hud.openChat', { bot, chatId })
    if (!res.ok && res.reason) set(errorAtom, res.reason)
  } catch (err) {
    set(errorAtom, err instanceof Error ? err.message : String(err))
  }
}

async function openExternalSafe(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return
  try {
    await shell.openExternal(url)
  } catch (err) {
    set(errorAtom, err instanceof Error ? err.message : String(err))
  }
}

async function answerQuestion(question: HudQuestion, body: string): Promise<void> {
  const answer = body.trim()
  if (!answer) return
  set(answeringAtom, question.id)
  set(errorAtom, null)
  try {
    const res = await plugin.request('hud.answer', {
      questionId: question.id,
      body: answer,
      runId: question.runId ?? undefined
    })
    if (!res.ok) {
      set(errorAtom, res.reason ?? 'Could not deliver the answer.')
      return
    }
    set(answerDraftsAtom, { ...read(answerDraftsAtom), [question.id]: '' })
    await loadSnapshot(true)
  } catch (err) {
    set(errorAtom, err instanceof Error ? err.message : String(err))
  } finally {
    set(answeringAtom, null)
  }
}

function clearFilters(): void {
  set(searchAtom, '')
  set(statusFilterAtom, 'all')
}

function toggleTaskFilter(next: string): void {
  const current = read(statusFilterAtom)
  set(statusFilterAtom, next === 'all' || current === next ? 'all' : next)
}

function toggleAgentFilter(next: string): void {
  const current = read(agentFilterAtom)
  set(agentFilterAtom, next === 'all' || current === next ? 'all' : next)
}

function headerStatusBadge(snap: HudSnapshot): { label: string; tone: Tone } {
  const { summary } = snap
  if (summary.stalled > 0) return { label: `${summary.stalled} stalled`, tone: 'danger' }
  if (summary.needsYou > 0) return { label: `${summary.needsYou} needs input`, tone: 'warning' }
  if (summary.inProgress > 0) return { label: `${summary.inProgress} ${summary.inProgress === 1 ? 'task' : 'tasks'}`, tone: 'success' }
  if (summary.working > 0) return { label: `${summary.working} ${summary.working === 1 ? 'agent' : 'agents'}`, tone: 'success' }
  if (summary.waiting + summary.scheduled > 0) return { label: `${summary.waiting + summary.scheduled} waiting`, tone: 'neutral' }
  if (summary.queued > 0) return { label: `${summary.queued} queued`, tone: 'accent' }
  return { label: 'Idle', tone: 'neutral' }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('hud.updated', (next) => {
      set(snapshotAtom, next)
      set(errorAtom, null)
    })
  )
  ctx.subscriptions.push(
    on('agent.status.changed', () => {
      void loadSnapshot(false)
    })
  )
  void loadSnapshot(false)
}

function AttentionBanner({ snap }: { snap: HudSnapshot }) {
  const { summary } = snap
  if (summary.stalled === 0 && summary.needsYou === 0) return null

  const stalledItem = snap.items.find((item) => item.stalled)
  const needsItem = snap.items.find((item) => needsInput(item))
  const firstQuestion = (snap.questions ?? []).find((question) => !question.itemId)
  const primary = stalledItem ?? needsItem
  const isDanger = summary.stalled > 0
  const tone: Tone = isDanger ? 'danger' : 'warning'

  let title = ''
  if (summary.stalled > 0 && summary.needsYou > 0) {
    title = `${summary.stalled} stalled · ${summary.needsYou} waiting on you`
  } else if (summary.stalled > 0) {
    title = `${summary.stalled} ${summary.stalled === 1 ? 'task' : 'tasks'} stalled`
  } else {
    title = `${summary.needsYou} ${summary.needsYou === 1 ? 'decision' : 'decisions'} waiting`
  }

  const subtitle = primary?.title ?? firstQuestion?.subject ?? 'Input needed'
  const singleOpenChat = summary.stalled === 0 && summary.needsYou === 1 && Boolean(needsItem?.chatId)
  const singleJump = summary.stalled === 1 && summary.needsYou === 0 && Boolean(stalledItem?.workspaceId || stalledItem?.terminalId)
  const ctaLabel = singleOpenChat ? 'Open chat' : singleJump ? 'Jump' : 'Review'

  return (
    <Box border={tone} background={tone} radius="lg" padding="sm">
      <Row justify="between" align="center" gap="sm">
        <Stack gap="none">
          <Text size="sm" weight="semibold" tone={tone}>
            {title}
          </Text>
          <Text size="xs" muted truncate>
            {subtitle}
          </Text>
        </Stack>
        <Button
          size="xs"
          variant="solid"
          tone={tone}
          icon={isDanger ? 'warning' : 'bell'}
          onPress={() => {
            if (singleOpenChat && needsItem?.chatId) {
              void openChatSafe(needsItem.bot, needsItem.chatId)
            } else if (singleJump && stalledItem) {
              void focusTarget(stalledItem.workspaceId, stalledItem.terminalId)
            } else {
              set(activeTabAtom, 'items')
              set(statusFilterAtom, 'attention')
            }
          }}
        >
          {ctaLabel}
        </Button>
      </Row>
    </Box>
  )
}

function SummaryStrip({ snap }: { snap: HudSnapshot }) {
  const { summary } = snap
  const hasSlotCap = summary.maxSlots > 0
  const slotsFull = hasSlotCap && summary.slotsRunning >= summary.maxSlots
  const pct = hasSlotCap ? Math.min(100, Math.round((summary.slotsRunning / summary.maxSlots) * 100)) : 0
  const waitingTotal = summary.waiting + summary.scheduled
  const showAgentsRow = snap.agents.length > 0 || summary.working > 0
  const agentParts = [`${summary.working} working`]
  if (summary.agentsNeedingInput > 0) agentParts.push(`${summary.agentsNeedingInput} awaiting reply`)
  if (snap.agents.length > summary.working) agentParts.push(`${snap.agents.length} total`)
  return (
    <Box border radius="lg" padding="sm" background="card" gap="xs">
      <Grid columns={4} gap="sm">
        <Stack gap="none">
          <Text size="xs" muted>
            Needs input
          </Text>
          <Text
            size="md"
            weight="semibold"
            tone={summary.needsYou > 0 ? 'warning' : 'neutral'}
          >
            {summary.needsYou}
          </Text>
        </Stack>
        <Stack gap="none">
          <Text size="xs" muted>
            Active tasks
          </Text>
          <Text
            size="md"
            weight="semibold"
            tone={summary.inProgress > 0 ? 'success' : 'neutral'}
          >
            {summary.inProgress}
          </Text>
        </Stack>
        <Stack gap="none">
          <Text size="xs" muted>
            Waiting
          </Text>
          <Text size="md" weight="semibold">
            {waitingTotal}
          </Text>
        </Stack>
        <Stack gap="none">
          <Text size="xs" muted>
            Stalled
          </Text>
          <Text
            size="md"
            weight="semibold"
            tone={summary.stalled > 0 ? 'danger' : 'neutral'}
          >
            {summary.stalled}
          </Text>
        </Stack>
      </Grid>
      {showAgentsRow ? (
        <Stack gap="xs">
          <Separator />
          <Row justify="between" align="center">
            <Text size="xs" muted>
              Agents
            </Text>
            <Text size="xs" weight="medium" tone={summary.working > 0 ? 'success' : 'neutral'}>
              {agentParts.join(' · ')}
            </Text>
          </Row>
        </Stack>
      ) : null}
      {hasSlotCap ? (
        <Stack gap="xs">
          <Separator />
          <Row justify="between" align="center">
            <Text size="xs" muted>
              Slots
            </Text>
            <Text size="xs" weight="medium" tone={slotsFull ? 'warning' : 'neutral'}>
              {`${summary.slotsRunning} of ${summary.maxSlots} running`}
            </Text>
          </Row>
          <Progress label="Slot utilization" labelHidden value={pct} />
        </Stack>
      ) : null}
    </Box>
  )
}

function summarizeText(text: string): string {
  const clean = text.trim()
  const firstParagraph = clean.split(/\r?\n\s*\r?\n/, 1)[0]
  if (firstParagraph.length <= 240) return firstParagraph
  const shortened = firstParagraph.slice(0, 237)
  const lastSpace = shortened.lastIndexOf(' ')
  return `${(lastSpace > 100 ? shortened.slice(0, lastSpace) : shortened).trimEnd()}…`
}

function displaySubject(question: HudQuestion): string {
  if (question.subject.trim().toLowerCase() !== 'question') return question.subject
  const firstLine = question.body.trim().split(/\r?\n/, 1)[0].replace(/^[#>*\s\d.\-]+/, '').trim()
  if (!firstLine) return 'Decision needed'
  if (firstLine.length <= 100) return firstLine
  return `${firstLine.slice(0, 97).trimEnd()}…`
}

function FormattedQuestionBody({ text, label }: { text: string; label: string }) {
  const clean = text.trim()
  const summary = summarizeText(clean)
  return (
    <Stack gap="xs">
      <Text size="xs" muted>
        {summary}
      </Text>
      {summary !== clean ? (
        <Collapsible title={label}>
          <Markdown content={clean} />
        </Collapsible>
      ) : null}
    </Stack>
  )
}

function ItemQuestionView({ item }: { item: HudItem }) {
  const question = item.itemQuestion
  if (!question) return null
  return (
    <Stack gap="xs">
      {question.context ? <FormattedQuestionBody text={question.context} label="Full context" /> : null}
      {question.prompts.map((prompt) => (
        <Stack key={prompt.prompt} gap="xs">
          <Text size="xs" weight="medium">
            {prompt.prompt}
          </Text>
          <Row gap="xs" wrap>
            {prompt.options.map((option) =>
              item.chatId ? (
                <Button
                  key={option.label}
                  size="xs"
                  variant={option.recommended ? 'solid' : 'outline'}
                  tone={option.recommended ? 'accent' : 'neutral'}
                  icon={option.recommended ? 'check' : undefined}
                  onPress={() => openChatSafe(item.bot, item.chatId!)}
                >
                  {`${option.label}${option.recommended ? ' (recommended)' : ''}`}
                </Button>
              ) : (
                <Text key={option.label} size="xs" muted>
                  {`${option.label}${option.recommended ? ' (recommended)' : ''}`}
                </Text>
              )
            )}
          </Row>
          {prompt.options.some((option) => Boolean(option.detail)) ? (
            <Stack gap="none">
              {prompt.options
                .filter((option) => Boolean(option.detail))
                .map((option) => (
                  <Text key={`${option.label}-detail`} size="xs" muted>
                    {`• ${option.label}${option.recommended ? ' (recommended)' : ''} — ${option.detail}`}
                  </Text>
                ))}
            </Stack>
          ) : null}
        </Stack>
      ))}
      {item.chatId ? (
        <Text size="xs" muted>
          Choices open the owning chat.
        </Text>
      ) : null}
    </Stack>
  )
}

function AnswerBox({ question }: { question: HudQuestion }) {
  const drafts = read(answerDraftsAtom)
  const answering = read(answeringAtom)
  const draft = drafts[question.id] ?? ''
  const sending = answering === question.id
  return (
    <Stack gap="xs">
      {question.options.length > 0 ? (
        <Row gap="xs" wrap>
          {question.options.map((option) => (
            <Button
              key={option}
              size="xs"
              variant="outline"
              disabled={sending}
              onPress={() => answerQuestion(question, option)}
            >
              {option}
            </Button>
          ))}
        </Row>
      ) : null}
      <Textarea
        label="Answer this worker"
        labelHidden
        rows={3}
        maxLength={4000}
        value={draft}
        placeholder="Write an answer…"
        disabled={sending}
        onChange={(value) => set(answerDraftsAtom, { ...read(answerDraftsAtom), [question.id]: value })}
        onSubmit={(value) => answerQuestion(question, value)}
      />
      <Row justify="end" align="center" gap="xs">
        {sending ? (
          <Text size="xs" muted>
            Sending…
          </Text>
        ) : null}
        <Button
          size="xs"
          variant="solid"
          tone="accent"
          disabled={sending || draft.trim().length === 0}
          onPress={() => answerQuestion(question, draft)}
        >
          Send answer
        </Button>
      </Row>
    </Stack>
  )
}

function QuestionDetails({ question }: { question: HudQuestion }) {
  return (
    <Stack gap="xs">
      <Row justify="between" align="center" gap="xs">
        <Text size="xs" weight="medium">
          {displaySubject(question)}
        </Text>
        {question.createdAt ? <RelativeTime at={question.createdAt} format="short" muted /> : null}
      </Row>
      <FormattedQuestionBody text={question.body} label="Read full question" />
      <Text size="xs" muted>
        Worker question
      </Text>
      <AnswerBox question={question} />
    </Stack>
  )
}

function TaskRow({ item, questions = [] }: { item: HudItem; questions?: HudQuestion[] }) {
  const firstPr = item.prUrls[0]
  const detail = item.stallReason ?? item.note ?? item.latestComment
  const canJump = Boolean(item.workspaceId || item.terminalId)
  const canOpenChat = Boolean(item.chatId)
  return (
    <Stack gap="xs">
      <Row justify="between" align="center" gap="xs">
        <Badge tone={itemTone(item)}>{itemLabel(item)}</Badge>
        <Row gap="xs" align="center">
          <Text size="xs" muted>
            {item.bot}
          </Text>
          {item.scheduledFor ? (
            <RelativeTime at={item.scheduledFor} format="short" muted />
          ) : item.updatedAt ? (
            <RelativeTime at={item.updatedAt} format="short" muted />
          ) : null}
        </Row>
      </Row>
      <Text size="sm" weight="medium">
        {item.title}
      </Text>
      {item.itemQuestion ? (
        <ItemQuestionView item={item} />
      ) : detail ? (
        <Text size="xs" muted truncate>
          {detail}
        </Text>
      ) : null}
      {item.issueUrl || firstPr || canJump || canOpenChat ? (
        <Row gap="xs" wrap>
          {item.issueUrl ? (
            <Button
              size="xs"
              variant="outline"
              icon="link"
              onPress={() => openExternalSafe(item.issueUrl!)}
            >
              {item.issueKey ?? 'Ticket'}
            </Button>
          ) : null}
          {firstPr ? (
            <Button
              size="xs"
              variant="outline"
              icon="open-external"
              onPress={() => openExternalSafe(firstPr)}
            >
              PR
            </Button>
          ) : null}
          {canOpenChat ? (
            <Button
              size="xs"
              variant="outline"
              icon="terminal"
              onPress={() => openChatSafe(item.bot, item.chatId!)}
            >
              Open chat
            </Button>
          ) : null}
          {canJump ? (
            <Button
              size="xs"
              variant="ghost"
              icon="terminal"
              onPress={() => focusTarget(item.workspaceId, item.terminalId)}
            >
              Jump
            </Button>
          ) : null}
        </Row>
      ) : null}
      {questions.map((question) => (
        <Stack key={question.id} gap="xs">
          <Separator />
          <QuestionDetails question={question} />
        </Stack>
      ))}
    </Stack>
  )
}

function DividedTaskGroup({ items, questionsByItem }: { items: HudItem[]; questionsByItem?: Map<string, HudQuestion[]> }) {
  return (
    <Box border radius="lg" padding="sm" background="card" gap="sm">
      {items.map((item, idx) => (
        <Stack key={`${item.bot}:${item.id}`} gap="xs">
          {idx > 0 ? <Separator /> : null}
          <TaskRow item={item} questions={questionsByItem?.get(`${item.bot}:${item.id}`) ?? []} />
        </Stack>
      ))}
    </Box>
  )
}

function QuestionGroup({ questions }: { questions: HudQuestion[] }) {
  return (
    <Box border radius="lg" padding="sm" background="card" gap="sm">
      {questions.map((question, idx) => (
        <Stack key={question.id} gap="xs">
          {idx > 0 ? <Separator /> : null}
          <QuestionDetails question={question} />
        </Stack>
      ))}
    </Box>
  )
}

function TasksTab({ snap }: { snap: HudSnapshot }) {
  const query = read(searchAtom)
  const status = read(statusFilterAtom)
  const filtered = read(filteredItemsAtom)
  const isFiltered = query.trim().length > 0 || status !== 'all'
  const normalizedQuery = query.trim().toLowerCase()

  const questionsByItem = new Map<string, HudQuestion[]>()
  for (const question of (snap.questions ?? [])) {
    if (!question.itemId) continue
    questionsByItem.set(question.itemId, [...(questionsByItem.get(question.itemId) ?? []), question])
  }
  const visibleQuestions = (snap.questions ?? []).filter((question) => {
    if (question.itemId) return false
    if (status !== 'all' && status !== 'attention' && status !== 'needs-you') return false
    if (!normalizedQuery) return true
    return `${question.subject} ${question.body} ${question.sender}`.toLowerCase().includes(normalizedQuery)
  })

  const attention = filtered.filter((item) => item.stalled || needsInput(item))
  const active = filtered.filter((item) => !item.stalled && !needsInput(item) && item.status === 'in-progress')
  const scheduled = filtered.filter(
    (item) => !item.stalled && !needsInput(item) && item.status === 'waiting' && item.scheduledFor != null
  )
  const waiting = filtered.filter(
    (item) => !item.stalled && !needsInput(item) && item.status === 'waiting' && item.scheduledFor == null
  )
  const queued = filtered.filter((item) => !item.stalled && !needsInput(item) && item.status === 'planned')
  const closed = filtered.filter((item) => item.status === 'done' || item.status === 'canceled')

  const filterChips: Array<{ value: string; label: string; tone: Tone }> = [
    { value: 'all', label: 'All', tone: 'accent' },
    { value: 'needs-you', label: 'Input', tone: 'warning' },
    { value: 'in-progress', label: 'Active', tone: 'accent' },
    { value: 'waiting', label: 'Waiting', tone: 'accent' },
    { value: 'planned', label: 'Queued', tone: 'accent' },
    { value: 'scheduled', label: 'Scheduled', tone: 'accent' }
  ]
  if (snap.summary.stalled > 0 || status === 'stalled') {
    filterChips.splice(1, 0, { value: 'stalled', label: 'Stalled', tone: 'danger' })
  }

  return (
    <Stack gap="sm">
      <Box border radius="lg" padding="sm" background="card" gap="xs">
        <Input
          label="Filter tasks"
          labelHidden
          type="search"
          placeholder="Search tasks, bots, notes, or questions"
          value={query}
          onChange={(value) => set(searchAtom, value)}
        />
        <Row gap="xs" wrap>
          {filterChips.map((chip) => {
            const activeChip = status === chip.value
            return (
              <Button
                key={chip.value}
                size="xs"
                variant={activeChip ? 'solid' : 'outline'}
                tone={activeChip ? chip.tone : 'neutral'}
                onPress={() => toggleTaskFilter(chip.value)}
              >
                {chip.label}
              </Button>
            )
          })}
        </Row>
        {status !== 'all' ? (
          <Text size="xs" muted>
            Click a chip to filter. Click again to reset.
          </Text>
        ) : null}
      </Box>

      {filtered.length === 0 && visibleQuestions.length === 0 ? (
        <EmptyState
          icon="bot"
          title={snap.items.length === 0 && (snap.questions ?? []).length === 0 ? 'No open tasks' : 'No matching tasks'}
          description={
            snap.items.length === 0 && (snap.questions ?? []).length === 0
              ? snap.settings.includeWorkerQuestions
                ? 'Open bot tasks and pending agent questions appear here.'
                : 'Open bot tasks appear here.'
              : 'Clear the search or reset the status filter to see all tasks.'
          }
        >
          {isFiltered && (snap.items.length > 0 || (snap.questions ?? []).length > 0) ? (
            <Button size="xs" variant="outline" onPress={clearFilters}>
              Clear filters
            </Button>
          ) : null}
        </EmptyState>
      ) : isFiltered ? (
        <Stack gap="sm">
          {visibleQuestions.length > 0 ? <QuestionGroup questions={visibleQuestions} /> : null}
          {filtered.length > 0 ? <DividedTaskGroup items={filtered} questionsByItem={questionsByItem} /> : null}
        </Stack>
      ) : (
        <Stack gap="sm">
          {visibleQuestions.length > 0 ? (
            <Stack gap="xs">
              <Text size="xs" weight="medium" muted>
                {`Needs input (${visibleQuestions.length})`}
              </Text>
              <QuestionGroup questions={visibleQuestions} />
            </Stack>
          ) : null}
          {attention.length > 0 ? (
            <Stack gap="xs">
              <Text size="xs" weight="medium" muted>
                {`Needs attention (${attention.length})`}
              </Text>
              <DividedTaskGroup items={attention} questionsByItem={questionsByItem} />
            </Stack>
          ) : null}
          {active.length > 0 ? (
            <Stack gap="xs">
              <Text size="xs" weight="medium" muted>
                {`Active (${active.length})`}
              </Text>
              <DividedTaskGroup items={active} questionsByItem={questionsByItem} />
            </Stack>
          ) : null}
          {scheduled.length > 0 ? (
            <Collapsible
              title={`Scheduled (${scheduled.length})`}
              defaultOpen={attention.length === 0 && active.length === 0 && visibleQuestions.length === 0}
            >
              <DividedTaskGroup items={scheduled} questionsByItem={questionsByItem} />
            </Collapsible>
          ) : null}
          {waiting.length > 0 ? (
            <Collapsible
              title={`Waiting (${waiting.length})`}
              defaultOpen={attention.length === 0 && active.length === 0 && visibleQuestions.length === 0}
            >
              <DividedTaskGroup items={waiting} questionsByItem={questionsByItem} />
            </Collapsible>
          ) : null}
          {queued.length > 0 ? (
            <Collapsible
              title={`Queued (${queued.length})`}
              defaultOpen={attention.length === 0 && active.length === 0 && visibleQuestions.length === 0}
            >
              <DividedTaskGroup items={queued} questionsByItem={questionsByItem} />
            </Collapsible>
          ) : null}
          {closed.length > 0 ? (
            <Collapsible title={`Closed (${closed.length})`}>
              <DividedTaskGroup items={closed} questionsByItem={questionsByItem} />
            </Collapsible>
          ) : null}
        </Stack>
      )}
    </Stack>
  )
}

function AgentsTab({ snap }: { snap: HudSnapshot }) {
  const filter = read(agentFilterAtom)
  if (snap.agents.length === 0) {
    return (
      <EmptyState
        icon="agent"
        title="No active agents"
        description="Start a chat or terminal agent in any workspace to monitor it here."
      />
    )
  }

  const workingCount = snap.agents.filter((a) => a.state === 'working').length
  const inputCount = snap.agents.filter((a) => a.state === 'blocked' || a.state === 'needs-input').length
  const waitingCount = snap.agents.filter((a) => a.state === 'waiting').length
  const scheduledCount = snap.agents.filter((a) => a.state === 'scheduled').length
  const totalTokens = snap.agents.reduce((sum, a) => sum + (a.totalTokens ?? 0), 0)
  const tokenSummary = formatTokens(totalTokens)
  const summaryParts = [`${workingCount} working`]
  if (inputCount > 0) summaryParts.push(`${inputCount} need input`)
  if (waitingCount > 0) summaryParts.push(`${waitingCount} waiting`)
  if (scheduledCount > 0) summaryParts.push(`${scheduledCount} scheduled`)
  if (tokenSummary) summaryParts.push(tokenSummary)

  const filteredAgents = snap.agents.filter((agent) => {
    if (filter === 'all') return true
    if (filter === 'working') return agent.state === 'working'
    if (filter === 'input') return agent.state === 'blocked' || agent.state === 'needs-input'
    if (filter === 'waiting') return agent.state === 'waiting'
    if (filter === 'scheduled') return agent.state === 'scheduled'
    return true
  })

  const agentChips: Array<{ value: string; label: string; tone: Tone }> = [
    { value: 'all', label: 'All', tone: 'accent' },
    { value: 'working', label: 'Working', tone: 'success' },
    { value: 'input', label: 'Input', tone: 'warning' },
    { value: 'waiting', label: 'Waiting', tone: 'accent' },
    { value: 'scheduled', label: 'Scheduled', tone: 'accent' }
  ]

  return (
    <Stack gap="sm">
      <Box border radius="lg" padding="sm" background="card" gap="xs">
        <Text size="xs" muted>
          {summaryParts.join(' · ')}
        </Text>
        <Row gap="xs" wrap>
          {agentChips.map((chip) => {
            const activeChip = filter === chip.value
            return (
              <Button
                key={chip.value}
                size="xs"
                variant={activeChip ? 'solid' : 'outline'}
                tone={activeChip ? chip.tone : 'neutral'}
                onPress={() => toggleAgentFilter(chip.value)}
              >
                {chip.label}
              </Button>
            )
          })}
        </Row>
      </Box>

      {filteredAgents.length === 0 ? (
        <EmptyState
          icon="agent"
          title="No agents in this state"
          description="Choose All to see every active agent."
        >
          <Button size="xs" variant="outline" onPress={() => set(agentFilterAtom, 'all')}>
            Show all
          </Button>
        </EmptyState>
      ) : (
        <Box border radius="lg" padding="sm" background="card" gap="sm">
          {filteredAgents.map((agent, idx) => {
            const tokenText = formatTokens(agent.totalTokens)
            const canJump = Boolean(agent.workspaceId || agent.terminalId)
            const metaParts = [agent.workspaceName, agent.branch].filter(Boolean)
            return (
              <Stack key={agent.id} gap="xs">
                {idx > 0 ? <Separator /> : null}
                <Row justify="between" align="center" gap="xs">
                  <Row gap="xs" align="center" wrap>
                    <Badge tone={agentTone(agent)}>
                      {agentLabel(agent)}
                    </Badge>
                    {agent.agent ? (
                      <AgentBrandBadge agent={agent.agent} />
                    ) : null}
                    {tokenText ? (
                      <Text size="xs" muted>
                        {tokenText}
                      </Text>
                    ) : null}
                  </Row>
                  <RelativeTime at={agent.stateStartedAt} format="short" muted />
                </Row>
                <Text size="sm" weight="medium" truncate>
                  {agent.title ?? agent.workspaceName ?? agent.id}
                </Text>
                {metaParts.length > 0 ? (
                  <Text size="xs" muted truncate>
                    {metaParts.join(' · ')}
                  </Text>
                ) : null}
                {agent.stageComment || agent.lastMessage ? (
                  <Text size="xs" muted truncate>
                    {agent.stageComment ?? agent.lastMessage}
                  </Text>
                ) : null}
                {agent.issueUrl || agent.prUrl || canJump ? (
                  <Row gap="xs" wrap>
                    {agent.issueUrl ? (
                      <Button
                        size="xs"
                        variant="outline"
                        icon="link"
                        onPress={() => openExternalSafe(agent.issueUrl!)}
                      >
                        {agent.issueKey ?? 'Ticket'}
                      </Button>
                    ) : null}
                    {agent.prUrl ? (
                      <Button
                        size="xs"
                        variant="outline"
                        icon="open-external"
                        onPress={() => openExternalSafe(agent.prUrl!)}
                      >
                        PR
                      </Button>
                    ) : null}
                    {canJump ? (
                      <Button
                        size="xs"
                        variant="outline"
                        icon="next"
                        onPress={() => focusTarget(agent.workspaceId, agent.terminalId)}
                      >
                        Open
                      </Button>
                    ) : null}
                  </Row>
                ) : null}
              </Stack>
            )
          })}
        </Box>
      )}
    </Stack>
  )
}

const slotColumns: TableColumn[] = [
  { key: 'slot', label: 'Slot', width: 'xs' },
  { key: 'status', label: 'Status', width: 'sm' },
  { key: 'holder', label: 'Holder', width: 'auto', minWidth: 'xs' },
  { key: 'task', label: 'Task', width: 'auto', hideBelow: 'sm' }
]

function SlotsTab({ snap }: { snap: HudSnapshot }) {
  const { slots } = snap
  if (!slots.configured) {
    return (
      <EmptyState
        icon="layers"
        title="No slot pool configured"
        description="Set Slot status command, directory, and optional Max slots in Settings -> Plugins -> Orchestrator HUD."
      />
    )
  }

  const displayNames = slotDisplayNames(slots.rows.map((row) => row.slot))
  const selectedKey = read(selectedSlotAtom)
  const selectedSlot = slots.rows.find((row) => row.slot === selectedKey) ?? slots.rows[0] ?? null
  const rows: TableRow[] = slots.rows.map((row) => ({
    key: row.slot,
    cells: {
      slot: displayNames.get(row.slot) ?? row.slot,
      status: row.reserved ? `${row.status} (reserved)` : row.status,
      holder: row.holder ?? '—',
      task: row.task ?? '—'
    }
  }))

  const pct =
    slots.maxSlots > 0 ? Math.min(100, Math.round((slots.running / slots.maxSlots) * 100)) : undefined

  return (
    <Stack gap="sm">
      {slots.error ? <Callout tone="warning" title="Slot command failed">{slots.error}</Callout> : null}
      <Box border radius="lg" padding="sm" background="card" gap="sm">
        <Stack gap="xs">
          <Row justify="between" align="center">
            <Text size="xs" weight="medium">
              {slots.maxSlots > 0
                ? `${slots.running} of ${slots.maxSlots} running`
                : `${slots.running} running`}
            </Text>
            <Text size="xs" muted>
              {`${slots.held} held · ${slots.free} free`}
            </Text>
          </Row>
          {pct !== undefined ? <Progress label="Slot utilization" labelHidden value={pct} /> : null}
        </Stack>

        {slots.rows.length > 0 ? (
          <Stack gap="xs">
            <Row gap="xs" wrap>
              {slots.rows.map((row) => {
                const label = displayNames.get(row.slot) ?? row.slot
                const isSelected = selectedSlot?.slot === row.slot
                return (
                  <Button
                    key={row.slot}
                    size="xs"
                    variant={row.running || isSelected ? 'solid' : 'outline'}
                    tone={row.running ? 'accent' : row.reserved ? 'accent' : 'neutral'}
                    onPress={() => set(selectedSlotAtom, row.slot)}
                  >
                    {row.reserved ? `${label} (base)` : label}
                  </Button>
                )
              })}
            </Row>
            <Text size="xs" muted>
              Click a slot chip to inspect its lease and task.
            </Text>
          </Stack>
        ) : null}

        {selectedSlot ? (
          <Stack gap="xs">
            <Separator />
            <Row justify="between" align="center" gap="xs">
              <Stack gap="none">
                <Text size="sm" weight="medium">
                  {`Slot ${displayNames.get(selectedSlot.slot) ?? selectedSlot.slot} · ${selectedSlot.reserved ? `${selectedSlot.status} (reserved)` : selectedSlot.status}`}
                </Text>
                <Text size="xs" muted>
                  {selectedSlot.task ?? selectedSlot.holder ?? (selectedSlot.reserved ? 'Reserved base slot' : 'Free and ready')}
                </Text>
              </Stack>
              {selectedSlot.issueUrl ? (
                <Button
                  size="xs"
                  variant="outline"
                  icon="link"
                  onPress={() => openExternalSafe(selectedSlot.issueUrl!)}
                >
                  {selectedSlot.issueKey ?? 'Ticket'}
                </Button>
              ) : null}
            </Row>
          </Stack>
        ) : null}

        <Collapsible title="All slots">
          <Table
            label="Slot status"
            columns={slotColumns}
            rows={rows}
            emptyText="No slots reported."
            maxHeight="md"
          />
        </Collapsible>
      </Box>
    </Stack>
  )
}

function automationSummary(automations: HudAutomation[]): string {
  const enabled = automations.filter((auto) => auto.enabled).length
  return `${enabled} enabled · ${automations.length - enabled} paused`
}

function SchedulesTab({ snap }: { snap: HudSnapshot }) {
  const schedules = snap.automations.filter((auto) => (auto.kind ?? 'schedule') === 'schedule')
  if (schedules.length === 0) {
    return (
      <EmptyState
        icon="calendar"
        title="No schedules found"
        description="Recurring and one-off schedules appear here, separately from PR watchers."
      />
    )
  }

  return (
    <Stack gap="xs">
      <Text size="xs" muted>
        {automationSummary(schedules)}
      </Text>
      <Box border radius="lg" padding="sm" background="card" gap="sm">
        {schedules.map((auto, idx) => (
          <Stack key={auto.id} gap="xs">
            {idx > 0 ? <Separator /> : null}
            <Row justify="between" align="center" gap="xs">
              <Row gap="xs" align="center">
                <Badge tone={auto.enabled ? 'success' : 'neutral'}>
                  {auto.enabled ? 'Enabled' : 'Paused'}
                </Badge>
                <Text size="sm" weight="medium" truncate>
                  {auto.name}
                </Text>
              </Row>
              <AgentBrandBadge agent={auto.agent} enabled={auto.enabled} />
            </Row>
            <Row justify="between" align="center" gap="xs">
              <Code>{auto.schedule ?? 'One shot'}</Code>
              {auto.nextRunAt ?? auto.deadlineAt ? (
                <Row gap="xs" align="center">
                  <Text size="xs" muted>
                    Next
                  </Text>
                  <RelativeTime at={auto.nextRunAt ?? auto.deadlineAt!} format="short" muted />
                </Row>
              ) : null}
            </Row>
          </Stack>
        ))}
      </Box>
    </Stack>
  )
}

function WatchersTab({ snap }: { snap: HudSnapshot }) {
  const watchers = snap.automations.filter((auto) => auto.kind === 'watcher')
  if (watchers.length === 0) {
    return (
      <EmptyState
        icon="search"
        title="No PR watchers found"
        description="GitHub and other event-driven watchers appear here, separately from recurring schedules."
      />
    )
  }

  return (
    <Stack gap="xs">
      <Text size="xs" muted>
        {automationSummary(watchers)}
      </Text>
      <Box border radius="lg" padding="sm" background="card" gap="sm">
        {watchers.map((auto, idx) => {
          const triggers = (auto.trigger ?? 'Event').split(' · ').filter(Boolean)
          return (
            <Stack key={auto.id} gap="xs">
              {idx > 0 ? <Separator /> : null}
              <Row justify="between" align="center" gap="xs">
                <Row gap="xs" align="center">
                  <Badge tone={auto.enabled ? 'success' : 'neutral'}>
                    {auto.enabled ? 'Watching' : 'Paused'}
                  </Badge>
                  <Text size="sm" weight="medium" truncate>
                    {auto.name}
                  </Text>
                </Row>
                <AgentBrandBadge agent={auto.agent} enabled={auto.enabled} />
              </Row>
              <Row justify="between" align="center" gap="xs" wrap>
                <Row gap="xs" wrap>
                  {triggers.map((trigger) => (
                    <Badge key={trigger} tone="neutral">
                      {trigger}
                    </Badge>
                  ))}
                </Row>
                {auto.deadlineAt ? (
                  <Row gap="xs" align="center">
                    <Text size="xs" muted>
                      Deadline
                    </Text>
                    <RelativeTime at={auto.deadlineAt} format="short" muted />
                  </Row>
                ) : null}
              </Row>
            </Stack>
          )
        })}
      </Box>
    </Stack>
  )
}

export default function Panel() {
  const snap = read(snapshotAtom)
  const loading = read(loadingAtom)
  const error = read(errorAtom)
  const tab = read(activeTabAtom)

  if (!snap) {
    return (
      <Stack gap="md">
        <Row justify="between" align="center">
          <Row gap="xs" align="center">
            <Image src="assets/icon.png" alt="" size="xs" rounded />
            <Heading level={3}>Orchestrator HUD</Heading>
          </Row>
          <IconButton
            icon="refresh"
            label="Refresh status"
            variant="ghost"
            size="xs"
            disabled={loading}
            onPress={() => loadSnapshot(true)}
          />
        </Row>
        {error ? (
          <Callout tone="danger" title="Could not load status">
            <Stack gap="xs">
              <Text size="xs">{error}</Text>
              <Row>
                <Button size="xs" variant="outline" onPress={() => loadSnapshot(true)}>
                  Retry
                </Button>
              </Row>
            </Stack>
          </Callout>
        ) : (
          <Stack gap="sm">
            <Skeleton shape="block" label="Loading summary" />
            <Skeleton shape="text" lines={3} label="Loading tasks" />
          </Stack>
        )}
      </Stack>
    )
  }

  const badge = headerStatusBadge(snap)
  const verdict = formatVerdict(snap.summary, snap.items)
  const verdictTone: Tone =
    snap.summary.stalled > 0 ? 'danger' : snap.summary.needsYou > 0 ? 'warning' : 'neutral'
  const slotsLabel =
    snap.summary.maxSlots > 0
      ? `Slots (${snap.summary.slotsRunning}/${snap.summary.maxSlots})`
      : 'Slots'
  const scheduleCount = snap.automations.filter((auto) => (auto.kind ?? 'schedule') === 'schedule').length
  const watcherCount = snap.automations.filter((auto) => auto.kind === 'watcher').length

  return (
    <Stack gap="sm">
      <AttentionBanner snap={snap} />

      <Stack gap="none">
        <Row justify="between" align="center" gap="xs">
          <Row gap="xs" align="center">
            <Image src="assets/icon.png" alt="" size="xs" rounded />
            <Heading level={3}>Orchestrator HUD</Heading>
            <Badge tone={badge.tone}>{badge.label}</Badge>
            {snap.settings.botFilter ? (
              <Badge tone="neutral">{snap.settings.botFilter}</Badge>
            ) : null}
          </Row>
          <Row gap="xs" align="center">
            <RelativeTime at={snap.updatedAt} format="short" muted />
            <IconButton
              icon="refresh"
              label="Refresh status"
              variant="ghost"
              size="xs"
              disabled={loading}
              onPress={() => loadSnapshot(true)}
            />
          </Row>
        </Row>
        <Text size="xs" tone={verdictTone} muted={verdictTone === 'neutral'}>
          {verdict}
        </Text>
      </Stack>

      <SummaryStrip snap={snap} />

      {error ? (
        <Callout tone="danger" title="Could not load status">
          <Stack gap="xs">
            <Text size="xs">{error}</Text>
            <Row>
              <Button size="xs" variant="outline" onPress={() => loadSnapshot(true)}>
                Retry
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}

      <Tabs
        label="HUD sections"
        value={tab}
        onChange={(value) => set(activeTabAtom, value)}
      >
        <Tab value="items" label={`Tasks (${snap.items.length})`} icon="bot">
          <TasksTab snap={snap} />
        </Tab>
        <Tab value="fleet" label={`Agents (${snap.agents.length})`} icon="agent">
          <AgentsTab snap={snap} />
        </Tab>
        <Tab value="watchers" label={`Watchers (${watcherCount})`} icon="search">
          <WatchersTab snap={snap} />
        </Tab>
        <Tab value="automations" label={`Schedules (${scheduleCount})`} icon="calendar">
          <SchedulesTab snap={snap} />
        </Tab>
        <Tab value="slots" label={slotsLabel} icon="layers">
          <SlotsTab snap={snap} />
        </Tab>
      </Tabs>

      {snap.warnings.length > 0 ? (
        <Stack gap="xs">
          <Separator />
          <Text size="xs" muted>
            {snap.warnings[0]}
          </Text>
        </Stack>
      ) : null}
    </Stack>
  )
}
