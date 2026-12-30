import { assert, test } from 'orca/testing'
import {
  extractIssueKey,
  extractIssueUrl,
  normalizeAgentState,
  normalizeItemStatus,
  parseAgentList,
  parseBotItems,
  parseBotList,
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
  assert.equal(normalizeAgentState('permission'), 'blocked')
  assert.equal(normalizeAgentState('waiting'), 'waiting')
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
          }
        ]
      }
    },
    'Dispatcher'
  )

  assert.equal(items.length, 1)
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
          pr: { url: 'https://github.com/acme/api/pull/101' },
          agents: [{ dispatchId: 'dispatch:ctx_abc123', lastSaid: 'Unit tests green' }]
        }
      ]
    }
  })
  assert.equal(hints.length, 1)
  assert.equal(hints[0].comment, 'Testing locally')
  assert.equal(hints[0].prUrl, 'https://github.com/acme/api/pull/101')
  assert.deepEqual(hints[0].dispatchIds, ['ctx_abc123'])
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
      { project: 'dev-stack-2', state: 'down', owner: '', branch: '', ram_mb: 0 }
    ]),
    4
  )
  assert.equal(fromJson.running, 1)
  assert.equal(fromJson.held, 1)
  assert.equal(fromJson.free, 3)
  assert.equal(fromJson.rows[0].task, 'main')
  assert.equal(fromJson.rows[1].slot, 'dev-stack-2')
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
