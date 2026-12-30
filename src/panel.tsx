import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Collapsible,
  derived,
  EmptyState,
  Grid,
  Heading,
  IconButton,
  Input,
  Markdown,
  on,
  plugin,
  Progress,
  read,
  RelativeTime,
  Row,
  Select,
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

function SummaryStrip({ snap }: { snap: HudSnapshot }) {
  const { summary } = snap
  const hasSlotCap = summary.maxSlots > 0
  const slotsFull = hasSlotCap && summary.slotsRunning >= summary.maxSlots
  return (
    <Box border radius="md" paddingX="sm" paddingY="xs" background="card" gap="xs">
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
            Working
          </Text>
          <Text
            size="md"
            weight="semibold"
            tone={summary.working > 0 ? 'success' : 'neutral'}
          >
            {summary.working}
          </Text>
        </Stack>
        <Stack gap="none">
          <Text size="xs" muted>
            Waiting
          </Text>
          <Text size="md" weight="semibold">
            {summary.waiting}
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
              variant="ghost"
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
    <Box border radius="md" paddingX="sm" paddingY="xs" background="card" gap="xs">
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
    <Box border radius="md" paddingX="sm" paddingY="xs" background="card" gap="xs">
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

  return (
    <Stack gap="sm">
      <Row gap="xs" align="center">
        <Box grow>
          <Input
            label="Filter tasks"
            labelHidden
            type="search"
            placeholder="Search tasks, bots, notes, or questions"
            value={query}
            onChange={(value) => set(searchAtom, value)}
          />
        </Box>
        <Select
          label="Status"
          labelHidden
          value={status}
          options={[
            { value: 'all', label: 'All' },
            { value: 'attention', label: 'Needs attention' },
            { value: 'stalled', label: 'Stalled' },
            { value: 'needs-you', label: 'Needs input' },
            { value: 'in-progress', label: 'In progress' },
            { value: 'waiting', label: 'Waiting' },
            { value: 'planned', label: 'Queued' },
            { value: 'scheduled', label: 'Scheduled' }
          ]}
          onChange={(value) => set(statusFilterAtom, value)}
        />
      </Row>

      {filtered.length === 0 && visibleQuestions.length === 0 ? (
        <EmptyState
          icon="bot"
          title={snap.items.length === 0 && (snap.questions ?? []).length === 0 ? 'No open tasks' : 'No matching tasks'}
          description={
            snap.items.length === 0 && (snap.questions ?? []).length === 0
              ? 'Open bot tasks and pending agent questions appear here.'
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
  if (snap.agents.length === 0) {
    return (
      <EmptyState
        icon="activity"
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

  return (
    <Stack gap="xs">
      <Text size="xs" muted>
        {summaryParts.join(' · ')}
      </Text>
      <Box border radius="md" paddingX="sm" paddingY="xs" background="card" gap="xs">
        {snap.agents.map((agent, idx) => {
          const tokenText = formatTokens(agent.totalTokens)
          const canJump = Boolean(agent.workspaceId || agent.terminalId)
          const metaParts = [agent.agent, agent.workspaceName, agent.branch].filter(Boolean)
          return (
            <Stack key={agent.id} gap="xs">
              {idx > 0 ? <Separator /> : null}
              <Row justify="between" align="center" gap="xs">
                <Row gap="xs" align="center">
                  <Badge tone={agentTone(agent)}>
                    {agentLabel(agent)}
                  </Badge>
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
                      variant="ghost"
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
      <Box border radius="md" paddingX="sm" paddingY="xs" background="card" gap="xs">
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
      </Box>
      {slots.error ? <Callout tone="warning" title="Slot command failed">{slots.error}</Callout> : null}
      <Table
        label="Slot status"
        columns={slotColumns}
        rows={rows}
        emptyText="No slots reported."
        maxHeight="md"
      />
      {slots.rows.some((r) => r.issueUrl) ? (
        <Row gap="xs" wrap>
          {slots.rows
            .filter((r) => r.issueUrl)
            .map((r) => (
              <Button
                key={r.slot}
                size="xs"
                variant="outline"
                icon="link"
                onPress={() => openExternalSafe(r.issueUrl!)}
              >
                {`${displayNames.get(r.slot) ?? r.slot}: ${r.issueKey ?? 'Ticket'}`}
              </Button>
            ))}
        </Row>
      ) : null}
    </Stack>
  )
}

const scheduleColumns: TableColumn[] = [
  { key: 'name', label: 'Name', width: 'auto', minWidth: 'sm' },
  { key: 'agent', label: 'Agent', width: 'xs' },
  { key: 'state', label: 'State', width: 'xs' },
  { key: 'schedule', label: 'Schedule', width: 'sm', hideBelow: 'sm' },
  { key: 'next', label: 'Next', width: 'xs' }
]

const watcherColumns: TableColumn[] = [
  { key: 'name', label: 'Pull request', width: 'auto', minWidth: 'sm' },
  { key: 'agent', label: 'Agent', width: 'xs' },
  { key: 'state', label: 'State', width: 'xs' },
  { key: 'trigger', label: 'Triggers', width: 'sm', hideBelow: 'sm' },
  { key: 'last', label: 'Deadline', width: 'xs' }
]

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

  const rows: TableRow[] = schedules.map((auto) => ({
    key: auto.id,
    cells: {
      name: auto.name,
      agent: auto.agent,
      state: auto.enabled ? 'Enabled' : 'Paused',
      schedule: auto.schedule ?? 'One shot',
      next: auto.nextRunAt ?? auto.deadlineAt
        ? { type: 'relative', at: auto.nextRunAt ?? auto.deadlineAt!, format: 'short' }
        : '—'
    }
  }))

  return (
    <Stack gap="xs">
      <Text size="xs" muted>
        {automationSummary(schedules)}
      </Text>
      <Table
        label="Schedules"
        columns={scheduleColumns}
        rows={rows}
        emptyText="No schedules."
        maxHeight="md"
      />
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

  const rows: TableRow[] = watchers.map((auto) => ({
    key: auto.id,
    cells: {
      name: auto.name,
      agent: auto.agent,
      state: auto.enabled ? 'Watching' : 'Paused',
      trigger: auto.trigger ?? 'Event',
      last: auto.deadlineAt ? { type: 'relative', at: auto.deadlineAt, format: 'short' } : '—'
    }
  }))

  return (
    <Stack gap="xs">
      <Text size="xs" muted>
        {automationSummary(watchers)}
      </Text>
      <Table
        label="PR watchers"
        columns={watcherColumns}
        rows={rows}
        emptyText="No PR watchers."
        maxHeight="md"
      />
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
          <Heading level={3}>Orchestrator HUD</Heading>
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

  const stalledItems = snap.items.filter((item) => item.stalled)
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
      <Stack gap="none">
        <Row justify="between" align="center" gap="xs">
          <Row gap="xs" align="center">
            <Heading level={3}>Orchestrator HUD</Heading>
            {snap.settings.botFilter ? (
              <Text size="xs" muted>
                {snap.settings.botFilter}
              </Text>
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

      {tab !== 'items' && stalledItems.length > 0 ? (
        <Callout tone="danger" title={`${stalledItems.length} stalled`}>
          <Row justify="between" align="center" gap="xs">
            <Text size="xs" truncate>
              {stalledItems[0].title}
            </Text>
            {stalledItems[0].workspaceId || stalledItems[0].terminalId ? (
              <Button
                size="xs"
                variant="ghost"
                onPress={() => focusTarget(stalledItems[0].workspaceId, stalledItems[0].terminalId)}
              >
                Jump
              </Button>
            ) : null}
          </Row>
        </Callout>
      ) : null}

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
        <Tab value="fleet" label={`Agents (${snap.agents.length})`} icon="activity">
          <AgentsTab snap={snap} />
        </Tab>
        <Tab value="slots" label={slotsLabel} icon="layers">
          <SlotsTab snap={snap} />
        </Tab>
        <Tab value="watchers" label={`Watchers (${watcherCount})`} icon="search">
          <WatchersTab snap={snap} />
        </Tab>
        <Tab value="automations" label={`Schedules (${scheduleCount})`} icon="calendar">
          <SchedulesTab snap={snap} />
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
