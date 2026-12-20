import { assert, test, mockHost, mountWorker } from 'orca/testing'
import { register } from './worker'
import type { Session } from './protocol'
const row: Session = {
  id: 'orca:1',
  title: 'Original prompt',
  agent: 'codex',
  project: 'Demo',
  workspaceId: 'w',
  workspace: 'main',
  state: 'done',
  last: 'Reply content',
  updatedAt: 1,
  canRename: true,
}
test('automatic titles cache per response, re-evaluate changed content, sync only by choice', async () => {
  let calls = 0
  let last = row.last
  const host = mockHost()
  const synced: string[] = []
  const launch = async () => {
    const worker = await mountWorker(
      {
        default: (orca) =>
          register(
            orca,
            async () => ({ sessions: [{ ...row, last }], warnings: [] }),
            undefined,
            undefined,
            {
              generate: async () => 'Alias ' + ++calls,
              sync: async (_, title) => {
                synced.push(title)
              },
            },
          ),
      },
      { host },
    )
    await worker.request('trails.list')
    await worker.request('trails.naming', { enabled: true })
    await worker.request('trails.batch')
    return worker
  }
  const first = await launch()
  assert.equal((await first.request('trails.list')).sessions[0].title, 'Alias 1')
  assert.ok(!JSON.stringify(host.data().storage).includes(row.last))
  await first.deactivate()
  const second = await launch()
  assert.equal(calls, 1)
  last = 'Different response'
  await second.request('trails.list')
  await second.request('trails.batch')
  assert.equal(calls, 2)
  assert.deepEqual(synced, [])
  await second.request('trails.title', { id: row.id, action: 'manual', title: 'Mine' })
  last = 'Yet another reply'
  await second.request('trails.list')
  await second.request('trails.batch')
  await second.request('trails.title', { id: row.id, action: 'sync', title: 'Mine' })
  assert.deepEqual(synced, ['Mine'])
  assert.equal(calls, 2)
  await second.deactivate()
})
test('manual title on an unmapped chat overrides prior history alias and survives closure', async () => {
  const history = { ...row, id: 'history', state: 'history' as const }
  let sessions: Session[] = [history]
  const worker = await mountWorker(
    {
      default: (orca) =>
        register(orca, async () => ({ sessions, warnings: [] }), undefined, undefined, {
          generate: async () => 'Generated',
          sync: async () => {},
        }),
    },
    { host: mockHost() },
  )
  await worker.request('trails.list')
  await worker.request('trails.title', { id: 'history', action: 'generate' })
  sessions = [row]
  await worker.request('trails.list')
  await worker.request('trails.title', { id: row.id, action: 'manual', title: 'Mine' })
  sessions = [{ ...row, mergedId: 'history' }]
  assert.equal((await worker.request('trails.list')).sessions[0].title, 'Mine')
  sessions = [history]
  assert.equal((await worker.request('trails.list')).sessions[0].title, 'Mine')
  await worker.deactivate()
})
test('late model results cannot overwrite manual changes', async () => {
  let resolve!: (value: string) => void
  const answer = new Promise<string>((done) => {
    resolve = done
  })
  let started!: () => void
  const ready = new Promise<void>((done) => {
    started = done
  })
  const worker = await mountWorker(
    {
      default: (orca) =>
        register(orca, async () => ({ sessions: [row], warnings: [] }), undefined, undefined, {
          generate: async () => {
            started()
            return answer
          },
          sync: async () => {},
        }),
    },
    { host: mockHost() },
  )
  await worker.request('trails.list')
  await worker.request('trails.naming', { enabled: true })
  const active = worker.request('trails.batch')
  await ready
  await worker.request('trails.title', { action: 'manual', id: row.id, title: 'My label' })
  resolve('Old automatic label')
  await active
  const next = await worker.request('trails.list')
  assert.equal(next.sessions[0].title, 'My label')
  assert.equal(next.naming?.remaining, 0)
  await worker.deactivate()
})
