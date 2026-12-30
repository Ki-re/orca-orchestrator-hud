import { assert, test } from 'orca/testing'
import type { HudItem, HudSlotPool, HudWorkspaceAgent } from './protocol'
import { applyStallDetection, buildSummary, formatStatusBar, formatVerdict } from './stall'

const NOW = 1_700_005_000_000
const MIN = 60_000

function makeItem(overrides: Partial<HudItem> = {}): HudItem {
  return {
    id: '1',
    bot: 'Coordinator',
    title: 'APP-100 Fix webhook retries',
    status: 'in-progress',
    note: null,
    latestComment: null,
    doneMeans: null,
    prUrls: [],
    issueKey: null,
    issueUrl: null,
    dispatchIds: [],
    automationIds: [],
    itemQuestion: null,
    questionIds: [],
    scheduledFor: null,
    chatId: null,
    workspaceId: null,
    terminalId: null,
    updatedAt: NOW - 40 * MIN,
    stalled: false,
    stallMinutes: 0,
    stallReason: null,
    ...overrides
  }
}

function makeAgent(overrides: Partial<HudWorkspaceAgent> = {}): HudWorkspaceAgent {
  return {
    id: 'a1',
    workspaceId: 'ws-1',
    workspaceName: 'slot-1',
    branch: 'dev/app-100',
    terminalId: 't-1',
    sessionId: 's-1',
    agent: 'claude',
    title: 'APP-100 lead',
    state: 'working',
    stateStartedAt: NOW - 5 * MIN,
    stageComment: null,
    lastMessage: null,
    prUrl: null,
    issueKey: null,
    issueUrl: null,
    totalTokens: null,
    stalled: false,
    stallMinutes: 0,
    ...overrides
  }
}

test('flags stale in-progress items when no working agent matches', () => {
  const res = applyStallDetection([makeItem()], [], 25, NOW)
  assert.equal(res.items[0].stalled, true)
  assert.equal(res.items[0].stallMinutes, 40)
  assert.match(res.items[0].stallReason ?? '', /No active agent seen/)
})

test('suppresses stall when a matching agent is actively working', () => {
  const res = applyStallDetection([makeItem()], [makeAgent({ state: 'working' })], 25, NOW)
  assert.equal(res.items[0].stalled, false)
  assert.equal(res.items[0].stallMinutes, 0)
})

test('flags blocked agents past the stall threshold', () => {
  const res = applyStallDetection(
    [makeItem({ status: 'waiting' })],
    [makeAgent({ state: 'blocked', stateStartedAt: NOW - 30 * MIN })],
    25,
    NOW
  )
  assert.equal(res.items[0].stalled, false)
  assert.equal(res.agents[0].stalled, true)
  assert.equal(res.agents[0].stallMinutes, 30)
})

test('builds summary and formats status bar within length limits', () => {
  const slots: HudSlotPool = {
    configured: true,
    running: 4,
    held: 5,
    free: 5,
    maxSlots: 9,
    rows: [],
    error: null
  }
  const idleBar = formatStatusBar(
    buildSummary([], [], { configured: false, running: 0, held: 0, free: 0, maxSlots: 0, rows: [], error: null })
  )
  assert.equal(idleBar.text, 'HUD: idle')
  assert.equal(idleBar.tone, 'neutral')

  const busySummary = buildSummary(
    [
      makeItem({ id: '1', status: 'needs-you', stalled: false }),
      makeItem({ id: '2', status: 'in-progress', stalled: true, stallMinutes: 35 }),
      makeItem({ id: '3', status: 'waiting', stalled: false })
    ],
    [makeAgent({ state: 'working' })],
    slots
  )
  const bar = formatStatusBar(busySummary)
  assert.equal(bar.tone, 'danger')
  assert.ok(bar.text.length <= 64)
  assert.ok(bar.tooltip.length <= 256)
  assert.match(bar.text, /1 stalled/)
  assert.match(bar.text, /1 needs input/)
  assert.match(bar.text, /4\/9 slots/)
})

test('formats live verdict line for every operational state', () => {
  const emptySlots: HudSlotPool = {
    configured: false,
    running: 0,
    held: 0,
    free: 0,
    maxSlots: 0,
    rows: [],
    error: null
  }
  assert.equal(formatVerdict(buildSummary([], [], emptySlots), []), 'All clear · no open work')
  assert.equal(
    formatVerdict(buildSummary([makeItem({ status: 'waiting' })], [], emptySlots), []),
    'Quiet · 1 waiting on review or external'
  )
  assert.equal(
    formatVerdict(
      buildSummary([makeItem({ status: 'waiting' })], [makeAgent({ state: 'working' })], emptySlots),
      []
    ),
    'Active · 1 agent running · 1 waiting on review'
  )
  assert.equal(
    formatVerdict(buildSummary([makeItem({ status: 'needs-you' })], [], emptySlots), []),
    '1 decision waiting on you'
  )
  const stalled = makeItem({ status: 'in-progress', stalled: true, stallMinutes: 35 })
  assert.equal(
    formatVerdict(buildSummary([stalled], [], emptySlots), [stalled]),
    '1 task stalled (35m) — inspect or jump'
  )
  assert.equal(
    formatVerdict(
      buildSummary([stalled, makeItem({ id: '2', status: 'needs-you' })], [], emptySlots),
      [stalled]
    ),
    '1 stalled (35m) · 1 waiting on you'
  )
  assert.equal(
    formatVerdict(
      buildSummary(
        [makeItem({ id: '1', status: 'in-progress', updatedAt: NOW - 5 * MIN }), makeItem({ id: '2', status: 'in-progress', updatedAt: NOW - 5 * MIN })],
        [
          makeAgent({ id: 'a1', state: 'working' }),
          makeAgent({ id: 'a2', state: 'working' }),
          makeAgent({ id: 'a3', state: 'working' }),
          makeAgent({ id: 'a4', state: 'working' }),
          makeAgent({ id: 'a5', state: 'working' })
        ],
        emptySlots
      ),
      []
    ),
    'Active · 2 tasks · 5 agents running'
  )
})

test('excludes internal worker questions and blocked agents from needsYou by default', () => {
  const emptySlots: HudSlotPool = { configured: false, running: 0, held: 0, free: 0, maxSlots: 0, rows: [], error: null }
  const questions = [
    {
      id: 'q1',
      sender: 'ctx_1',
      subject: 'Lead question',
      body: 'Should I reuse helper?',
      options: [],
      runId: 'run-1',
      taskId: null,
      dispatchId: null,
      itemId: null,
      createdAt: NOW
    }
  ]
  const agents = [
    makeAgent({ id: 'a-blocked', state: 'blocked' }),
    makeAgent({ id: 'a-sched', state: 'scheduled' })
  ]
  const stalled = makeItem({ id: 's1', status: 'in-progress', stalled: true, stallMinutes: 30 })
  const active = makeItem({ id: 'a1', status: 'in-progress', stalled: false, updatedAt: NOW - 5 * MIN })

  const defaultSummary = buildSummary([stalled, active], agents, emptySlots, questions)
  assert.equal(defaultSummary.needsYou, 0)
  assert.equal(defaultSummary.inProgress, 1)
  assert.equal(defaultSummary.scheduled, 0)
  assert.equal(defaultSummary.blockedAgents, 1)
  assert.equal(defaultSummary.agentsNeedingInput, 1)

  const noStallSummary = buildSummary([active], agents, emptySlots, questions)
  const bar = formatStatusBar(noStallSummary)
  assert.equal(bar.tone, 'success')
  assert.match(bar.text, /1 task/)

  const optInSummary = buildSummary([active], agents, emptySlots, questions, { includeWorkerQuestions: true })
  assert.equal(optInSummary.needsYou, 2)
})
