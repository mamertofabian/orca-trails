import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { Session } from './protocol'
import { register } from './worker'

const rows: Session[] = ['root', 'branch', 'other'].map((id) => ({
  id,
  title: id,
  project: id === 'other' ? 'Film' : 'App',
  workspace: 'main',
  workspaceId: id,
  agent: 'codex',
  state: 'done',
  last: 'Private reply',
  updatedAt: 1,
}))
async function start(host = mockHost(), sessions = rows) {
  const worker = await mountWorker(
    { default: (orca) => register(orca, async () => ({ sessions, warnings: [] })) },
    { host },
  )
  const data = await worker.request('trails.list')
  return { worker, data }
}
test('a project return point survives child visits, forks, other projects and reload', async () => {
  const host = mockHost()
  const { worker } = await start(host)
  await worker.request('trails.edit', { action: 'star', id: 'root' })
  await worker.request('trails.edit', { action: 'resume', id: 'root' })
  await worker.request('trails.edit', {
    action: 'annotate',
    id: 'root',
    note: ' Review audio after tests ',
    tags: [' #demo ', 'Demo', 'Audio', ''],
  })
  await worker.request('trails.edit', { action: 'merge', parent: 'root', id: 'branch' })
  await worker.request('trails.edit', { action: 'visit', id: 'branch' })
  await worker.request('trails.edit', { action: 'resume', id: 'other' })
  await worker.request('trails.edit', { action: 'visit', id: 'other' })
  await worker.deactivate()
  const { worker: next, data } = await start(host)
  assert.deepEqual(data.trail.marks?.root, {
    star: true,
    resume: true,
    note: 'Review audio after tests',
    tags: ['demo', 'Audio'],
  })
  assert.equal(data.trail.marks?.other.resume, true)
  const moved = await next.request('trails.edit', { action: 'resume', id: 'branch' })
  assert.equal(moved.marks?.root.resume, undefined)
  assert.equal(moved.marks?.root.star, true)
  assert.equal(moved.marks?.other.resume, true)
  assert.equal(moved.marks?.branch.resume, true)
  assert.ok(!JSON.stringify(host.data().storage).includes('Private reply'))
  await next.deactivate()
})

test('notes alone retain a reference, remain private while hidden and can be cleared', async () => {
  const host = mockHost()
  const { worker } = await start(host)
  await worker.request('trails.edit', {
    action: 'annotate',
    id: 'root',
    tags: [],
    note: 'Local note',
  })
  await worker.request('trails.project', { project: 'App', hidden: true })
  const hidden = await worker.request('trails.list', { preferCache: true })
  assert.ok(!JSON.stringify(hidden).includes('Local note'))
  await worker.request('trails.edit', { action: 'star', id: 'other' })
  await worker.deactivate()
  const { worker: next } = await start(host, [])
  await next.request('trails.project', { project: 'App', hidden: false })
  const shown = await next.request('trails.list')
  assert.equal(shown.trail.marks?.root.note, 'Local note')
  assert.ok(shown.sessions.some((s) => s.id === 'root' && s.archived))
  await assert.rejects(
    next.request('trails.edit', {
      action: 'annotate',
      id: 'root',
      note: 'x'.repeat(4001),
      tags: [],
    }),
  )
  const clean = await next.request('trails.edit', {
    action: 'annotate',
    id: 'root',
    tags: [],
    note: '',
  })
  assert.ok(!clean.marks?.root)
  await next.deactivate()
})

test('annotations follow a verified history ID into its live chat and back', async () => {
  const host = mockHost()
  const { worker } = await start(host)
  await worker.request('trails.edit', {
    action: 'annotate',
    id: 'root',
    tags: ['review'],
    note: 'Next step',
  })
  await worker.deactivate()
  const live = await start(host, [{ ...rows[0], id: 'orca:one', mergedId: 'root' }])
  assert.equal(live.data.trail.marks?.['orca:one'].note, 'Next step')
  await live.worker.request('trails.edit', { action: 'star', id: 'orca:one' })
  await live.worker.deactivate()
  const restored = await start(host)
  assert.deepEqual(restored.data.trail.marks?.root, {
    note: 'Next step',
    tags: ['review'],
    star: true,
  })
  await restored.worker.deactivate()
})
test('a hidden provider return point cannot be silently replaced, and unassigned sessions do not share a project', async () => {
  const { worker } = await start(mockHost(), [
    rows[0],
    { ...rows[1], agent: 'claude' },
    { ...rows[2], project: 'No project' },
  ])
  await worker.request('trails.edit', { action: 'resume', id: 'branch' })
  await worker.request('trails.tool', { agent: 'claude', hidden: true })
  await assert.rejects(worker.request('trails.edit', { action: 'resume', id: 'root' }), /hidden/)
  await assert.rejects(worker.request('trails.edit', { action: 'resume', id: 'other' }), /project/)
  await worker.request('trails.tool', { agent: 'claude', hidden: false })
  assert.equal((await worker.request('trails.list')).trail.marks?.branch.resume, true)
  await worker.deactivate()
})
test('observed pane changes send only the visit, excluding private notes', async () => {
  let tick!: () => Promise<void>
  let current = 'root'
  const worker = await mountWorker(
    {
      default: (orca) => {
        const observe = register(orca, async () => ({ sessions: rows, warnings: [] }))
        tick = () => observe(async () => current)
      },
    },
    { host: mockHost() },
  )
  await worker.request('trails.list')
  await worker.request('trails.edit', {
    action: 'annotate',
    id: 'root',
    note: 'Private text',
    tags: [],
  })
  await tick()
  current = 'other'
  await tick()
  const event = worker.posts.find((p) => p.event === 'trails.observed')
  assert.ok(event)
  assert.ok(!JSON.stringify(event).includes('Private text'))
  await worker.deactivate()
})
test('two named responses in one project survive a later visit and can be renamed or removed independently', async () => {
  const host = mockHost()
  const { worker } = await start(host)
  for (const itemId of ['review', 'tangent'])
    await worker.request('trails.edit', { action: 'bookmark', id: 'root', itemId, name: itemId })
  await worker.request('trails.edit', {
    action: 'bookmark',
    id: 'root',
    itemId: 'review',
    name: 'Continue production',
  })
  await worker.request('trails.edit', { action: 'visit', id: 'branch' })
  await worker.deactivate()
  const restored = await start(host, [])
  const marks = restored.data.trail.marks?.root.bookmarks!
  assert.deepEqual(
    marks.map((m) => m.name),
    ['Continue production', 'tangent'],
  )
  const updated = await restored.worker.request('trails.edit', {
    action: 'forget',
    id: 'root',
    itemId: 'tangent',
  })
  assert.deepEqual(
    updated.marks!.root.bookmarks!.map((m) => m.itemId),
    ['review'],
  )
  assert.ok(!JSON.stringify(host.data().storage).includes('Private reply'))
  await restored.worker.deactivate()
})
test('bookmarked chat keeps its verified journal identity when only archive metadata is loaded', async () => {
  const host = mockHost()
  const history = { ...rows[0], state: 'history' as const, nativeId: 'provider' }
  const first = await start(host, [
    { ...history, id: 'orca:live', orcaId: 'live', mergedId: 'root', state: 'done' },
  ])
  await first.worker.request('trails.edit', {
    action: 'bookmark',
    id: 'orca:live',
    itemId: 'item',
    name: 'Story',
  })
  await first.worker.deactivate()
  for (let n = 0; n < 2; n++) {
    const next = await start(host, [history])
    assert.equal(next.data.sessions[0].orcaId, 'live')
    assert.equal(next.data.trail.marks?.root.bookmarks?.[0].name, 'Story')
    await next.worker.request('trails.edit', { id: 'root', action: 'visit' })
    await next.worker.deactivate()
  }
})
