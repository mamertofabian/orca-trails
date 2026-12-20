import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { launchRelated } from './related'
import type { Session } from './protocol'

const parent: Session = {
  id: 'orca:parent',
  nativeId: 'provider-private',
  title: 'Private title',
  workspaceId: 'identity:wt2:local:one',
  project: 'Video',
  workspace: 'dev',
  state: 'done',
  agent: 'codex',
  last: 'Private reply',
  updatedAt: 1,
}

async function fixture(
  run: (args: string[]) => Promise<string>,
  hostId = 'local',
  approved = true,
) {
  const host = mockHost({
    capabilities: approved ? ['agent:launch', 'workspace:read'] : ['workspace:read'],
    results: {
      'workspace.list': {
        workspaces: [
          {
            id: parent.workspaceId,
            kind: 'worktree',
            name: 'dev',
            branch: 'dev',
            path: '/work/video',
            hostId,
          },
        ],
        truncated: false,
      },
    },
  })
  return mountWorker(
    {
      default(orca) {
        orca.panels.handle('newChat', () => launchRelated(orca, parent, run))
      },
    },
    { host },
  )
}

test('related chat opens empty with the same workspace and provider and uses discovery ID', async () => {
  const calls: string[][] = []
  const worker = await fixture(async (args) => {
    calls.push(args)
    return JSON.stringify({
      ok: true,
      result: { outcome: { kind: 'structured', sessionId: 'child' } },
    })
  })
  const child = (await worker.request('newChat')) as Session
  assert.deepEqual(calls, [
    [
      'agent',
      'launch',
      '--agent',
      'codex',
      '--worktree',
      parent.workspaceId,
      '--surface',
      'chat',
      '--focus',
      '--environment',
      'local',
      '--json',
    ],
  ])
  assert.equal(child.id, 'orca:child')
  assert.equal(child.nativeId, undefined)
  assert.equal(child.last, '')
  assert.equal(child.workspaceId, parent.workspaceId)
  assert.equal(child.branch, 'dev')
  await worker.deactivate()
})
test('related chat does not run a CLI command for remote or unapproved launches', async () => {
  let calls = 0
  for (const worker of [
    await fixture(async () => {
      calls++
      return ''
    }, 'ssh:one'),
    await fixture(
      async () => {
        calls++
        return ''
      },
      'local',
      false,
    ),
  ]) {
    await assert.rejects(worker.request('newChat'))
    await worker.deactivate()
  }
  assert.equal(calls, 0)
})
test('a terminal fallback or a lost reply never creates a speculative edge or retries', async () => {
  let calls = 0
  const worker = await fixture(async () => {
    calls++
    if (calls === 1)
      return JSON.stringify({
        ok: true,
        result: { outcome: { kind: 'terminal', handle: 'temporary' } },
      })
    throw Error('timeout')
  })
  await assert.rejects(worker.request('newChat'), /terminal/)
  await assert.rejects(worker.request('newChat'), /Check/)
  assert.equal(calls, 2)
  await worker.deactivate()
})
