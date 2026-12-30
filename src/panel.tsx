import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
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
  Spinner,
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
    if (status === 'stalled' && !item.stalled) return false
    if (status !== 'all' && status !== 'stalled' && item.status !== status) return false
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
  if (item.status === 'waiting') return 'accent'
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

function MetricCard({ label, value, tone }: { label: string; value: string | number; tone: Tone }) {
  return (
    <Box border={tone === 'neutral' ? true : tone} radius="md" padding="xs" background="card" gap="none">
      <Text size="xs" muted>
        {label}
      </Text>
      <Text size="md" weight="semibold" tone={tone}>
        {value}
      </Text>
    </Box>
  )
}

function ItemsTab({ snap }: { snap: HudSnapshot }) {
  const filtered = read(filteredItemsAtom)
  return (
    <Stack gap="sm">
      <Row gap="xs" align="center">
        <Box grow>
          <Input
            label="Filter items"
            labelHidden
            type="search"
            placeholder="Search title, bot, or note"
            value={read(searchAtom)}
            onChange={(value) => set(searchAtom, value)}
          />
        </Box>
        <Select
          label="Status"
          labelHidden
          value={read(statusFilterAtom)}
          options={[
            { value: 'all', label: 'All' },
            { value: 'needs-you', label: 'Needs you' },
            { value: 'stalled', label: 'Stalled' },
            { value: 'in-progress', label: 'In progress' },
            { value: 'waiting', label: 'Waiting' }
          ]}
          onChange={(value) => set(statusFilterAtom, value)}
        />
      </Row>

      {filtered.length === 0 ? (
        <EmptyState
          icon="bot"
          title={snap.items.length === 0 ? 'No open bot items' : 'No matching items'}
          description={
            snap.items.length === 0
              ? 'Open bot items will appear here with live agent state and stall detection.'
              : 'Clear the search or switch the status filter.'
          }
        />
      ) : (
        <Stack gap="xs">
          {filtered.map((item) => {
            const firstPr = item.prUrls[0]
            const detail = item.stallReason ?? item.note ?? item.latestComment
            const canJump = Boolean(item.workspaceId || item.terminalId)
            return (
              <Box
                key={`${item.bot}:${item.id}`}
                border={item.stalled ? 'danger' : item.status === 'needs-you' ? 'warning' : true}
                radius="md"
                padding="xs"
                background="card"
                gap="xs"
              >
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
                {(item.issueUrl || firstPr || canJump) ? (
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
              </Box>
            )
          })}
        </Stack>
      )}
    </Stack>
  )
}

function FleetTab({ snap }: { snap: HudSnapshot }) {
  if (snap.agents.length === 0) {
    return (
      <EmptyState
        icon="activity"
        title="No active agents"
        description="Start a chat or terminal agent in any workspace to monitor it here."
      />
    )
  }

  return (
    <Stack gap="xs">
      {snap.agents.map((agent) => {
        const tokenText = formatTokens(agent.totalTokens)
        const canJump = Boolean(agent.workspaceId || agent.terminalId)
        const metaParts = [agent.agent, agent.workspaceName, agent.branch].filter(Boolean)
        return (
          <Box
            key={agent.id}
            border={agent.stalled ? 'danger' : true}
            radius="md"
            padding="xs"
            background="card"
            gap="xs"
          >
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
            {(agent.issueUrl || agent.prUrl || canJump) ? (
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
          </Box>
        )
      })}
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
      holder: row.holder ?? '-',
      task: row.task ?? '-'
    }
  }))

  const pct =
    slots.maxSlots > 0 ? Math.min(100, Math.round((slots.running / slots.maxSlots) * 100)) : undefined

  return (
    <Stack gap="sm">
      <Box border radius="md" padding="xs" background="card" gap="xs">
        <Row justify="between" align="center">
          <Text size="xs" weight="medium">
            {slots.maxSlots > 0
              ? `${slots.running}/${slots.maxSlots} running`
              : `${slots.running} running`}
          </Text>
          <Text size="xs" muted>
            {slots.held} held · {slots.free} free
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

function AutomationsTab({ snap }: { snap: HudSnapshot }) {
  if (snap.automations.length === 0) {
    return (
      <EmptyState
        icon="calendar"
        title="No automations found"
        description="Scheduled and event automations will appear here."
      />
    )
  }

  const rows: TableRow[] = snap.automations.map((auto) => ({
    key: auto.id,
    cells: {
      name: auto.name,
      state: auto.enabled ? 'Enabled' : 'Paused',
      schedule: auto.schedule ?? 'Event',
      next: auto.nextRunAt ? { type: 'relative', at: auto.nextRunAt, format: 'short' } : '-'
    }
  }))

  return (
    <Table
      label="Automations"
      columns={automationColumns}
      rows={rows}
      emptyText="No automations."
      maxHeight="md"
    />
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
          <Spinner label="Loading status" labelHidden />
        </Row>
        {error ? <Callout tone="danger" title="Failed to load">{error}</Callout> : null}
      </Stack>
    )
  }

  const stalledItems = snap.items.filter((item) => item.stalled)
  const summaryColumns = snap.summary.maxSlots > 0 ? 5 : 4

  return (
    <Stack gap="sm">
      <Row justify="between" align="center" gap="xs">
        <Heading level={3}>Orchestrator HUD</Heading>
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

      <Grid columns={summaryColumns} gap="xs">
        <MetricCard
          label="Needs you"
          value={snap.summary.needsYou}
          tone={snap.summary.needsYou > 0 ? 'warning' : 'neutral'}
        />
        <MetricCard
          label="Working"
          value={snap.summary.working}
          tone={snap.summary.working > 0 ? 'success' : 'neutral'}
        />
        <MetricCard
          label="Waiting"
          value={snap.summary.waiting}
          tone={snap.summary.waiting > 0 ? 'accent' : 'neutral'}
        />
        <MetricCard
          label="Stalled"
          value={snap.summary.stalled}
          tone={snap.summary.stalled > 0 ? 'danger' : 'neutral'}
        />
        {snap.summary.maxSlots > 0 ? (
          <MetricCard
            label="Slots"
            value={`${snap.summary.slotsRunning}/${snap.summary.maxSlots}`}
            tone="neutral"
          />
        ) : null}
      </Grid>

      {stalledItems.length > 0 ? (
        <Callout tone="danger" title={`${stalledItems.length} stalled`}>
          <Stack gap="xs">
            {stalledItems.slice(0, 3).map((item) => (
              <Row key={item.id} justify="between" align="center" gap="xs">
                <Text size="xs" truncate>
                  {item.title}
                </Text>
                {(item.workspaceId || item.terminalId) ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    onPress={() => focusTarget(item.workspaceId, item.terminalId)}
                  >
                    Jump
                  </Button>
                ) : null}
              </Row>
            ))}
          </Stack>
        </Callout>
      ) : null}

      {error ? <Callout tone="danger" title="Error">{error}</Callout> : null}

      <Tabs
        label="HUD sections"
        value={tab}
        onChange={(value) => set(activeTabAtom, value)}
      >
        <Tab value="items" label={`Items (${snap.items.length})`} icon="bot">
          <ItemsTab snap={snap} />
        </Tab>
        <Tab value="fleet" label={`Fleet (${snap.agents.length})`} icon="activity">
          <FleetTab snap={snap} />
        </Tab>
        <Tab value="slots" label="Slots" icon="layers">
          <SlotsTab snap={snap} />
        </Tab>
        <Tab value="automations" label={`Auto (${snap.automations.length})`} icon="calendar">
          <AutomationsTab snap={snap} />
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
