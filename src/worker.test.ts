import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { Session } from './protocol'
import { register } from './worker'

const sessions: Session[] = ['a', 'b'].map((id) => ({
  id,
  title: id,
  project: id,
  workspace: 'main',
  workspaceId: 'space-' + id,
  agent: 'codex',
  state: 'working',
  updatedAt: 1,
  last: '',
  nativeId: 'native-' + id,
}))

async function start(host = mockHost()) {
  const worker = await mountWorker(
    {
      default: (orca) => register(orca, async () => ({ sessions, warnings: [] })),
    },
    { host },
  )
  const snapshot = await worker.request('trails.list')
  return { worker, snapshot }
}

test('links, pins and visits persist across worker restarts', async () => {
  const host = mockHost()
  const { worker } = await start(host)
  await worker.request('trails.edit', { action: 'link', id: 'b', parent: 'a' })
  await worker.request('trails.edit', { action: 'pin', id: 'a' })
  const saved = await worker.request('trails.edit', { action: 'visit', id: 'b' })
  assert.deepEqual(saved.links, [{ parent: 'a', child: 'b' }])
  assert.deepEqual(saved.pins, ['a'])
  assert.equal(saved.visits[0]?.id, 'b')
  await worker.deactivate()

  const restarted = await start(host)
  assert.deepEqual(restarted.snapshot.trail, saved)
  assert.deepEqual(host.refusals, [])
  await restarted.worker.deactivate()
})

test('rejects cycles and unknown sessions without changing saved links', async () => {
  const { worker } = await start()
  const saved = await worker.request('trails.edit', { action: 'link', id: 'b', parent: 'a' })
  await assert.rejects(
    worker.request('trails.edit', { action: 'link', id: 'a', parent: 'b' }),
    /cycle/,
  )
  await assert.rejects(worker.request('trails.edit', { action: 'pin', id: 'unknown' }))
  await assert.rejects(
    worker.request('trails.edit', { action: 'link', id: 'b', parent: 'unknown' }),
  )
  assert.deepEqual((await worker.request('trails.list')).trail, saved)
  await worker.deactivate()
})

test('opens the chosen workspace without resuming or launching an agent', async () => {
  const host = mockHost({ results: { 'workspace.open': { opened: true } } })
  const { worker } = await start(host)
  await assert.rejects(worker.request('trails.open', { id: 'unknown' }))
  assert.equal((await worker.request('trails.open', { id: 'b' })).opened, true)
  assert.deepEqual(host.callsOf('workspace.open'), [{ workspaceId: 'space-b' }])
  assert.deepEqual(host.callsOf('agent.resume'), [])
  assert.deepEqual(host.callsOf('agent.launch'), [])
  assert.deepEqual(host.refusals, [])
  await worker.deactivate()
})
test('resumes a known history entry by its provider ID only on request', async () => {
  const host = mockHost({
    results: {
      'agent.resume': { terminalId: 'term', started: true },
      'terminal.focus': { focused: true },
    },
  })
  const worker = await mountWorker(
    {
      default: (orca) =>
        register(orca, async () => ({
          sessions: [{ ...sessions[0], state: 'history' }, sessions[1]],
          warnings: [],
        })),
    },
    { host },
  )
  await worker.request('trails.list')
  await assert.rejects(worker.request('trails.open', { id: 'b', resume: true }))
  await worker.request('trails.open', { id: 'a', resume: true })
  assert.deepEqual(host.callsOf('agent.resume'), [
    { workspaceId: 'space-a', agent: 'codex', sessionId: 'native-a' },
  ])
  assert.deepEqual(host.callsOf('terminal.focus'), [{ terminalId: 'term' }])
  await worker.deactivate()
})

test('a new related chat stays connected after it disappears from discovery', async () => {
  const host = mockHost()
  const { nativeId, ...base } = sessions[0]
  const child = { ...base, id: 'orca:new', last: 'private reply' }
  const worker = await mountWorker(
    {
      default: (orca) =>
        register(
          orca,
          async () => ({ sessions, warnings: [] }),
          async () => child,
        ),
    },
    { host },
  )
  await worker.request('trails.list')
  await worker.request('trails.related', { id: 'a' })
  const next = await worker.request('trails.list')
  assert.deepEqual(next.trail.links, [{ parent: 'a', child: 'orca:new' }])
  assert.equal(next.sessions.find((s) => s.id === child.id)?.archived, true)
  assert.ok(!JSON.stringify(host.data().storage).includes('private reply'))
  await worker.deactivate()
})

test('tool exclusion persists and hides live and saved session data without dropping connections on edits', async () => {
  const host = mockHost()
  const rows = [
    ...sessions,
    { ...sessions[0], id: 'meal', agent: 'Hermes' },
    { ...sessions[1], id: 'daily', agent: 'hermes', state: 'history' as const },
  ]
  const startWith = async (items: Session[]) =>
    mountWorker(
      { default: (orca) => register(orca, async () => ({ sessions: items, warnings: [] })) },
      { host },
    )
  const worker = await startWith(rows)
  await worker.request('trails.list')
  await worker.request('trails.edit', { action: 'pin', id: 'meal' })
  await worker.request('trails.edit', { action: 'visit', id: 'meal' })
  await worker.request('trails.edit', { action: 'link', id: 'a', parent: 'meal' })
  await worker.request('trails.tool', { agent: 'hermes', hidden: true })
  const filtered = await worker.request('trails.list')
  assert.deepEqual(
    filtered.sessions.map((s) => s.id),
    ['a', 'b'],
  )
  await assert.rejects(
    worker.request('trails.edit', { action: 'link', id: 'a', parent: 'b' }),
    /hidden/,
  )
  await assert.rejects(worker.request('trails.edit', { action: 'unlink', id: 'a' }), /hidden/)
  assert.deepEqual(filtered.trail, { links: [], pins: [], visits: [], hiddenParentChildren: ['a'] })
  await assert.rejects(worker.request('trails.open', { id: 'meal' }))
  await worker.deactivate()
  const next = await startWith(sessions)
  const saved = await next.request('trails.list')
  assert.deepEqual(saved.hiddenTools, ['hermes'])
  assert.deepEqual(saved.tools, ['codex', 'hermes'])
  const updated = await next.request('trails.edit', { action: 'pin', id: 'b' })
  assert.deepEqual(updated.pins, ['b'])
  await next.request('trails.tool', { agent: 'hermes', hidden: false })
  const restored = await next.request('trails.list')
  assert.deepEqual(restored.trail.pins, ['meal', 'b'])
  assert.deepEqual(restored.trail.links, [{ parent: 'meal', child: 'a' }])
  assert.equal(restored.trail.visits[0].id, 'meal')
  await next.deactivate()
})

test('project exclusions survive reload and preserve hidden pins and other tools', async () => {
  const host = mockHost()
  const { worker } = await start(host)
  await worker.request('trails.edit', { action: 'pin', id: 'a' })
  await worker.request('trails.project', { project: 'a', hidden: true })
  await worker.deactivate()
  const next = await start(host)
  assert.deepEqual(
    next.snapshot.sessions.map((s) => s.id),
    ['b'],
  )
  assert.deepEqual(next.snapshot.projects, ['a', 'b'])
  assert.deepEqual(next.snapshot.hiddenProjects, ['a'])
  assert.deepEqual(next.snapshot.trail.pins, [])
  await assert.rejects(
    next.worker.request('trails.title', { id: 'a', action: 'manual', title: 'X' }),
  )
  await next.worker.request('trails.project', { project: 'a', hidden: false })
  assert.deepEqual((await next.worker.request('trails.list')).trail.pins, ['a'])
  await next.worker.deactivate()
})

test('a matched chat inherits history pins and the manual alias without losing the original', async () => {
  const host = mockHost()
  const { worker } = await start(host)
  await worker.request('trails.edit', { action: 'pin', id: 'a' })
  await worker.request('trails.title', { id: 'a', action: 'manual', title: 'A custom name' })
  await worker.deactivate()
  const live = await mountWorker(
    {
      default: (orca) =>
        register(orca, async () => ({
          sessions: [{ ...sessions[0], id: 'orca:1', mergedId: 'a' }],
          warnings: [],
        })),
    },
    { host },
  )
  const snapshot = await live.request('trails.list')
  assert.equal(snapshot.sessions.length, 1)
  assert.deepEqual(snapshot.trail.pins, ['orca:1'])
  assert.equal(snapshot.sessions[0].title, 'A custom name')
  assert.equal(snapshot.sessions[0].originalTitle, 'a')
  await assert.rejects(live.request('trails.title', { id: 'orca:1', action: 'generate' }))
  await assert.rejects(live.request('trails.title', { id: 'orca:1', action: 'sync' }))
  await live.deactivate()
})

for (const cycle of [false, true]) {
  test(
    'identity conflict stays editable when a merge would create ' +
      (cycle ? 'a cycle' : 'two parents'),
    async () => {
      const live = { ...sessions[0], id: 'chat', mergedId: 'history' }
      const records = [...sessions, live, { ...sessions[0], id: 'history' }]
      const links = cycle
        ? [
            { parent: 'history', child: 'a' },
            { parent: 'a', child: 'chat' },
          ]
        : [
            { parent: 'b', child: 'history' },
            { parent: 'a', child: 'chat' },
          ]
      const host = mockHost({
        storage: { 'trail-v1': { records, trail: { links, pins: [], visits: [] } } },
      })
      const worker = await mountWorker(
        {
          default: (orca) =>
            register(orca, async () => ({ sessions: [...sessions, live], warnings: [] })),
        },
        { host },
      )
      const snapshot = await worker.request('trails.list')
      assert.equal(snapshot.sessions.length, 4)
      assert.deepEqual(snapshot.trail.links, links)
      assert.ok(snapshot.warnings.length)
      await worker.request('trails.edit', { action: 'unlink', id: 'chat' })
      assert.equal((await worker.request('trails.list')).sessions.length, 3)
      await worker.deactivate()
    },
  )
}

test('switches share discovery while pins, filters and titles remain current', async () => {
  let loads = 0
  const worker = await mountWorker(
    {
      default: (orca) =>
        register(orca, async () => {
          loads++
          return { sessions, warnings: [] }
        }),
    },
    { host: mockHost() },
  )
  const visit = () => worker.request('trails.list', { preferCache: true })
  await visit()
  await worker.request('trails.edit', { action: 'pin', id: 'a' })
  await worker.request('trails.project', { project: 'b', hidden: true })
  await worker.request('trails.title', { id: 'a', action: 'manual', title: 'Revised' })
  const current = await visit()
  assert.deepEqual(current.trail.pins, ['a'])
  assert.deepEqual(
    current.sessions.map((s) => s.title),
    ['Revised'],
  )
  assert.equal(loads, 1)
  await worker.request('trails.list')
  assert.equal(loads, 2)
  await worker.deactivate()
})
test('expired navigation snapshots request revalidation, refresh errors invalidate old data', async () => {
  let now = 0,
    loads = 0
  const worker = await mountWorker(
    {
      default: (orca) =>
        register(
          orca,
          async () => {
            if (++loads === 2) throw Error('offline')
            return { sessions, warnings: [] }
          },
          undefined,
          undefined,
          () => now,
        ),
    },
    { host: mockHost() },
  )
  const visit = () => worker.request('trails.list', { preferCache: true })
  await visit()
  now += 30001
  assert.equal((await visit()).revalidate, true)
  await assert.rejects(worker.request('trails.list'), /offline/)
  assert.ok(!(await visit()).revalidate)
  assert.equal(loads, 3)
  await worker.deactivate()
})
test('overlapping cold requests share one discovery', async () => {
  let loads = 0
  const worker = await mountWorker(
    {
      default: (orca) =>
        register(orca, async () => {
          loads++
          await new Promise((resolve) => setTimeout(resolve, 10))
          return { sessions, warnings: [] }
        }),
    },
    { host: mockHost() },
  )
  await Promise.all([
    worker.request('trails.list', { preferCache: true }),
    worker.request('trails.list', { preferCache: true }),
  ])
  assert.equal(loads, 1)
  await worker.deactivate()
})

test('an idle worker restart can resolve actions from a still-open tab without a manual reload', async () => {
  let loads = 0
  const host = mockHost({ results: { 'workspace.open': { opened: true } } })
  const worker = await mountWorker(
    {
      default: (orca) =>
        register(orca, async () => {
          loads++
          return { sessions, warnings: [] }
        }),
    },
    { host },
  )
  assert.equal((await worker.request('trails.open', { id: 'a' })).opened, true)
  await worker.request('trails.edit', { id: 'a', action: 'pin' })
  const next = await worker.request('trails.list', { preferCache: true })
  assert.deepEqual(next.trail.pins, ['a'])
  assert.equal(loads, 1)
  await worker.deactivate()
})

test('verified forks can be hidden independently from a second explicit parent', async () => {
  const rows = [...sessions, { ...sessions[0], id: 'child', forkParentId: 'a' }]
  const worker = await mountWorker(
    { default: (orca) => register(orca, async () => ({ sessions: rows, warnings: [] })) },
    { host: mockHost() },
  )
  const first = await worker.request('trails.list')
  assert.deepEqual(first.trail.links, [{ parent: 'a', child: 'child', fork: true }])
  const merged = await worker.request('trails.edit', { id: 'child', parent: 'b', action: 'merge' })
  assert.equal(merged.links.length, 2)
  await worker.request('trails.edit', { id: 'child', parent: 'a', action: 'unlink' })
  assert.deepEqual((await worker.request('trails.list')).trail.links, [
    { parent: 'b', child: 'child' },
  ])
  await worker.deactivate()
})

test('focus is available on first observation and reconnect, then clears on failure or exclusion', async () => {
  const live = sessions.map((s) => ({ ...s, paneKey: s.id + ':leaf' }))
  let tick!: (id: string | null) => Promise<void>
  const worker = await mountWorker({
    default(orca) {
      const observe = register(orca, async () => ({ sessions: live, warnings: [] }))
      tick = (id) => observe(async () => {
        if (id === 'error') throw Error('unavailable')
        return id
      })
    },
  }, { host: mockHost() })
  await worker.request('trails.list')
  const snapshot = () => worker.request('trails.list', { preferCache: true })
  await tick('a')
  await tick('a')
  assert.equal((await snapshot()).activeId, 'a')
  assert.deepEqual((await snapshot()).trail.visits, [])
  await tick('error')
  assert.equal((await snapshot()).activeId, null)
  await tick('a')
  await tick(null)
  await tick('b')
  await worker.request('trails.project', { project: 'b', hidden: true })
  assert.equal((await snapshot()).activeId, null)
  await tick('b')
  assert.deepEqual(
    worker.posts.filter((p) => p.event === 'trails.focus').map((p) => p.payload),
    ['a', null, 'a', null, 'b', null].map((id) => ({ id })),
  )
  await worker.deactivate()
})

test('failed discovery clears focus and invalidates an in-flight pane read', async () => {
  let offline = false
  let observe!: ReturnType<typeof register>
  const worker = await mountWorker(
    {
      default(orca) {
        observe = register(orca, async () => {
          if (offline) throw Error('offline')
          return { sessions: sessions.map((s) => ({ ...s, paneKey: s.id + ':leaf' })), warnings: [] }
        })
      },
    },
    { host: mockHost() },
  )
  await worker.request('trails.list')
  await observe(async () => 'a')
  let resolve!: (id: string) => void
  const reading = observe(() => new Promise<string>((done) => { resolve = done }))
  offline = true
  await assert.rejects(worker.request('trails.list'), /offline/)
  resolve('b')
  await reading
  assert.deepEqual(
    worker.posts.filter((p) => p.event === 'trails.focus').map((p) => p.payload),
    [{ id: 'a' }, { id: null }],
  )
  await worker.deactivate()
})

test('passive visits use verified pane changes and skip unknown, excluded and repeated panes', async () => {
  const host = mockHost()
  let selected: string | null = 'a'
  let tick!: () => Promise<void>
  const worker = await mountWorker(
    {
      default: (orca) => {
        const observe = register(orca, async () => ({ sessions, warnings: [] }))
        tick = () => observe(async (rows) => rows.find((s) => s.id === selected)?.id ?? null)
      },
    },
    { host },
  )
  await worker.request('trails.list')
  await tick()
  selected = 'b'
  await tick()
  await tick()
  await worker.request('trails.project', { project: 'a', hidden: true })
  selected = 'a'
  await tick()
  const result = await worker.request('trails.list', { preferCache: true })
  assert.deepEqual(
    result.trail.visits.map((v) => v.id),
    ['b'],
  )
  assert.equal(worker.posts.filter((p) => p.event === 'trails.observed').length, 1)
  await worker.deactivate()
})

test('a delayed superseded summary cannot discard a newer cursor in the same panel', async () => {
  let release!: () => void, start!: () => void
  const first = new Promise<void>((resolve) => {
    start = resolve
  })
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  async function* generate(s: Session) {
    if (s.id === 'a') {
      start()
      await gate
    }
    yield 'progress'
    return 'report for ' + s.id
  }
  const worker = await mountWorker(
    {
      default: (orca) =>
        register(
          orca,
          async () => ({ sessions: sessions.map(({ nativeId, ...s }) => s), warnings: [] }),
          undefined,
          undefined,
          undefined,
          generate,
        ),
    },
    { host: mockHost() },
  )
  await worker.request('trails.list')
  const old = worker.request('trails.summary', { id: 'a' })
  await first
  const current = await worker.request('trails.summary', { id: 'b' })
  release()
  await assert.rejects(old, /closed|superseded/)
  const next = await worker.request('trails.summary', { id: 'b', cursor: current.cursor })
  assert.equal(next.text, 'report for b')
  await worker.deactivate()
})

test('a pinned chat keeps its Trails alias without a stale tab prefix after closure', async () => {
  let live = true
  const chat = { ...sessions[0], id: 'orca:pin', orcaTabTitle: 'Current tab', title: 'Current tab' }
  const worker = await mountWorker(
    { default: (orca) => register(orca, async () => ({ sessions: live ? [chat] : [], warnings: [] })) },
    { host: mockHost() },
  )
  await worker.request('trails.list')
  await worker.request('trails.title', { action: 'manual', id: chat.id, title: 'My alias' })
  await worker.request('trails.edit', { action: 'pin', id: chat.id })
  live = false
  const [saved] = (await worker.request('trails.list')).sessions
  assert.equal(saved.title, 'My alias')
  assert.equal(saved.orcaTabTitle, undefined)
  await worker.deactivate()
})
