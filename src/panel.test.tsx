import { afterEach, assert, hostError, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panel from './panel'
import type { HudSnapshot } from './protocol'

const NOW = 1_700_020_000_000

const sampleSnapshot: HudSnapshot = {
  updatedAt: NOW,
  summary: {
    needsYou: 1,
    inProgress: 1,
    waiting: 1,
    queued: 0,
    scheduled: 0,
    working: 1,
    blockedAgents: 0,
    agentsNeedingInput: 0,
    stalled: 1,
    slotsRunning: 3,
    maxSlots: 6
  },
  items: [
    {
      id: '1',
      bot: 'Coordinator',
      title: 'APP-101 Fix retry backoff',
      status: 'in-progress',
      note: 'Implementing fix',
      latestComment: null,
      doneMeans: 'Merged and verified',
      prUrls: ['https://github.com/acme/api/pull/88'],
      issueKey: 'APP-101',
      issueUrl: 'https://linear.app/acme/issue/APP-101',
      dispatchIds: ['d-1'],
      automationIds: [],
      itemQuestion: null,
      questionIds: [],
      scheduledFor: null,
      chatId: null,
      workspaceId: 'ws-1',
      terminalId: 't-1',
      updatedAt: NOW - 35 * 60_000,
      stalled: true,
      stallMinutes: 35,
      stallReason: 'No active agent seen for 35m'
    },
    {
      id: '2',
      bot: 'Coordinator',
      title: 'APP-102 Approve API schema',
      status: 'needs-you',
      note: 'Pick v1 or v2 pagination',
      latestComment: null,
      doneMeans: null,
      prUrls: [],
      issueKey: 'APP-102',
      issueUrl: 'https://linear.app/acme/issue/APP-102',
      dispatchIds: [],
      automationIds: [],
      itemQuestion: null,
      questionIds: [],
      scheduledFor: null,
      chatId: null,
      workspaceId: null,
      terminalId: null,
      updatedAt: NOW - 10 * 60_000,
      stalled: false,
      stallMinutes: 0,
      stallReason: null
    },
    {
      id: '3',
      bot: 'Coordinator',
      title: 'APP-103 Refactor cache keys',
      status: 'waiting',
      note: 'Waiting on review',
      latestComment: null,
      doneMeans: null,
      prUrls: ['https://github.com/acme/api/pull/91'],
      issueKey: 'APP-103',
      issueUrl: null,
      dispatchIds: [],
      automationIds: ['auto-1'],
      itemQuestion: null,
      questionIds: [],
      scheduledFor: null,
      chatId: null,
      workspaceId: null,
      terminalId: null,
      updatedAt: NOW - 15 * 60_000,
      stalled: false,
      stallMinutes: 0,
      stallReason: null
    }
  ],
  questions: [],
  agents: [
    {
      id: 'agent-1',
      workspaceId: 'ws-2',
      workspaceName: 'slot-2',
      branch: 'dev/app-104',
      terminalId: 't-2',
      sessionId: 'sess-2',
      agent: 'claude',
      title: 'APP-104 lead',
      state: 'working',
      stateStartedAt: NOW - 4 * 60_000,
      stageComment: 'Running tests',
      lastMessage: 'Checking edge cases',
      prUrl: null,
      issueKey: 'APP-104',
      issueUrl: 'https://linear.app/acme/issue/APP-104',
      totalTokens: 12_400,
      stalled: false,
      stallMinutes: 0
    }
  ],
  slots: {
    configured: true,
    running: 3,
    held: 3,
    free: 3,
    maxSlots: 6,
    rows: [
      { slot: 's1', status: 'running', holder: 'alice', task: 'APP-101', issueKey: 'APP-101', issueUrl: 'https://linear.app/acme/issue/APP-101', running: true, held: true, reserved: false },
      { slot: 's2', status: 'running', holder: 'base', task: 'shared', issueKey: null, issueUrl: null, running: true, held: true, reserved: true }
    ],
    error: null
  },
  automations: [
    {
      id: 'auto-1',
      name: 'Weekday EOD digest',
      agent: 'claude',
      kind: 'schedule',
      trigger: null,
      schedule: '0 18 * * 1-5',
      timezone: 'Europe/Madrid',
      enabled: true,
      nextRunAt: NOW + 60 * 60_000,
      lastRunAt: NOW - 24 * 60 * 60_000,
      deadlineAt: null
    }
  ],
  warnings: [],
  settings: { botFilter: 'Coordinator', stallThresholdMinutes: 25, maxSlots: 6, issueUrlTemplate: 'https://linear.app/acme/issue/{key}', includeWorkerQuestions: false }
}

let view: TestPanel | undefined
afterEach(async () => {
  await view?.unmount()
  view = undefined
})

test('renders empty state when no items or agents exist', async () => {
  const emptySnap: HudSnapshot = {
    ...sampleSnapshot,
    summary: { needsYou: 0, inProgress: 0, waiting: 0, queued: 0, scheduled: 0, working: 0, blockedAgents: 0, agentsNeedingInput: 0, stalled: 0, slotsRunning: 0, maxSlots: 0 },
    items: [],
    agents: [],
    slots: { configured: false, running: 0, held: 0, free: 0, maxSlots: 0, rows: [], error: null },
    automations: []
  }
  const host = mockHost({ requests: { 'hud.snapshot': () => emptySnap } })
  view = await mount(panel, { host })
  assert.ok(view.find({ text: 'All clear · no open work' }))
  assert.ok(view.find({ label: 'No open tasks' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
})

test('renders attention-first tasks, filters with recovery, cross-tab stall banner, and actions', async () => {
  const focused: unknown[] = []
  const host = mockHost({
    requests: {
      'hud.snapshot': () => sampleSnapshot,
      'hud.refresh': () => sampleSnapshot,
      'hud.focus': (input: unknown) => {
        focused.push(input)
        return { ok: true }
      }
    }
  })
  view = await mount(panel, { host })

  // Top attention banner, task KPIs, separate Agents row, and live verdict are rendered cleanly.
  assert.ok(view.find({ text: '1 stalled (35m) · 1 waiting on you' }))
  assert.ok(view.find({ text: 'Active tasks' }))
  assert.ok(view.find({ text: '1 working' }))
  assert.ok(view.find({ text: 'Review' }))
  assert.ok(view.find({ text: 'Needs attention (2)' }))
  assert.ok(view.find({ text: 'APP-101 Fix retry backoff' }))
  // Waiting group starts collapsed while Needs attention items are present.
  assert.equal(view.find({ text: 'APP-103 Refactor cache keys' }), null)

  await view.type({ label: 'Filter tasks' }, 'schema')
  assert.ok(view.find({ text: 'APP-102 Approve API schema' }))
  // APP-101 task row is filtered out (only the global AttentionBanner subtitle remains).
  assert.equal(view.find({ text: 'No active agent seen for 35m' }), null)

  await view.type({ label: 'Filter tasks' }, 'no-such-task', { replace: true })
  assert.ok(view.find({ label: 'No matching tasks' }))
  await view.press({ text: 'Clear filters' })
  assert.ok(view.find({ text: 'APP-101 Fix retry backoff' }))

  await view.press({ type: 'Button', text: 'Input' })
  assert.ok(view.find({ text: 'APP-102 Approve API schema' }))
  assert.equal(view.find({ text: 'APP-103 Refactor cache keys' }), null)
  // Clicking the active chip resets back to All.
  await view.press({ type: 'Button', text: 'Input' })

  await view.press({ text: 'APP-101' })
  assert.equal(host.callsOf('shell.openExternal').length, 1)
  assert.deepEqual(host.callsOf('shell.openExternal')[0], { url: 'https://linear.app/acme/issue/APP-101' })

  await view.press({ text: 'PR' })
  assert.equal(host.callsOf('shell.openExternal').length, 2)

  await view.press({ text: 'Jump' })
  assert.equal(focused.length, 1)

  // Moving to Agents displays filter chips and agent cards.
  await view.select({ label: 'HUD sections' }, 'fleet')
  assert.ok(view.find({ text: 'APP-104 lead' }))
  await view.press({ type: 'Button', text: 'Working' })
  assert.ok(view.find({ text: 'APP-104 lead' }))
  await view.press({ type: 'Button', text: 'Working' })
  await view.press({ text: 'APP-104' })
  assert.equal(host.callsOf('shell.openExternal').length, 3)

  await view.select({ label: 'HUD sections' }, 'slots')
  assert.ok(view.find({ text: '3 of 6 running' }))
  assert.ok(view.find({ text: 'Slot 1 · running' }))
  await view.press({ type: 'Button', text: 'APP-101' })
  assert.equal(host.callsOf('shell.openExternal').length, 4)

  await view.select({ label: 'HUD sections' }, 'automations')
  assert.ok(view.find({ text: '1 enabled · 0 paused' }))
  assert.ok(view.find({ text: 'Weekday EOD digest' }))
  assert.ok(view.find({ text: '0 18 * * 1-5' }))

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
})

test('separates queued and scheduled work, answers questions, and lists PR watchers', async () => {
  const answers: unknown[] = []
  const openedChats: unknown[] = []
  const snap: HudSnapshot = {
    ...sampleSnapshot,
    summary: { ...sampleSnapshot.summary, queued: 1, scheduled: 1 },
    items: [
      ...sampleSnapshot.items.map((item) =>
        item.id === '2'
          ? {
              ...item,
              chatId: 'chat-2',
              questionIds: ['msg-1'],
              itemQuestion: {
                context: 'Normalize the mixed-language scorecard in place while preserving the existing English twin. The draft translates the judge prompt, schema keys, and enum values while keeping IDs and weights unchanged. It also uploads the English HTML page and verifies the resulting hash. Full implementation notes are available in the collapsed context.',
                prompts: [
                  {
                    prompt: 'Approve the production update?',
                    options: [
                      { label: 'Normalize in place', recommended: true },
                      { label: 'Hold for review', recommended: false }
                    ]
                  },
                  {
                    prompt: 'Handle the linked program?',
                    options: [
                      { label: 'Leave untouched', recommended: true },
                      { label: 'Draft fixes', recommended: false }
                    ]
                  }
                ]
              }
            }
          : item
      ),
      {
        ...sampleSnapshot.items[2],
        id: '4',
        title: 'APP-105 Queue migration cleanup',
        status: 'planned',
        automationIds: [],
        scheduledFor: null
      },
      {
        ...sampleSnapshot.items[2],
        id: '5',
        title: 'APP-106 Rotate secrets after release',
        status: 'waiting',
        scheduledFor: NOW + 2 * 60 * 60_000
      }
    ],
    questions: [
      {
        id: 'msg-1',
        sender: 'ctx_abc123',
        subject: 'Question',
        body: `Approve the APP-102 rollout?\n\n${'Detailed implementation notes. '.repeat(12)}`,
        options: ['Approve', 'Hold'],
        runId: 'run-1',
        taskId: 'task-1',
        dispatchId: 'ctx_abc123',
        itemId: 'Coordinator:2',
        createdAt: NOW - 60_000
      }
    ],
    automations: [
      sampleSnapshot.automations[0],
      {
        ...sampleSnapshot.automations[0],
        id: 'watch-1',
        name: 'PR acme/api#88',
        agent: 'antigravity',
        kind: 'watcher',
        trigger: 'ci finished · review',
        schedule: null,
        nextRunAt: null,
        lastRunAt: null,
        deadlineAt: NOW + 60 * 60_000
      },
      {
        ...sampleSnapshot.automations[0],
        id: 'auto-2',
        name: 'Fallback lint check',
        agent: 'opencode',
        kind: 'schedule',
        schedule: '0 8 * * *'
      },
      {
        ...sampleSnapshot.automations[0],
        id: 'auto-3',
        name: 'Codex type audit',
        agent: 'codex',
        kind: 'schedule',
        schedule: '0 9 * * *'
      },
      {
        ...sampleSnapshot.automations[0],
        id: 'auto-4',
        name: 'Custom API runner',
        agent: 'api-bot',
        kind: 'schedule',
        schedule: '0 10 * * *'
      }
    ]
  }
  const host = mockHost({
    requests: {
      'hud.snapshot': () => snap,
      'hud.refresh': () => snap,
      'hud.answer': (input: unknown) => {
        answers.push(input)
        return { ok: true }
      },
      'hud.openChat': (input: unknown) => {
        openedChats.push(input)
        return { ok: true }
      }
    }
  })
  view = await mount(panel, { host })
  await view.select({ label: 'HUD sections' }, 'items')
  assert.ok(view.find({ label: 'Queued (1)' }))
  assert.ok(view.find({ label: 'Scheduled (1)' }))
  assert.ok(view.find({ label: 'Full context' }))
  assert.ok(view.find({ label: 'Read full question' }))
  assert.ok(view.find({ text: 'Approve the production update?' }))
  assert.ok(view.find({ text: 'Normalize in place (recommended)' }))
  await view.type({ label: 'Answer this worker' }, 'Approved; deploy it')
  await view.press({ text: 'Send answer' })
  assert.deepEqual(answers, [{ questionId: 'msg-1', body: 'Approved; deploy it', runId: 'run-1' }])

  await view.press({ text: 'Open chat' })
  assert.deepEqual(openedChats, [{ bot: 'Coordinator', chatId: 'chat-2' }])

  await view.select({ label: 'HUD sections' }, 'watchers')
  assert.ok(view.find({ text: '1 enabled · 0 paused' }))
  assert.ok(view.find({ text: 'PR acme/api#88' }))
  assert.ok(view.findAll({ type: 'Image' }).some((el) => el.props.alt === 'Antigravity' && el.props.src === 'assets/antigravity.png'))
  assert.ok(view.find({ text: 'ci finished' }))
  assert.ok(view.find({ text: 'review' }))
  await view.select({ label: 'HUD sections' }, 'automations')
  assert.ok(view.find({ text: 'Weekday EOD digest' }))
  assert.ok(view.findAll({ type: 'Image' }).some((el) => el.props.alt === 'Claude' && el.props.src === 'assets/claude.png'))
  assert.ok(view.findAll({ type: 'Image' }).some((el) => el.props.alt === 'OpenCode' && el.props.src === 'assets/opencode.png'))
  assert.ok(view.findAll({ type: 'Image' }).some((el) => el.props.alt === 'Codex' && el.props.src === 'assets/codex.png'))
  assert.ok(view.find({ text: 'api-bot' }))
  assert.ok(view.find({ text: '0 18 * * 1-5' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
})

test('offers retry when initial snapshot fails', async () => {
  let attempts = 0
  const host = mockHost({
    requests: {
      'hud.snapshot': () => {
        attempts += 1
        throw hostError('unavailable', 'Worker restarting')
      },
      'hud.refresh': () => {
        attempts += 1
        return sampleSnapshot
      }
    }
  })
  view = await mount(panel, { host })
  assert.ok(view.find({ label: 'Could not load status' }))
  await view.press({ text: 'Retry' })
  assert.equal(attempts, 2)
  assert.ok(view.find({ text: 'APP-101 Fix retry backoff' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
})
