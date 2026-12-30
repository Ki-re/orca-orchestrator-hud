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
  type PanelContext,
  type TableColumn,
  type TableRow,
  type Tone
} from 'orca'
import type { HudItem, HudSnapshot, HudWorkspaceAgent } from './protocol'
import { formatVerdict } from './stall'

const snapshotAtom = atom<HudSnapshot | null>(null)
const loadingAtom = atom<boolean>(false)
const errorAtom = atom<string | null>(null)
const activeTabAtom = atom('activeTab', 'items', { persist: 'plugin' })
const searchAtom = atom('searchQuery', '', { persist: 'plugin' })
const statusFilterAtom = atom('statusFilter', 'all', { persist: 'plugin' })

const filteredItemsAtom = derived(() => {
  const snap = read(snapshotAtom)
  if (!snap) return []
  const query = read(searchAtom).trim().toLowerCase()
  const status = read(statusFilterAtom)
  return snap.items.filter((item) => {
    if (status === 'attention' && !item.stalled && item.status !== 'needs-you') return false
    if (status === 'stalled' && !item.stalled) return false
    if (status !== 'all' && status !== 'attention' && status !== 'stalled' && item.status !== status) {
      return false
    }
    if (!query) return true
    const hay = [item.title, item.bot, item.note ?? '', item.latestComment ?? '', item.id]
      .join(' ')
      .toLowerCase()
    return hay.includes(query)
  })
})

function itemTone(item: HudItem): Tone {
  if (item.stalled) return 'danger'
  if (item.status === 'needs-you') return 'warning'
  if (item.status === 'in-progress') return 'success'
  return 'neutral'
}

function itemLabel(item: HudItem): string {
  if (item.stalled) return `Stalled ${item.stallMinutes}m`
  if (item.status === 'needs-you') return 'Needs you'
  if (item.status === 'in-progress') return 'In progress'
  if (item.status === 'waiting') return 'Waiting'
  if (item.status === 'done') return 'Done'
  if (item.status === 'canceled') return 'Canceled'
  return 'Planned'
}

function agentTone(agent: HudWorkspaceAgent): Tone {
  if (agent.stalled || agent.state === 'blocked') return 'danger'
  if (agent.state === 'waiting') return 'warning'
  if (agent.state === 'working') return 'success'
  return 'neutral'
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

async function openExternalSafe(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return
  try {
    await shell.openExternal(url)
  } catch (err) {
    set(errorAtom, err instanceof Error ? err.message : String(err))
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
            Needs you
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

function TaskRow({ item }: { item: HudItem }) {
  const firstPr = item.prUrls[0]
  const detail = item.stallReason ?? item.note ?? item.latestComment
  const canJump = Boolean(item.workspaceId || item.terminalId)
  return (
    <Stack gap="xs">
      <Row justify="between" align="center" gap="xs">
        <Badge tone={itemTone(item)}>{itemLabel(item)}</Badge>
        <Row gap="xs" align="center">
          <Text size="xs" muted>
            {item.bot}
          </Text>
          {item.updatedAt ? <RelativeTime at={item.updatedAt} format="short" muted /> : null}
        </Row>
      </Row>
      <Text size="sm" weight="medium">
        {item.title}
      </Text>
      {detail ? (
        <Text size="xs" muted truncate>
          {detail}
        </Text>
      ) : null}
      {item.issueUrl || firstPr || canJump ? (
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
    </Stack>
  )
}

function DividedTaskGroup({ items }: { items: HudItem[] }) {
  return (
    <Box border radius="md" paddingX="sm" paddingY="xs" background="card" gap="xs">
      {items.map((item, idx) => (
        <Stack key={`${item.bot}:${item.id}`} gap="xs">
          {idx > 0 ? <Separator /> : null}
          <TaskRow item={item} />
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

  const attention = filtered.filter((item) => item.stalled || item.status === 'needs-you')
  const active = filtered.filter((item) => !item.stalled && item.status === 'in-progress')
  const waiting = filtered.filter(
    (item) => !item.stalled && item.status !== 'needs-you' && item.status !== 'in-progress'
  )

  return (
    <Stack gap="sm">
      <Row gap="xs" align="center">
        <Box grow>
          <Input
            label="Filter tasks"
            labelHidden
            type="search"
            placeholder="Search tasks, bots, or notes"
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
            { value: 'needs-you', label: 'Needs you' },
            { value: 'in-progress', label: 'In progress' },
            { value: 'waiting', label: 'Waiting' }
          ]}
          onChange={(value) => set(statusFilterAtom, value)}
        />
      </Row>

      {filtered.length === 0 ? (
        <EmptyState
          icon="bot"
          title={snap.items.length === 0 ? 'No open tasks' : 'No matching tasks'}
          description={
            snap.items.length === 0
              ? 'Open bot tasks appear here with live agent state and stall detection.'
              : 'Clear the search or reset the status filter to see all tasks.'
          }
        >
          {isFiltered && snap.items.length > 0 ? (
            <Button size="xs" variant="outline" onPress={clearFilters}>
              Clear filters
            </Button>
          ) : null}
        </EmptyState>
      ) : isFiltered ? (
        <DividedTaskGroup items={filtered} />
      ) : (
        <Stack gap="sm">
          {attention.length > 0 ? (
            <Stack gap="xs">
              <Text size="xs" weight="medium" muted>
                {`Needs attention (${attention.length})`}
              </Text>
              <DividedTaskGroup items={attention} />
            </Stack>
          ) : null}
          {active.length > 0 ? (
            <Stack gap="xs">
              <Text size="xs" weight="medium" muted>
                {`Active (${active.length})`}
              </Text>
              <DividedTaskGroup items={active} />
            </Stack>
          ) : null}
          {waiting.length > 0 ? (
            <Collapsible
              title={`Waiting (${waiting.length})`}
              defaultOpen={attention.length === 0 && active.length === 0}
            >
              <DividedTaskGroup items={waiting} />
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
  const blockedCount = snap.agents.filter((a) => a.state === 'blocked' || a.state === 'waiting').length
  const totalTokens = snap.agents.reduce((sum, a) => sum + (a.totalTokens ?? 0), 0)
  const tokenSummary = formatTokens(totalTokens)
  const summaryParts = [
    `${workingCount} working`,
    `${blockedCount} waiting on input`
  ]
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
                    {agent.stalled ? `Stalled ${agent.stallMinutes}m` : agent.state}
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

  const rows: TableRow[] = slots.rows.map((row) => ({
    key: row.slot,
    cells: {
      slot: row.slot,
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
                {`${r.slot}: ${r.issueKey ?? 'Ticket'}`}
              </Button>
            ))}
        </Row>
      ) : null}
    </Stack>
  )
}

const automationColumns: TableColumn[] = [
  { key: 'name', label: 'Name', width: 'auto', minWidth: 'sm' },
  { key: 'state', label: 'State', width: 'xs' },
  { key: 'schedule', label: 'Schedule', width: 'sm', hideBelow: 'sm' },
  { key: 'next', label: 'Next', width: 'xs' }
]

function SchedulesTab({ snap }: { snap: HudSnapshot }) {
  if (snap.automations.length === 0) {
    return (
      <EmptyState
        icon="calendar"
        title="No schedules found"
        description="Scheduled and event automations will appear here."
      />
    )
  }

  const enabledCount = snap.automations.filter((auto) => auto.enabled).length
  const pausedCount = snap.automations.length - enabledCount

  const rows: TableRow[] = snap.automations.map((auto) => ({
    key: auto.id,
    cells: {
      name: auto.name,
      state: auto.enabled ? 'Enabled' : 'Paused',
      schedule: auto.schedule ?? 'Event',
      next: auto.nextRunAt ? { type: 'relative', at: auto.nextRunAt, format: 'short' } : '—'
    }
  }))

  return (
    <Stack gap="xs">
      <Text size="xs" muted>
        {`${enabledCount} enabled · ${pausedCount} paused`}
      </Text>
      <Table
        label="Schedules"
        columns={automationColumns}
        rows={rows}
        emptyText="No schedules."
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
        <Tab value="automations" label={`Schedules (${snap.automations.length})`} icon="calendar">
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
