import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { CommandRunner } from './cli'
import { createWorkerController } from './worker'
import * as workerMain from './worker'

const NOW = 1_700_010_000_000
const MIN = 60_000

function fakeRunner(responses: Record<string, { ok: boolean; stdout: string; error?: string }>): CommandRunner {
  return async (file, args) => {
    const key = args.length > 0 ? `${file} ${args.join(' ')}` : file
    for (const [pattern, res] of Object.entries(responses)) {
      if (key.includes(pattern)) {
        return { ok: res.ok, stdout: res.stdout, error: res.error ?? null }
      }
    }
    return { ok: false, stdout: '', error: `unmatched command: ${key}` }
  }
}

test('worker module activates cleanly and exposes handlers without refusals', async () => {
  const host = mockHost({
    settings: {
      botFilter: 'Coordinator',
      pollIntervalSeconds: 60,
      stallThresholdMinutes: 25,
      notifyOnStall: true,
      notifyOnNeedsYou: true,
      slotCommand: '',
      slotWorkingDir: '',
      maxSlots: 0,
      issueUrlTemplate: ''
    },
    results: {
      'workspace.list': { workspaces: [], truncated: false },
      'agents.list': { agents: [] },
      'automation.list': { automations: [], truncated: false },
      'agent.listSessions': { sessions: [], truncated: false },
      'statusBar.update': { ok: true }
    }
  })
  const worker = await mountWorker(workerMain, { host })
  const snap = await worker.request('hud.snapshot')
  assert.ok(snap.updatedAt > 0)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('controller merges bot items, slots, stall notifications, and live agent events', async () => {
  const posted: Array<{ event: string; payload: unknown }> = []
  const statusCalls: unknown[] = []
  const notifyCalls: unknown[] = []
  const focusCalls: unknown[] = []
  const slotCalls: Array<{ cwd?: string; timeoutMs?: number }> = []
  const replyCalls: Array<{ file: string; args: readonly string[] }> = []
  const storage = new Map<string, unknown>()
  const requestHandlers = new Map<string, (input: unknown, ctx: unknown) => Promise<unknown>>()
  const eventHandlers = new Map<string, (payload: unknown) => void>()

  const mockOrca = {
    api: { major: 1, minor: 10 },
    grantedCapabilities: [],
    log: () => {},
    storage: {
      get: async (key: string) => storage.get(key) ?? null,
      set: async (key: string, value: unknown) => {
        storage.set(key, value)
      },
      delete: async (key: string) => {
        storage.delete(key)
      },
      keys: async () => [...storage.keys()],
      onDidChange: () => ({ dispose() {} })
    },
    settings: {
      get: async () => ({
        botFilter: 'Coordinator',
        pollIntervalSeconds: 60,
        stallThresholdMinutes: 25,
        notifyOnStall: true,
        notifyOnNeedsYou: true,
        includeWorkerQuestions: true,
        slotCommand: 'slots-cli status',
        slotWorkingDir: '/tmp/slots',
        maxSlots: 4,
        issueUrlTemplate: 'https://linear.app/acme/issue/{key}'
      }),
      set: async () => {},
      onDidChange: () => ({ dispose() {} })
    },
    secrets: {
      get: async () => null,
      set: async () => {},
      delete: async () => {}
    },
    commands: {
      register: () => ({ dispose() {} })
    },
    events: {
      on: (event: string, handler: (payload: unknown) => void) => {
        eventHandlers.set(event, handler)
        return { dispose() {} }
      }
    },
    hooks: {
      on: () => ({ dispose() {} })
    },
    panels: {
      handle: (name: string, handler: (input: unknown, ctx: unknown) => Promise<unknown>) => {
        requestHandlers.set(name, handler)
        return { dispose() {} }
      },
      post: (event: string, payload: unknown) => {
        posted.push({ event, payload })
      }
    },
    host: {
      has: () => true,
      call: async (method: string, params?: unknown) => {
        if (method === 'workspace.list') {
          return {
            workspaces: [{ id: 'ws-1', kind: 'worktree', name: 'slot-1', path: '/tmp/s1', branch: 'dev/app-1', hostId: 'local' }],
            truncated: false
          }
        }
        if (method === 'agents.list') return { agents: [] }
        if (method === 'automation.list') return { automations: [], truncated: false }
        if (method === 'agent.listSessions') return { sessions: [], truncated: false }
        if (method === 'statusBar.update') {
          statusCalls.push(params)
          return { ok: true }
        }
        if (method === 'notifications.show') {
          notifyCalls.push(params)
          return { delivered: true }
        }
        if (method === 'terminal.focus') {
          focusCalls.push(params)
          return { focused: true }
        }
        if (method === 'workspace.open') return { opened: true }
        return { ok: true }
      }
    }
  } as unknown as Parameters<typeof createWorkerController>[0]

  const baseRunner = fakeRunner({
    'bot item list': {
      ok: true,
      stdout: JSON.stringify({
        ok: true,
        result: {
          items: [
            {
              number: 1,
              title: 'APP-1 Fix login timeout',
              status: 'in-progress',
              updatedAt: NOW - 40 * MIN,
              links: ['https://github.com/acme/app/pull/42', 'dispatch:d-1']
            },
            {
              number: 2,
              title: 'APP-2 Choose migration order',
              status: 'needs-you',
              note: 'Approve approach?',
              issueUrl: 'https://linear.app/acme/issue/APP-2/explicit-slug',
              updatedAt: NOW - 5 * MIN
            }
          ]
        }
      })
    },
    'worktree ps': {
      ok: true,
      stdout: JSON.stringify({
        ok: true,
        result: {
          worktrees: [
            { id: 'ws-1', displayName: 'slot-1', branch: 'dev/app-1', comment: 'Debugging', agents: [{ dispatchId: 'dispatch:d-1' }] }
          ]
        }
      })
    },
    'agent list': { ok: true, stdout: JSON.stringify({ ok: true, result: [] }) },
    'bot item show': {
      ok: true,
      stdout: JSON.stringify({
        ok: true,
        result: {
          item: { question: null },
          events: [
            {
              kind: 'commented',
              data: {
                ask: {
                  context: 'Choose the APP-2 rollout mode.',
                  questions: [{ prompt: 'Approve APP-2?', options: [{ label: 'Approve' }, { label: 'Hold' }], recommended: 0 }]
                }
              }
            }
          ]
        }
      })
    },
    'automations list': {
      ok: true,
      stdout: JSON.stringify({
        ok: true,
        result: {
          automations: [
            { id: 'auto-1', name: 'Weekday sweep', agentId: 'claude', rrule: '30 9 * * 1-5', enabled: true, nextRunAt: NOW + 60 * MIN },
            { id: 'watch-1', name: 'PR acme/app#42', agentId: 'antigravity', enabled: true, once: { by: NOW + 2 * 60 * MIN }, on: [{ source: 'github', event: 'ci_finished' }] }
          ]
        }
      })
    },
    'orchestration inbox': {
      ok: true,
      stdout: JSON.stringify({
        ok: true,
        result: {
          messages: [
            {
              id: 'msg-1',
              type: 'question',
              question_status: 'pending',
              from_handle: 'dispatch:d-2',
              to_handle: 'run:run-1',
              run_id: 'run-1',
              subject: 'Question',
              body: 'Approve APP-2?',
              payload: JSON.stringify({ taskId: 'task-2', dispatchId: 'd-2', options: ['Approve'] }),
              created_at: '2023-11-14T22:13:20Z'
            }
          ]
        }
      })
    },
    'orchestration reply': {
      ok: true,
      stdout: JSON.stringify({ ok: true, result: { message: { id: 'msg-1' } } })
    },
    'slots-cli status': {
      ok: true,
      stdout: 'SLOT  STATUS   HOLDER  TASK\ns1    running  alice   APP-1\ns2    stopped  -       -'
    }
  })
  const runner: CommandRunner = async (file, args, options) => {
    if (file === 'slots-cli') slotCalls.push({ cwd: options?.cwd, timeoutMs: options?.timeoutMs })
    if (args[0] === 'orchestration' && args[1] === 'reply') replyCalls.push({ file, args })
    return baseRunner(file, args, options)
  }

  const controller = createWorkerController(mockOrca, {
    runner,
    cliPath: 'orca-test',
    now: () => NOW,
    enablePolling: false
  })

  const first = await controller.refresh()
  assert.equal(first.summary.stalled, 1)
  assert.equal(first.summary.needsYou, 1)
  assert.equal(first.summary.slotsRunning, 1)
  assert.equal(first.items[0].workspaceId, 'ws-1')
  assert.equal(first.items[0].issueKey, 'APP-1')
  assert.equal(first.items[0].issueUrl, 'https://linear.app/acme/issue/APP-1')
  assert.equal(first.items[1].issueUrl, 'https://linear.app/acme/issue/APP-2/explicit-slug')
  assert.equal(first.slots.rows[0].issueKey, 'APP-1')
  assert.equal(first.slots.rows[0].issueUrl, 'https://linear.app/acme/issue/APP-1')
  assert.deepEqual(slotCalls, [{ cwd: '/tmp/slots', timeoutMs: 30_000 }])
  assert.equal(first.questions[0].itemId, 'Coordinator:2')
  assert.deepEqual(first.items[1].questionIds, ['msg-1'])
  assert.equal(first.items[1].itemQuestion?.context, 'Choose the APP-2 rollout mode.')
  assert.equal(first.items[1].itemQuestion?.prompts[0].options[0].recommended, true)
  assert.equal(first.automations[0].kind, 'schedule')
  assert.equal(first.automations[1].kind, 'watcher')
  assert.equal(first.automations[1].deadlineAt, NOW + 2 * 60 * MIN)
  assert.equal(notifyCalls.length, 2)

  const answerHandler = requestHandlers.get('hud.answer')
  assert.ok(answerHandler)
  const answerRes = await answerHandler!({ questionId: 'msg-1', body: 'Approve', runId: 'run-1' }, {})
  assert.deepEqual(answerRes, { ok: true })
  assert.deepEqual(replyCalls, [
    {
      file: 'orca-test',
      args: ['orchestration', 'reply', '--id', 'msg-1', '--body', 'Approve', '--run', 'run-1', '--from', 'plugin:orchestrator-hud', '--json']
    }
  ])

  // Second refresh must deduplicate existing stall/needs-you alerts.
  await controller.refresh()
  assert.equal(notifyCalls.length, 2)

  // A working agent status event clears the stall immediately.
  eventHandlers.get('agent.status.changed')?.({
    workspaceId: 'ws-1',
    paneKey: 'p1',
    terminalId: 't-1',
    title: 'APP-1 lead',
    state: 'working',
    receivedAt: NOW
  })
  assert.equal(controller.getSnapshot().summary.stalled, 0)
  assert.equal(controller.getSnapshot().summary.working, 1)
  assert.equal(controller.getSnapshot().agents[0].issueUrl, 'https://linear.app/acme/issue/APP-1')

  const focusHandler = requestHandlers.get('hud.focus')
  assert.ok(focusHandler)
  const focusRes = await focusHandler!({ workspaceId: 'ws-1', terminalId: 't-1' }, {})
  assert.deepEqual(focusRes, { ok: true })
  assert.equal(focusCalls.length, 1)
  assert.ok(statusCalls.length > 0)
  assert.ok(posted.length > 0)

  controller.dispose()
})

test('defaults to Dispatcher-only Needs input and ignores internal worker questions and blocked agents', async () => {
  let inboxCalled = false
  const notifyCalls: unknown[] = []
  const statusCalls: Array<{ tone?: string }> = []
  const mockOrca = {
    api: { major: 1, minor: 10 },
    grantedCapabilities: [],
    log: () => {},
    storage: {
      get: async () => null,
      set: async () => {},
      delete: async () => {},
      keys: async () => [],
      onDidChange: () => ({ dispose() {} })
    },
    settings: {
      get: async () => ({
        botFilter: 'Dispatcher',
        pollIntervalSeconds: 60,
        stallThresholdMinutes: 25,
        notifyOnStall: true,
        notifyOnNeedsYou: true,
        slotCommand: '',
        slotWorkingDir: '',
        maxSlots: 0,
        issueUrlTemplate: ''
      }),
      set: async () => {},
      onDidChange: () => ({ dispose() {} })
    },
    secrets: { get: async () => null, set: async () => {}, delete: async () => {} },
    commands: { register: () => ({ dispose() {} }) },
    events: { on: () => ({ dispose() {} }) },
    hooks: { on: () => ({ dispose() {} }) },
    panels: { handle: () => ({ dispose() {} }), post: () => {} },
    host: {
      has: () => true,
      call: async (method: string, params?: unknown) => {
        if (method === 'workspace.list') return { workspaces: [], truncated: false }
        if (method === 'agents.list') return { agents: [] }
        if (method === 'automation.list') return { automations: [], truncated: false }
        if (method === 'agent.listSessions') return { sessions: [], truncated: false }
        if (method === 'notifications.show') {
          notifyCalls.push(params)
          return { delivered: true }
        }
        if (method === 'statusBar.update') {
          statusCalls.push(params as { tone?: string })
          return { ok: true }
        }
        return { ok: true }
      }
    }
  } as unknown as Parameters<typeof createWorkerController>[0]

  const baseRunner = fakeRunner({
    'bot item list': {
      ok: true,
      stdout: JSON.stringify({
        ok: true,
        result: {
          items: [{ number: 1, title: 'APP-1 Active ticket', status: 'in-progress', updatedAt: NOW - 2 * MIN }]
        }
      })
    },
    'worktree ps': { ok: true, stdout: JSON.stringify({ ok: true, result: { worktrees: [] } }) },
    'agent list': {
      ok: true,
      stdout: JSON.stringify({
        ok: true,
        result: {
          agents: [{ orcaSessionId: 's-1', title: 'APP-1 lead', agent: 'claude', state: 'blocked', updatedAt: NOW - MIN }]
        }
      })
    },
    'automations list': { ok: true, stdout: JSON.stringify({ ok: true, result: { automations: [] } }) },
    'orchestration inbox': {
      ok: true,
      stdout: JSON.stringify({
        ok: true,
        result: {
          messages: [
            { id: 'msg-internal', type: 'question', question_status: 'pending', subject: 'Lead ask', body: 'Routine check' }
          ]
        }
      })
    }
  })

  const runner: CommandRunner = async (file, args, options) => {
    if (args[0] === 'orchestration' && args[1] === 'inbox') inboxCalled = true
    return baseRunner(file, args, options)
  }

  const controller = createWorkerController(mockOrca, {
    runner,
    cliPath: 'orca-test',
    now: () => NOW,
    enablePolling: false
  })
  const snap = await controller.refresh()
  assert.equal(inboxCalled, false)
  assert.deepEqual(snap.questions, [])
  assert.deepEqual(snap.items[0].questionIds, [])
  assert.equal(snap.summary.needsYou, 0)
  assert.equal(snap.summary.inProgress, 1)
  assert.equal(snap.settings.includeWorkerQuestions, false)
  assert.equal(notifyCalls.length, 0)
  assert.equal(statusCalls[statusCalls.length - 1]?.tone, 'success')
  controller.dispose()
})

test('deduplicates agents across CLI, host API, and workspace status without collapsing parallel workers', async () => {
  const mockOrca = {
    api: { major: 1, minor: 10 },
    grantedCapabilities: [],
    log: () => {},
    storage: {
      get: async () => null,
      set: async () => {},
      delete: async () => {},
      keys: async () => [],
      onDidChange: () => ({ dispose() {} })
    },
    settings: {
      get: async () => ({
        botFilter: 'Dispatcher',
        pollIntervalSeconds: 60,
        stallThresholdMinutes: 25,
        notifyOnStall: false,
        notifyOnNeedsYou: false,
        slotCommand: '',
        slotWorkingDir: '',
        maxSlots: 0,
        issueUrlTemplate: ''
      }),
      set: async () => {},
      onDidChange: () => ({ dispose() {} })
    },
    secrets: { get: async () => null, set: async () => {}, delete: async () => {} },
    commands: { register: () => ({ dispose() {} }) },
    events: { on: () => ({ dispose() {} }) },
    hooks: { on: () => ({ dispose() {} }) },
    panels: { handle: () => ({ dispose() {} }), post: () => {} },
    host: {
      has: () => true,
      call: async (method: string) => {
        if (method === 'workspace.list') {
          return {
            workspaces: [
              {
                id: 'ws-1',
                kind: 'worktree',
                name: 'slot-1',
                path: '/tmp/s1',
                branch: 'dev/app-1',
                hostId: 'local',
                status: { state: 'working', lastActivityAt: NOW - MIN }
              }
            ],
            truncated: false
          }
        }
        if (method === 'agents.list') {
          return {
            agents: [
              {
                terminalId: 't-1',
                agent: 'claude',
                title: 'APP-1 lead',
                state: 'working',
                stateStartedAt: NOW - 2 * MIN
              }
            ]
          }
        }
        if (method === 'automation.list') return { automations: [], truncated: false }
        if (method === 'agent.listSessions') return { sessions: [], truncated: false }
        return { ok: true }
      }
    }
  } as unknown as Parameters<typeof createWorkerController>[0]

  const runner = fakeRunner({
    'bot item list': { ok: true, stdout: JSON.stringify({ ok: true, result: { items: [] } }) },
    'worktree ps': { ok: true, stdout: JSON.stringify({ ok: true, result: { worktrees: [] } }) },
    'agent list': {
      ok: true,
      stdout: JSON.stringify({
        ok: true,
        result: {
          agents: [
            {
              orcaSessionId: 'sess-1',
              terminalId: 't-1',
              workspace: 'slot-1',
              branch: 'dev/app-1',
              agent: 'claude',
              title: 'APP-1 lead',
              state: 'working',
              updatedAt: NOW - 2 * MIN
            },
            {
              orcaSessionId: 'sess-2',
              terminalId: 't-2',
              workspace: 'slot-1',
              branch: 'dev/app-1',
              agent: 'antigravity',
              title: 'APP-1 worker A',
              state: 'working',
              updatedAt: NOW - MIN
            }
          ]
        }
      })
    },
    'automations list': { ok: true, stdout: JSON.stringify({ ok: true, result: { automations: [] } }) }
  })

  const controller = createWorkerController(mockOrca, {
    runner,
    cliPath: 'orca-test',
    now: () => NOW,
    enablePolling: false
  })
  const snap = await controller.refresh()
  assert.equal(snap.agents.length, 2)
  assert.equal(snap.summary.working, 2)
  controller.dispose()
})
