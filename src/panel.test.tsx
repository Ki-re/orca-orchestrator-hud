import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import * as panel from './panel'
import type { HudSnapshot } from './protocol'

const NOW = 1_700_020_000_000

const sampleSnapshot: HudSnapshot = {
  updatedAt: NOW,
  summary: {
    needsYou: 1,
    inProgress: 1,
    waiting: 1,
    working: 1,
    blockedAgents: 0,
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
      workspaceId: null,
      terminalId: null,
      updatedAt: NOW - 15 * 60_000,
      stalled: false,
      stallMinutes: 0,
      stallReason: null
    }
  ],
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
      schedule: '0 18 * * 1-5',
      timezone: 'Europe/Madrid',
      enabled: true,
      nextRunAt: NOW + 60 * 60_000,
      lastRunAt: NOW - 24 * 60 * 60_000
    }
  ],
  warnings: [],
  settings: { botFilter: 'Coordinator', stallThresholdMinutes: 25, maxSlots: 6, issueUrlTemplate: 'https://linear.app/acme/issue/{key}' }
}

let view: TestPanel | undefined
afterEach(async () => {
  await view?.unmount()
  view = undefined
})

test('renders empty state when no items or agents exist', async () => {
  const emptySnap: HudSnapshot = {
    ...sampleSnapshot,
    summary: { needsYou: 0, inProgress: 0, waiting: 0, working: 0, blockedAgents: 0, stalled: 0, slotsRunning: 0, maxSlots: 0 },
    items: [],
    agents: [],
    slots: { configured: false, running: 0, held: 0, free: 0, maxSlots: 0, rows: [], error: null },
    automations: []
  }
  const host = mockHost({ requests: { 'hud.snapshot': () => emptySnap } })
  view = await mount(panel, { host })
  assert.ok(view.find({ label: 'No open bot items' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
})

test('renders stalled callout, filters items, switches tabs, and triggers jump/PR actions', async () => {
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

  assert.ok(view.find({ text: /1 stalled/ }))
  assert.ok(view.find({ text: 'APP-101 Fix retry backoff' }))

  await view.type({ label: 'Filter items' }, 'schema')
  assert.ok(view.find({ text: 'APP-102 Approve API schema' }))
  assert.equal(view.find({ text: 'APP-103 Refactor cache keys' }), null)

  await view.type({ label: 'Filter items' }, '', { replace: true })
  await view.press({ text: 'APP-101' })
  assert.equal(host.callsOf('shell.openExternal').length, 1)
  assert.deepEqual(host.callsOf('shell.openExternal')[0], { url: 'https://linear.app/acme/issue/APP-101' })

  await view.press({ text: 'PR' })
  assert.equal(host.callsOf('shell.openExternal').length, 2)

  await view.press({ text: 'Jump' })
  assert.equal(focused.length, 1)

  await view.select({ label: 'HUD sections' }, 'fleet')
  assert.ok(view.find({ text: 'APP-104 lead' }))
  await view.press({ text: 'APP-104' })
  assert.equal(host.callsOf('shell.openExternal').length, 3)

  await view.select({ label: 'HUD sections' }, 'slots')
  assert.ok(view.find({ text: /3\/6 running/ }))
  await view.press({ text: 's1: APP-101' })
  assert.equal(host.callsOf('shell.openExternal').length, 4)

  await view.select({ label: 'HUD sections' }, 'automations')
  assert.deepEqual(view.rowsOf({ label: 'Automations' }), ['auto-1'])

  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.refusals, [])
})
