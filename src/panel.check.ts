import { defineCheck, hostError } from 'orca/testing'
import type { HudSnapshot } from './protocol'

const NOW = 1_700_020_000_000

const emptySnapshot: HudSnapshot = {
  updatedAt: NOW,
  summary: {
    needsYou: 0,
    inProgress: 0,
    waiting: 0,
    queued: 0,
    scheduled: 0,
    working: 0,
    blockedAgents: 0,
    agentsNeedingInput: 0,
    stalled: 0,
    slotsRunning: 0,
    maxSlots: 0
  },
  items: [],
  questions: [],
  agents: [],
  slots: { configured: false, running: 0, held: 0, free: 0, maxSlots: 0, rows: [], error: null },
  automations: [],
  warnings: [],
  settings: { botFilter: '', stallThresholdMinutes: 25, maxSlots: 0, issueUrlTemplate: '', includeWorkerQuestions: false }
}

const busySnapshot: HudSnapshot = {
  updatedAt: NOW,
  summary: {
    needsYou: 1,
    inProgress: 1,
    waiting: 1,
    queued: 0,
    scheduled: 0,
    working: 2,
    blockedAgents: 0,
    agentsNeedingInput: 0,
    stalled: 0,
    slotsRunning: 3,
    maxSlots: 6
  },
  items: [
    {
      id: '1',
      bot: 'Coordinator',
      title: 'APP-12 Add cache metrics',
      status: 'in-progress',
      note: 'Implementing tests',
      latestComment: null,
      doneMeans: 'Merged',
      prUrls: [],
      issueKey: 'APP-12',
      issueUrl: 'https://linear.app/acme/issue/APP-12',
      dispatchIds: ['d-1'],
      automationIds: [],
      itemQuestion: null,
      questionIds: [],
      scheduledFor: null,
      chatId: null,
      workspaceId: 'ws-1',
      terminalId: 't-1',
      updatedAt: NOW - 4 * 60_000,
      stalled: false,
      stallMinutes: 0,
      stallReason: null
    },
    {
      id: '2',
      bot: 'Coordinator',
      title: 'APP-14 Confirm rollout flag name',
      status: 'needs-you',
      note: 'Use enable_v2_cache?',
      latestComment: null,
      doneMeans: null,
      prUrls: [],
      issueKey: 'APP-14',
      issueUrl: 'https://linear.app/acme/issue/APP-14',
      dispatchIds: [],
      automationIds: [],
      itemQuestion: null,
      questionIds: [],
      scheduledFor: null,
      chatId: null,
      workspaceId: null,
      terminalId: null,
      updatedAt: NOW - 8 * 60_000,
      stalled: false,
      stallMinutes: 0,
      stallReason: null
    },
    {
      id: '3',
      bot: 'Coordinator',
      title: 'APP-15 Clean up unused export',
      status: 'waiting',
      note: 'Waiting on review',
      latestComment: null,
      doneMeans: null,
      prUrls: ['https://github.com/acme/api/pull/45'],
      issueKey: 'APP-15',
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
      id: 'a-1',
      workspaceId: 'ws-1',
      workspaceName: 'slot-1',
      branch: 'dev/app-12',
      terminalId: 't-1',
      sessionId: 's-1',
      agent: 'claude',
      title: 'APP-12 lead',
      state: 'working',
      stateStartedAt: NOW - 4 * 60_000,
      stageComment: 'Running unit tests',
      lastMessage: 'Checking cache hit path',
      prUrl: null,
      issueKey: 'APP-12',
      issueUrl: 'https://linear.app/acme/issue/APP-12',
      totalTokens: 18_500,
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
      { slot: 's1', status: 'running', holder: 'alice', task: 'APP-12', issueKey: 'APP-12', issueUrl: 'https://linear.app/acme/issue/APP-12', running: true, held: true, reserved: false },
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

const stalledSnapshot: HudSnapshot = {
  ...busySnapshot,
  summary: { ...busySnapshot.summary, stalled: 1 },
  items: [
    {
      ...busySnapshot.items[0],
      stalled: true,
      stallMinutes: 35,
      stallReason: 'No active agent seen for 35m'
    },
    busySnapshot.items[1],
    busySnapshot.items[2]
  ]
}

export default defineCheck({
  empty: {
    requests: {
      'hud.snapshot': () => emptySnapshot,
      'hud.refresh': () => emptySnapshot
    }
  },
  busy: {
    requests: {
      'hud.snapshot': () => busySnapshot,
      'hud.refresh': () => busySnapshot
    }
  },
  stalled: {
    requests: {
      'hud.snapshot': () => stalledSnapshot,
      'hud.refresh': () => stalledSnapshot
    }
  },
  agents: {
    persisted: { plugin: { activeTab: 'fleet' } },
    requests: {
      'hud.snapshot': () => busySnapshot,
      'hud.refresh': () => busySnapshot
    }
  },
  slots: {
    persisted: { plugin: { activeTab: 'slots' } },
    requests: {
      'hud.snapshot': () => busySnapshot,
      'hud.refresh': () => busySnapshot
    }
  },
  watchers: {
    persisted: { plugin: { activeTab: 'watchers' } },
    requests: {
      'hud.snapshot': () => ({
        ...busySnapshot,
        automations: [
          ...busySnapshot.automations,
          {
            ...busySnapshot.automations[0],
            id: 'watch-1',
            name: 'PR acme/api#45',
            kind: 'watcher',
            trigger: 'ci finished · review',
            schedule: null,
            nextRunAt: null,
            lastRunAt: null,
            deadlineAt: NOW + 2 * 60 * 60_000
          }
        ]
      }),
      'hud.refresh': () => busySnapshot
    }
  },
  questions: {
    requests: {
      'hud.snapshot': () => ({
        ...busySnapshot,
        summary: { ...busySnapshot.summary, needsYou: 2 },
        items: [
          busySnapshot.items[0],
          {
            ...busySnapshot.items[1],
            chatId: 'chat-2',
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
          },
          busySnapshot.items[2]
        ],
        questions: [
          {
            id: 'msg-1',
            sender: 'ctx_abc123',
            subject: 'Question',
            body: `Approve the rollout?\n\n${'Detailed implementation notes. '.repeat(12)}`,
            options: ['Approve', 'Hold'],
            runId: 'run-1',
            taskId: 'task-1',
            dispatchId: 'ctx_abc123',
            itemId: null,
            createdAt: NOW - 60_000
          }
        ]
      }),
      'hud.refresh': () => busySnapshot
    }
  },
  hostError: {
    requests: {
      'hud.snapshot': () => {
        throw hostError('unavailable', 'Worker temporarily unavailable')
      }
    }
  }
})
