import { assert, test } from 'orca/testing'
import {
  extractIssueKey,
  extractIssueUrl,
  normalizeAgentState,
  normalizeItemStatus,
  parseAgentList,
  parseAutomations,
  parseBotItemQuestion,
  parseBotItems,
  parseBotList,
  parsePendingQuestions,
  parseSlotOutput,
  parseWorktreePs,
  resolveIssueUrl
} from './parsers'

test('parses bot lists from Orca envelopes', () => {
  assert.deepEqual(
    parseBotList({ ok: true, result: { bots: [{ name: 'Coordinator' }, { id: 'Triage' }, 'Helper'] } }),
    ['Coordinator', 'Triage', 'Helper']
  )
  assert.deepEqual(parseBotList({ bots: [] }), [])
})

test('normalizes item statuses and agent states', () => {
  assert.equal(normalizeItemStatus('needs_you'), 'needs-you')
  assert.equal(normalizeItemStatus('Needs You'), 'needs-you')
  assert.equal(normalizeItemStatus('in_progress'), 'in-progress')
  assert.equal(normalizeItemStatus('waiting'), 'waiting')
  assert.equal(normalizeItemStatus('completed'), 'done')
  assert.equal(normalizeItemStatus('cancelled'), 'canceled')
  assert.equal(normalizeAgentState('running'), 'working')
  assert.equal(normalizeAgentState('permission'), 'needs-input')
  assert.equal(normalizeAgentState('blocked'), 'blocked')
  assert.equal(normalizeAgentState('waiting'), 'waiting')
  assert.equal(normalizeAgentState('scheduled_for_later'), 'scheduled')
  assert.equal(normalizeAgentState('finished'), 'done')
})

test('parses bot items with PR, dispatch, automation links, and comments', () => {
  const items = parseBotItems(
    {
      ok: true,
      result: {
        items: [
          {
            number: 12,
            title: 'APP-42 Add rate limiter',
            status: 'waiting',
            note: 'Waiting on review; automation:auto-7 wakes me',
            links: [
              'https://github.com/acme/api/pull/101',
              'https://linear.app/acme/issue/APP-42/add-rate-limiter',
              'pr:acme/web#55',
              'dispatch:ctx_abc123'
            ],
            comments: [{ text: 'PR opened and CI running', createdAt: 1700000000 }]
          },
          {
            number: 13,
            title: 'APP-43 Choose rollout mode',
            status: 'needs_you',
            wait: { text: 'Choose the rollout mode' },
            question: { text: 'Use staged or full rollout?' },
            chat: { id: 'chat-9' },
            snoozedUntil: 1700000100000,
            links: [
              { kind: 'dispatch', ref: 'ctx_def456', latest: 'ctx_def_latest' },
              { kind: 'automation', ref: 'auto-9' }
            ]
          }
        ]
      }
    },
    'Dispatcher'
  )

  assert.equal(items.length, 2)
  assert.equal(items[0].id, '12')
  assert.equal(items[0].bot, 'Dispatcher')
  assert.equal(items[0].status, 'waiting')
  assert.deepEqual(items[0].prUrls, [
    'https://github.com/acme/api/pull/101',
    'https://github.com/acme/web/pull/55'
  ])
  assert.equal(items[0].issueKey, 'APP-42')
  assert.equal(items[0].issueUrl, 'https://linear.app/acme/issue/APP-42/add-rate-limiter')
  assert.deepEqual(items[0].dispatchIds, ['ctx_abc123'])
  assert.deepEqual(items[0].automationIds, ['auto-7'])
  assert.equal(items[0].latestComment, 'PR opened and CI running')
  assert.equal(items[0].updatedAt, 1700000000 * 1000)
  assert.equal(items[1].note, 'Choose the rollout mode')
  assert.equal(items[1].chatId, 'chat-9')
  assert.equal(items[1].scheduledFor, 1700000100000)
  assert.deepEqual(items[1].dispatchIds, ['ctx_def456', 'ctx_def_latest'])
  assert.deepEqual(items[1].automationIds, ['auto-9'])
})

test('parses structured bot-item questions from item history', () => {
  const question = parseBotItemQuestion({
    ok: true,
    result: {
      item: { question: null },
      events: [
        {
          kind: 'commented',
          data: {
            ask: {
              context: 'Normalize the mixed-language scorecard in place while preserving the English twin.',
              questions: [
                {
                  prompt: 'Approve the production update?',
                  options: [
                    { label: 'Normalize in place', detail: 'Keeps existing IDs intact' },
                    { label: 'Archive the original' },
                    { label: 'Hold off for review' }
                  ],
                  recommended: 0
                },
                {
                  prompt: 'Handle the linked program?',
                  options: ['Leave untouched | No follow-up changes', 'Draft fixes'],
                  recommended: 0
                }
              ]
            }
          }
        }
      ]
    }
  })
  assert.ok(question)
  assert.equal(question.context, 'Normalize the mixed-language scorecard in place while preserving the English twin.')
  assert.equal(question.prompts.length, 2)
  assert.equal(question.prompts[0].options[0].label, 'Normalize in place')
  assert.equal(question.prompts[0].options[0].detail, 'Keeps existing IDs intact')
  assert.equal(question.prompts[0].options[0].recommended, true)
  assert.equal(question.prompts[0].options[1].recommended, false)
  assert.equal(question.prompts[1].options[0].label, 'Leave untouched')
  assert.equal(question.prompts[1].options[0].detail, 'No follow-up changes')
  assert.equal(question.prompts[1].options[0].recommended, true)

  const shadowed = parseBotItemQuestion({
    ok: true,
    result: {
      item: { question: { text: 'Choose rollout mode?' } },
      events: [
        {
          data: {
            ask: {
              context: 'Rollout context',
              questions: [{ prompt: 'Rollout mode?', recommended: 0, options: ['Soft warn | Log first', 'Hard block'] }]
            }
          }
        }
      ]
    }
  })
  assert.equal(shadowed?.prompts.length, 1)
  assert.equal(shadowed?.prompts[0].options.length, 2)
  assert.equal(shadowed?.prompts[0].options[0].detail, 'Log first')

  const flat = parseBotItemQuestion({
    ok: true,
    result: {
      item: {
        question: { prompt: 'Proceed?', recommended: 1, options: ['Hold', 'Ship | Deploy to staging'] }
      }
    }
  })
  assert.equal(flat?.prompts.length, 1)
  assert.equal(flat?.prompts[0].options[1].recommended, true)
  assert.equal(flat?.prompts[0].options[1].detail, 'Deploy to staging')
})

test('separates PR watchers from recurring and one-time schedules', () => {
  const automations = parseAutomations({
    ok: true,
    result: {
      automations: [
        {
          id: 'watch-1',
          name: 'PR acme/api#88',
          agentId: 'antigravity',
          enabled: true,
          once: { by: 1700000300000 },
          on: [
            { source: 'github', event: 'ci_finished' },
            { source: 'github', event: 'review' },
            { source: 'github', event: 'pr_merged' },
            { source: 'github', event: 'comment' }
          ]
        },
        {
          id: 'schedule-1',
          name: 'Weekday sweep',
          agentId: 'claude',
          rrule: '30 9 * * 1-5',
          enabled: true,
          nextRunAt: 1700000200000
        },
        {
          id: 'retry-1',
          name: 'One-time retry',
          agentId: 'claude',
          once: { by: 1700000400000 },
          enabled: false
        }
      ]
    }
  })
  assert.equal(automations[0].kind, 'watcher')
  assert.equal(automations[0].trigger, 'ci finished · review · pr merged +1')
  assert.equal(automations[0].deadlineAt, 1700000300000)
  assert.equal(automations[1].kind, 'schedule')
  assert.equal(automations[1].schedule, '30 9 * * 1-5')
  assert.equal(automations[2].kind, 'schedule')
  assert.equal(automations[2].schedule, 'Once')
  assert.equal(automations[2].deadlineAt, 1700000400000)
})

test('parses pending orchestration questions with reply metadata', () => {
  const questions = parsePendingQuestions({
    ok: true,
    result: {
      messages: [
        {
          id: 'msg-1',
          type: 'question',
          question_status: 'pending',
          from_handle: 'dispatch:ctx_question',
          to_handle: 'run:run_owner',
          run_id: 'run_owner',
          subject: 'Question',
          body: 'Approve the rollout?',
          payload: JSON.stringify({ taskId: 'task-1', dispatchId: 'ctx_question', options: ['Approve', 'Hold'] }),
          created_at: '2026-01-01T00:00:00Z'
        },
        { id: 'msg-2', type: 'question', question_status: 'answered', body: 'Already answered' }
      ]
    }
  })
  assert.equal(questions.length, 1)
  assert.equal(questions[0].id, 'msg-1')
  assert.equal(questions[0].sender, 'ctx_question')
  assert.equal(questions[0].runId, 'run_owner')
  assert.equal(questions[0].taskId, 'task-1')
  assert.equal(questions[0].dispatchId, 'ctx_question')
  assert.deepEqual(questions[0].options, ['Approve', 'Hold'])
  assert.equal(questions[0].createdAt, Date.parse('2026-01-01T00:00:00Z'))
})

test('parses worktree ps hints and agent list records', () => {
  const hints = parseWorktreePs({
    ok: true,
    result: {
      worktrees: [
        {
          id: 'ws-1',
          displayName: 'app-42',
          branch: 'dev/app-42',
          comment: 'Testing locally',
          linkedPR: { url: 'https://github.com/acme/api/pull/101' },
          linkedLinearIssue: 'https://linear.app/acme/issue/APP-42/add-rate-limiter',
          agents: [{ dispatchId: 'dispatch:ctx_abc123', prompt: 'Need approval', lastSaid: 'Unit tests green' }]
        }
      ]
    }
  })
  assert.equal(hints.length, 1)
  assert.equal(hints[0].comment, 'Testing locally')
  assert.equal(hints[0].prUrl, 'https://github.com/acme/api/pull/101')
  assert.equal(hints[0].issueUrl, 'https://linear.app/acme/issue/APP-42/add-rate-limiter')
  assert.deepEqual(hints[0].dispatchIds, ['ctx_abc123'])
  assert.equal(hints[0].lastAsked, 'Need approval')
  assert.equal(hints[0].lastSaid, 'Unit tests green')

  const agents = parseAgentList([
    {
      orcaSessionId: 'sess-1',
      worktreeId: 'ws-1',
      workspace: 'app-42',
      agent: 'claude',
      state: 'working',
      title: 'APP-42 lead',
      lastAssistantMessage: 'Running checks',
      updatedAt: 1700001000000
    }
  ])
  assert.equal(agents.length, 1)
  assert.equal(agents[0].state, 'working')
  assert.equal(agents[0].lastMessage, 'Running checks')
})

test('parses slot output from both JSON and table formats', () => {
  const fromTable = parseSlotOutput(
    [
      'SLOT   STATUS    HOLDER     TASK',
      's1     running   alice      APP-10',
      's2     running   base       shared',
      's3     stopped   bob        APP-11',
      's4     stopped   -          -'
    ].join('\n'),
    6
  )
  assert.equal(fromTable.configured, true)
  assert.equal(fromTable.running, 2)
  assert.equal(fromTable.held, 2)
  assert.equal(fromTable.free, 3)
  assert.equal(fromTable.rows[0].issueKey, 'APP-10')
  assert.equal(fromTable.rows[1].reserved, true)

  const fromJson = parseSlotOutput(
    JSON.stringify([
      { slot: 's1', state: 'up', owner: 'ci', branch: 'main' },
      { project: 'dev-stack-2', state: 'down', owner: '', branch: '', ram_mb: 0, base: true }
    ]),
    4
  )
  assert.equal(fromJson.running, 1)
  assert.equal(fromJson.held, 1)
  assert.equal(fromJson.free, 2)
  assert.equal(fromJson.rows[0].task, 'main')
  assert.equal(fromJson.rows[1].slot, 'dev-stack-2')
  assert.equal(fromJson.rows[1].reserved, true)

  const ramTable = parseSlotOutput('stack  state  RAM  idle  holder\ndev-stack  running  2.5G  free  /tmp/dev', 9)
  assert.match(ramTable.error ?? '', /JSON output/)
  assert.equal(ramTable.running, 0)
})

test('extracts issue URLs, keys, and expands URL templates safely', () => {
  assert.equal(
    extractIssueUrl('Tracked at https://linear.app/acme/issue/ENG-9/fix-login now'),
    'https://linear.app/acme/issue/ENG-9/fix-login'
  )
  assert.equal(
    extractIssueUrl('See https://acme.atlassian.net/browse/PROJ-123'),
    'https://acme.atlassian.net/browse/PROJ-123'
  )
  assert.equal(
    extractIssueUrl('Issue https://github.com/acme/api/issues/77'),
    'https://github.com/acme/api/issues/77'
  )
  assert.equal(
    extractIssueUrl('Issue https://gitlab.com/acme/api/-/issues/88'),
    'https://gitlab.com/acme/api/-/issues/88'
  )
  assert.equal(extractIssueKey('dev/app-42-fix', 'slot-1'), 'APP-42')
  assert.equal(extractIssueKey('https://github.com/acme/api/issues/77'), '#77')
  assert.equal(
    resolveIssueUrl(
      'https://linear.app/acme/issue/APP-42/explicit',
      'APP-42',
      'https://linear.app/other/issue/{key}'
    ),
    'https://linear.app/acme/issue/APP-42/explicit'
  )
  assert.equal(
    resolveIssueUrl(null, 'APP-42', 'https://linear.app/acme/issue/{key}'),
    'https://linear.app/acme/issue/APP-42'
  )
  assert.equal(resolveIssueUrl(null, 'APP-42', 'javascript:alert({key})'), null)
  assert.equal(resolveIssueUrl(null, '#77', 'https://linear.app/acme/issue/{key}'), null)
})
