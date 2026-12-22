import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { Snapshot } from './protocol'
test('a waiting session opens a brief and records its visit', async () => {
  const snapshot: Snapshot = {
    sessions: [
      {
        id: 'a',
        title: 'Check the audio',
        project: 'Film',
        workspace: 'main',
        workspaceId: 'w',
        agent: 'claude',
        state: 'waiting',
        last: 'Ready for review',
        updatedAt: 10,
      },
    ],
    warnings: [],
    trail: { links: [], pins: [], visits: [] },
  }
  const actions: string[] = []
  const host = mockHost({
    requests: {
      'trails.list': () => snapshot,
      'trails.edit': ({ action }) => {
        actions.push(action)
        return snapshot.trail
      },
      'trails.brief': () => ({ insights: [] }),
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Details' })
  assert.deepEqual(actions, ['visit'])
  assert.ok(view.findAll({ type: 'Markdown' }).some((x) => x.props.content === 'Ready for review'))
  await view.press({ text: 'Pin' })
  assert.deepEqual(actions, ['visit', 'pin'])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
test('links independent sessions across projects and navigates the resulting tree', async () => {
  const snapshot: Snapshot = {
    sessions: ['App', 'Film'].map((project, i) => ({
      id: String(i),
      title: project + ' task',
      project,
      workspace: 'dev',
      workspaceId: 'w',
      agent: 'claude',
      state: 'working',
      last: '',
      updatedAt: 10,
    })),
    warnings: [],
    trail: { links: [], pins: [], visits: [] },
  }
  const host = mockHost({
    requests: {
      'trails.list': () => snapshot,
      'trails.edit': ({ action, id, parent }) => {
        if (action === 'merge' && parent) snapshot.trail.links.push({ parent, child: id })
        return snapshot.trail
      },
      'trails.brief': () => ({ insights: [] }),
    },
  })
  const view = await mount(panel, { host })
  await view.press(view.findAll({ text: 'Details' })[0])
  await view.press({ text: 'Link continuation' })
  await view.press({ label: 'Film task' })
  assert.deepEqual(snapshot.trail.links, [{ parent: '0', child: '1' }])
  await view.selectItem({ label: 'Conversation branches' }, '1')
  await view.press({ text: 'Open brief' })
  assert.ok(view.find({ text: 'Detach' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
test('map exposes unlinked sessions grouped by workspace before the first link', async () => {
  const host = mockHost({
    requests: {
      'trails.list': () => ({
        sessions: [
          {
            id: 'a',
            title: 'Review',
            project: 'Video',
            workspace: 'dev',
            workspaceId: 'w',
            agent: 'codex',
            state: 'history' as const,
            last: '',
            updatedAt: 1,
          },
        ],
        warnings: [],
        trail: { pins: [], links: [], visits: [] },
      }),
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Outline' })
  await view.toggle({ type: 'Collapsible' })
  assert.ok(view.find({ label: 'Project sessions' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
test('failed insight lookup stays distinct from empty notes and Refresh retries it', async () => {
  let tries = 0
  const trail = { pins: [], visits: [], links: [] }
  const host = mockHost({
    requests: {
      'trails.list': () => ({
        sessions: [
          {
            id: 'lookup',
            nativeId: 'provider',
            title: 'Check notes',
            project: 'App',
            workspace: 'dev',
            workspaceId: 'w',
            agent: 'claude',
            state: 'working' as const,
            last: '',
            updatedAt: 1,
          },
        ],
        warnings: [],
        trail,
      }),
      'trails.edit': () => trail,
      'trails.brief': () => {
        if (!tries++) throw Error('Read failed')
        return { insights: [{ title: 'Recovered', date: '', tags: [], prompt: 'a', summary: 'b' }] }
      },
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Details' })
  assert.ok(!view.find({ text: 'No matching notes.' }))
  await view.press({ label: 'Refresh' })
  assert.equal(tries, 2)
  assert.ok(view.find({ type: 'Collapsible' }))
  await view.unmount()
})
test('a status event during refresh schedules a trailing load', async () => {
  let loads = 0
  const host = mockHost({
    requests: {
      'trails.list': async () => {
        loads++
        if (loads === 2) await new Promise((resolve) => setTimeout(resolve, 15))
        return { sessions: [], warnings: [], trail: { links: [], pins: [], visits: [] } }
      },
    },
  })
  const view = await mount(panel, { host })
  const event = { workspaceId: null, paneKey: 'demo', state: 'waiting' as const, receivedAt: 1 }
  await Promise.all([
    view.emit('agent.status.changed', event),
    view.emit('agent.status.changed', event),
  ])
  assert.equal(loads, 3)
  await view.unmount()
})

test('exploring a suggested link keeps the map open until opening a brief', async () => {
  const sessions = ['Design task-77.yaml', 'Present task-77.yaml'].map((title, i) => ({
    id: String(i),
    title,
    project: 'App',
    workspace: 'dev',
    workspaceId: 'w',
    agent: 'codex',
    state: 'working' as const,
    last: '',
    updatedAt: i + 1,
  }))
  const trail = { pins: [], links: [], visits: [] }
  const host = mockHost({
    requests: {
      'trails.list': () => ({ sessions, trail, warnings: [] }),
      'trails.edit': () => trail,
      'trails.brief': () => ({ insights: [] }),
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Outline' })
  assert.ok(view.find({ text: 'Accept' }))
  await view.press({ text: 'Explore child' })
  assert.ok(view.find({ text: '← Previous node' }))
  assert.ok(view.find({ text: 'Open brief' }))
  await view.press({ text: 'Open brief' })
  assert.ok(view.find({ text: 'New related chat' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('workspace switches leave a separate trail and repeated terminal changes are collapsed', async () => {
  const host = mockHost({
    requests: {
      'trails.list': () => ({
        sessions: [],
        warnings: [],
        trail: { pins: [], links: [], visits: [] },
      }),
    },
  })
  const view = await mount(panel, { host })
  for (const displayName of ['Film', 'Film', 'Tools']) {
    await view.emit('workspace.changed', {
      context: { workspaceId: displayName, branch: 'main', displayName, terminals: [] },
    })
  }
  await view.press({ text: 'Visits' })
  assert.equal(view.findAll({ label: 'Film' }).length, 1)
  assert.equal(view.findAll({ label: 'Tools' }).length, 1)
  assert.ok(view.find({ text: /Open a session in Trails/ }))
  await view.unmount()
})

test('semantic results can open a local summary and launch exactly one connected chat', async () => {
  const session = {
    id: 'source',
    project: 'Film',
    workspaceId: 'w',
    workspace: 'dev',
    title: 'Audio levels',
    agent: 'codex',
    updatedAt: 1,
    state: 'working' as const,
    last: 'Review the mix',
  }
  const trail = { pins: [], links: [], visits: [] }
  const calls: string[] = []
  const host = mockHost({
    requests: {
      'trails.list': () => ({ sessions: [session], trail, warnings: [] }),
      'trails.semantic': ({ query }) => {
        calls.push(query)
        return { ids: ['source'] }
      },
      'trails.edit': () => trail,
      'trails.brief': () => ({ insights: [] }),
      'trails.summary': ({ id }) => {
        calls.push(id)
        return { text: 'Mix review pending' }
      },
      'trails.related': ({ id }) => {
        calls.push(id)
        return {
          child: { ...session, id: 'child', title: 'Fresh chat' },
          trail: { ...trail, links: [{ parent: id, child: 'child' }] },
        }
      },
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Find' })
  await view.type({ label: 'Search' }, 'sound')
  assert.ok(!view.find({ label: session.title }))
  await view.press({ text: 'Search by meaning' })
  await view.press({ text: 'Details' })
  await view.press({ text: 'Summarize locally' })
  assert.ok(view.find({ text: 'Mix review pending' }))
  await view.press({ text: 'New related chat' })
  assert.deepEqual(calls, ['sound', 'source', 'source'])
  assert.ok(view.find({ text: 'Fresh chat' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('refresh discards a stale summary and canceling a link restores the brief with current notes', async () => {
  const trail = { pins: [], links: [], visits: [] }
  let latest = 'First note'
  const host = mockHost({
    requests: {
      'trails.list': () => ({
        sessions: [
          {
            id: 'one',
            title: 'Task',
            workspaceId: 'w',
            project: 'App',
            workspace: 'main',
            agent: 'codex',
            state: 'working' as const,
            last: latest,
            updatedAt: 1,
          },
        ],
        warnings: [],
        trail,
      }),
      'trails.edit': () => trail,
      'trails.brief': () => ({
        insights: [{ title: latest, date: '', prompt: '', summary: '', tags: [] }],
      }),
      'trails.summary': () => ({ text: 'Old summary' }),
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Details' })
  await view.press({ text: 'Summarize locally' })
  latest = 'Second note'
  await view.press({ label: 'Refresh' })
  assert.ok(!view.find({ text: 'Old summary' }))
  await view.press({ text: 'Link continuation' })
  latest = 'Third note'
  await view.press({ text: 'Cancel' })
  assert.ok(view.find({ label: 'Third note' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('session rows open workspaces directly and record visits only after successful navigation', async () => {
  const session = {
    id: 's',
    title: 'Mix',
    project: 'Film',
    workspace: 'dev',
    workspaceId: 'w',
    agent: 'codex',
    updatedAt: 1,
    state: 'working' as const,
    last: '',
  }
  const trail = { pins: ['s'], links: [], visits: [{ id: 's', at: 5 }] }
  const calls: string[] = []
  let opened = false
  const host = mockHost({
    requests: {
      'trails.list': () => ({ sessions: [session], warnings: [], trail }),
      'trails.open': ({ id, resume }) => {
        calls.push('open ' + id + ' ' + resume)
        return { opened }
      },
      'trails.edit': ({ id, action }) => {
        calls.push(action + ' ' + id)
        return trail
      },
    },
  })
  const view = await mount(panel, { host })
  const [pinned, active] = view.findAll({ label: 'Mix' })
  await view.press(pinned)
  assert.deepEqual(calls, ['open s false'])
  opened = true
  await view.press(active)
  await view.press(view.findAll({ label: 'Open workspace' })[0])
  for (const tab of ['Find', 'Visits']) {
    await view.press({ text: tab })
    await view.press({ label: 'Mix' })
    assert.ok(view.find({ text: 'Details' }))
  }
  assert.deepEqual(calls, ['open s false', ...Array(4).fill(['open s false', 'visit s']).flat()])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
test('an unmapped session still offers details without attempting workspace navigation', async () => {
  const session = {
    id: 's',
    title: 'Archived',
    project: 'Film',
    workspace: 'dev',
    workspaceId: null,
    agent: 'codex',
    updatedAt: 1,
    state: 'history' as const,
    last: '',
  }
  const trail = { pins: [], links: [], visits: [] }
  const host = mockHost({
    requests: {
      'trails.list': () => ({ sessions: [session], warnings: [], trail }),
      'trails.edit': () => trail,
      'trails.brief': () => ({ insights: [] }),
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Find' })
  assert.ok(view.find({ text: /Workspace unavailable/ }))
  await view.press({ text: 'Details' })
  assert.ok(view.find({ text: 'Pin' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('Map shares the sidebar snapshot and returns to Now without another host request', async () => {
  let reads = 0
  const host = mockHost({
    requests: {
      'trails.list': () => {
        reads++
        return {
          sessions: [],
          warnings: ['Discovery incomplete', 'Showing the latest 100 sessions'],
          trail: { pins: [], links: [], visits: [] },
        }
      },
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Map' })
  assert.equal(view.find({ text: 'Map' })?.props.variant, 'solid')
  assert.ok(!view.find({ label: 'Search' }))
  assert.ok(view.find({ text: 'Discovery incomplete' }))
  assert.ok(!view.find({ text: 'Showing the latest 100 sessions' }))
  await view.press({ text: 'Now' })
  assert.ok(view.find({ label: 'Search' }))
  assert.equal(reads, 1)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('Tools hides and restores a provider across the dashboard and Find', async () => {
  let hidden = false
  const host = mockHost({
    requests: {
      'trails.list': () => ({
        tools: ['hermes'],
        hiddenTools: hidden ? ['hermes'] : [],
        sessions: hidden
          ? []
          : [
              {
                id: 's',
                title: 'Dinner',
                agent: 'hermes',
                project: 'Home',
                workspace: 'local',
                workspaceId: null,
                updatedAt: 10,
                state: 'done' as const,
                last: '',
              },
            ],
        trail: { links: [], pins: [], visits: [] },
        warnings: [],
      }),
      'trails.tool': ({ agent, hidden: value }) => {
        assert.equal(agent, 'hermes')
        hidden = value
        return { saved: true }
      },
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Tools' })
  await view.toggle({ label: 'hermes' })
  assert.ok(!view.find({ label: 'Dinner' }))
  await view.press({ text: 'Find' })
  assert.ok(!view.find({ label: 'Dinner' }))
  await view.toggle({ label: 'hermes' })
  assert.ok(view.find({ label: 'Dinner' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('refresh shows only a spinner and keeps visible tool controls interactive', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let calls = 0
  const host = mockHost({
    requests: {
      'trails.list': async () => {
        if (++calls === 2) await gate
        return {
          tools: ['codex'],
          hiddenTools: [],
          sessions: [],
          warnings: [],
          trail: { pins: [], links: [], visits: [] },
        }
      },
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Tools' })
  const update = view.emit('agent.status.changed', {
    workspaceId: null,
    paneKey: 'test',
    state: 'working',
    receivedAt: 10,
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  for (let i = 0; i < 20 && !view.find({ type: 'Spinner' }); i++)
    await new Promise((resolve) => setTimeout(resolve, 2))
  const spinner = view.find({ type: 'Spinner' })
  const checkbox = view.find({ label: 'codex' })
  release()
  await update
  assert.equal(checkbox?.disabled, false)
  assert.equal(spinner?.props.labelHidden, true)
  assert.ok(view.find({ label: 'Refresh' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('closing the panel drops queued refreshes and a new mount has one status subscription', async () => {
  let loads = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const host = mockHost({
    requests: {
      'trails.list': async () => {
        if (++loads === 2) await gate
        return { sessions: [], warnings: [], trail: { links: [], pins: [], visits: [] } }
      },
    },
  })
  const event = { workspaceId: null, paneKey: 'test', state: 'done' as const, receivedAt: 12 }
  const first = await mount(panel, { host })
  const updates = [
    first.emit('agent.status.changed', event),
    first.emit('agent.status.changed', event),
  ]
  await new Promise((resolve) => setTimeout(resolve, 0))
  const close = first.unmount()
  release()
  await Promise.all([close, ...updates])
  assert.equal(loads, 2)
  const second = await mount(panel, { host })
  await second.emit('agent.status.changed', event)
  assert.equal(loads, 4)
  assert.deepEqual(second.errors, [])
  await second.unmount()
})

test('a tool change during background refresh wins over the delayed snapshot', async () => {
  let hidden = false
  let calls = 0
  let release!: () => void
  const delayed = new Promise<void>((resolve) => {
    release = resolve
  })
  const host = mockHost({
    requests: {
      'trails.list': async () => {
        const hiddenTools = hidden ? ['hermes'] : []
        if (++calls === 2) await delayed
        return {
          tools: ['hermes'],
          hiddenTools,
          sessions: [],
          warnings: [],
          trail: { pins: [], links: [], visits: [] },
        }
      },
      'trails.tool': (change) => {
        hidden = change.hidden
        return { saved: true }
      },
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Tools' })
  const refresh = view.emit('agent.status.changed', {
    workspaceId: null,
    paneKey: 'test',
    state: 'working',
    receivedAt: 10,
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const toggle = view.toggle({ label: 'hermes' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const savedDuringRefresh = hidden
  release()
  await Promise.all([refresh, toggle])
  assert.equal(savedDuringRefresh, true)
  assert.equal(view.valueOf({ label: 'hermes' }), false)
  assert.equal(calls, 3)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('search finds original prompts after a rename and sync runs only when requested', async () => {
  const trail = { pins: [], links: [], visits: [] }
  const s: Snapshot['sessions'][number] = {
    id: 'a',
    title: 'New name',
    originalTitle: 'Voice-over prompt',
    titleSource: 'automatic',
    project: 'Movie',
    workspaceId: 'x',
    workspace: 'main',
    agent: 'codex',
    state: 'done',
    last: 'Complete',
    updatedAt: 1,
    canRename: true,
  }
  const calls: string[] = []
  const host = mockHost({
    requests: {
      'trails.list': () => ({ sessions: [s], trail, warnings: [] }),
      'trails.brief': () => ({ insights: [] }),
      'trails.edit': () => trail,
      'trails.title': ({ title, action }) => {
        calls.push(action)
        if (action === 'manual') {
          s.title = title!
          s.titleSource = 'manual'
        }
        return { title: s.title }
      },
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Find' })
  await view.type({ label: 'Search' }, 'Voice-over')
  await view.press({ text: 'Details' })
  await view.press({ text: 'Rename' })
  await view.type({ label: 'Session title' }, 'Manual edit', { replace: true })
  await view.press({ text: 'Save title' })
  assert.deepEqual(calls, ['manual'])
  assert.ok(view.find({ text: 'Manual edit' }))
  assert.ok(!view.find({ text: 'Generate title' }))
  await view.press({ text: 'Sync to Orca' })
  assert.deepEqual(calls, ['manual', 'sync'])
  await view.unmount()
})
test('repeated runs expand into individually accessible sessions in Find', async () => {
  const sessions = ['a', 'b'].map((id) => ({
    id,
    title: 'Result ' + id,
    originalTitle: 'Scheduled report',
    project: 'Work',
    workspaceId: 'x',
    workspace: 'main',
    agent: 'codex',
    state: 'history' as const,
    last: '',
    updatedAt: 1,
  }))
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'trails.list': () => ({
          sessions,
          warnings: [],
          trail: { pins: [], links: [], visits: [] },
        }),
      },
    }),
  })
  await view.press({ text: 'Find' })
  assert.ok(!view.find({ label: 'Result a' }))
  await view.toggle({ label: /2 runs/ })
  assert.ok(view.find({ label: 'Result b' }))
  await view.unmount()
})

test('Projects lets a hidden project return even if its sessions are all excluded', async () => {
  let hidden = false
  const session = {
    id: 's',
    workspaceId: null,
    title: 'Sweep',
    agent: 'claude',
    project: 'Work',
    workspace: 'dev',
    updatedAt: 2,
    last: '',
    state: 'done' as const,
  }
  const host = mockHost({
    requests: {
      'trails.list': () => ({
        projects: ['Work'],
        tools: ['claude'],
        hiddenProjects: hidden ? ['Work'] : [],
        sessions: hidden ? [] : [session],
        warnings: [],
        trail: { pins: [], links: [], visits: [] },
      }),
      'trails.project': (input) => {
        assert.equal(input.project, 'Work')
        hidden = input.hidden
        return { saved: true }
      },
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Tools' })
  await view.toggle({ label: 'Visible projects' })
  await view.toggle({ label: 'Work' })
  assert.ok(!view.find({ label: 'Sweep' }))
  await view.toggle({ label: 'Work' })
  assert.ok(view.find({ label: 'Sweep' }))
  await view.unmount()
})

test('the tab strip stays in a single fixed row above tools and notices on every tab', async () => {
  const host = mockHost({
    requests: {
      'trails.list': () => ({
        sessions: [],
        tools: ['codex'],
        warnings: [],
        trail: { links: [], visits: [], pins: [] },
      }),
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Tools' })
  for (const tab of ['Now', 'Find', 'Map', 'Visits', 'Outline']) {
    await view.press({ text: tab })
    const buttons = view.findAll({ type: 'Button' }).map((b) => b.text)
    assert.deepEqual(buttons.slice(0, 6), ['Tools', 'Now', 'Find', 'Map', 'Visits', 'Outline'])
    assert.equal(view.findAll({ label: 'Refresh' }).length, 1)
    assert.ok(!view.find({ text: /Loading…/ }))
  }
  await view.unmount()
})

test('only initial loading asks for cached data, local tabs reuse the loaded snapshot and stale results refresh', async () => {
  const cacheRequests: boolean[] = []
  const host = mockHost({
    requests: {
      'trails.list': (input) => {
        cacheRequests.push(!!input?.preferCache)
        return {
          sessions: [],
          warnings: [],
          trail: { links: [], pins: [], visits: [] },
          revalidate: cacheRequests.length === 1,
        }
      },
    },
  })
  const view = await mount(panel, { host })
  for (const tab of ['Visits', 'Outline', 'Now', 'Find']) await view.press({ text: tab })
  assert.deepEqual(cacheRequests, [true, false])
  await view.press({ text: 'Map' })
  await view.press({ label: 'Refresh' })
  await view.emit('agent.status.changed', {
    workspaceId: null,
    paneKey: 'a',
    state: 'working',
    receivedAt: 1,
  })
  assert.deepEqual(cacheRequests, [true, false, false, false])
  await view.unmount()
})

test('project and branch have a separate line and Find matches a branch distinct from the workspace', async () => {
  const s = {
    id: 'work',
    agent: 'codex',
    title: 'Revisit the release plan',
    project: 'Studio',
    workspace: 'Review queue',
    workspaceId: 'w',
    branch: 'release/next',
    state: 'working' as const,
    last: '',
    updatedAt: 1,
  }
  const trail = { pins: [], visits: [], links: [] }
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'trails.list': () => ({ sessions: [s], trail, warnings: [] }),
        'trails.edit': () => trail,
        'trails.brief': () => ({ insights: [] }),
      },
    }),
  })
  assert.ok(view.find({ type: 'Text', text: 'Studio' }))
  assert.ok(view.find({ type: 'Text', text: /release\/next/ }))
  await view.press({ text: 'Find' })
  await view.type({ label: 'Search' }, 'release/next')
  assert.ok(view.find({ label: s.title }))
  await view.press({ text: 'Details' })
  assert.ok(view.find({ type: 'Text', text: /Review queue/ }))
  assert.ok(view.find({ type: 'Text', text: /release\/next/ }))
  await view.unmount()
})

test('Outline keeps detached worktrees separate and identifies both by workspace name', async () => {
  const sessions = ['Experiment', 'Review'].map((name) => ({
    id: name,
    title: name + ' task',
    project: 'Demo',
    branch: 'HEAD',
    workspace: name,
    workspaceId: 'id-' + name,
    agent: 'codex',
    state: 'done' as const,
    last: '',
    updatedAt: 1,
  }))
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'trails.list': () => ({
          sessions,
          trail: { links: [], pins: [], visits: [] },
          warnings: [],
        }),
      },
    }),
  })
  await view.press({ text: 'Outline' })
  await view.toggle({ label: 'Browse by project and workspace' })
  const items = view.find({ label: 'Project sessions' })?.props.items as {
    key: string
    label: string
  }[]
  assert.equal(items.length, 2)
  assert.ok(items[0].key !== items[1].key)
  assert.match(items[0].label, /Experiment/)
  assert.match(items[1].label, /Review/)
  await view.unmount()
})

test('Find pages through archive matches and opens a session beyond recent history', async () => {
  const trail = { links: [], pins: [], visits: [] }
  const seen: string[] = []
  const host = mockHost({
    requests: {
      'trails.list': () => ({ sessions: [], warnings: [], trail }),
      'trails.archive': ({ cursor }) => {
        seen.push(cursor ?? '')
        return {
          sessions: [
            {
              id: cursor || 'one',
              project: 'Video',
              workspace: 'dev',
              workspaceId: 'w',
              title: cursor ? 'Older demo' : 'Demo',
              agent: 'codex',
              last: '',
              state: 'history' as const,
              updatedAt: 1,
            },
          ],
          warnings: [],
          ...(cursor ? {} : { cursor: 'two' }),
        }
      },
      'trails.edit': () => trail,
      'trails.brief': () => ({ insights: [] }),
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Find' })
  await view.type({ label: 'Search' }, 'demo')
  await view.press({ text: 'Full history' })
  await view.press({ text: 'Next page' })
  assert.deepEqual(seen, ['', 'two'])
  await view.press({ text: 'Details' })
  assert.ok(view.find({ text: 'Older demo' }))
  await view.unmount()
})

test('native chat navigation keeps the list in place without marking the conversation read', async () => {
  const trail = { links: [], pins: [], visits: [] }
  const s = {
    id: 'orca:chat',
    paneKey: 'structured-agent-session-chat:group',
    title: 'Review film',
    project: 'Film',
    agent: 'codex',
    workspace: 'dev',
    workspaceId: 'w',
    updatedAt: 1,
    last: '',
    state: 'working' as const,
  }
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'trails.list': () => ({ sessions: [s], warnings: [], trail }),
        'trails.brief': () => ({ insights: [] }),
        'trails.edit': () => trail,
        'trails.open': () => ({
          opened: true,
          exact: false,
        }),
        'trails.conversation': () => ({
          messages: [{ role: 'user', text: 'Check the music' }],
          limited: false,
        }),
      },
    }),
  })
  await view.press({ label: s.title })
  assert.ok(!view.find({ text: 'Check the music' }))
  await view.press({ label: s.title })
  assert.ok(!view.find({ text: 'Dismiss' }))
  assert.equal(
    view.host
      .callsOf('plugin.request')
      .filter((c) => (c as { name: string }).name === 'trails.edit').length,
    0,
  )
  await view.press({ text: 'Details' })
  await view.press({ text: 'Read conversation' })
  assert.ok(view.find({ text: 'Check the music' }))
  await view.unmount()
})
test('long summary asks for subsequent segments until all decisions are returned', async () => {
  const trail = { links: [], pins: [], visits: [] }
  const s = {
    id: 'long',
    title: 'Review',
    project: 'App',
    agent: 'codex',
    workspace: 'dev',
    workspaceId: 'w',
    updatedAt: 1,
    last: '',
    state: 'done' as const,
  }
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'trails.list': () => ({ sessions: [s], warnings: [], trail }),
        'trails.brief': () => ({ insights: [] }),
        'trails.edit': () => trail,
        'trails.summary': (input) =>
          input.cursor === 'part2'
            ? { text: 'Decision from the middle' }
            : { text: 'First chunk', cursor: 'part2' },
      },
    }),
  })
  await view.press({ text: 'Details' })
  await view.press({ text: 'Summarize locally' })
  assert.ok(view.find({ text: 'Decision from the middle' }))
  await view.unmount()
})

test('Now keeps the clicked working row stable during new activity without freezing Find or labels', async () => {
  const session = (id: string, updatedAt: number, title: string) => ({
    id,
    title,
    project: 'Demo',
    workspace: 'main',
    workspaceId: 'w',
    agent: 'codex',
    state: 'working' as const,
    last: '',
    updatedAt,
  })
  let sessions = [session('a', 2, 'First'), session('b', 1, 'Second')]
  const trail = { visits: [], pins: [], links: [] }
  const opened: string[] = []
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'trails.list': () => ({ sessions, trail, warnings: [] }),
        'trails.open': ({ id }) => {
          opened.push(id)
          return { opened: true }
        },
        'trails.edit': () => trail,
      },
    }),
  })
  const labels = () => view.findAll({ type: 'ListItem' }).map((i) => i.label)
  assert.deepEqual(labels(), ['First', 'Second'])
  sessions = [session('c', 5, 'Third'), session('b', 4, 'Updated second'), sessions[0]]
  await view.emit('agent.status.changed', {
    workspaceId: null,
    paneKey: 'b',
    state: 'working',
    receivedAt: 1,
  })
  assert.deepEqual(labels(), ['First', 'Updated second', 'Third'])
  await view.press(view.findAll({ type: 'ListItem' })[0])
  assert.deepEqual(opened, ['a'])
  await view.toggle({ label: 'Hold order' })
  await view.press({ text: 'Find' })
  assert.deepEqual(labels(), ['Third', 'Updated second', 'First'])
  await view.press({ text: 'Now' })
  assert.deepEqual(labels(), ['First', 'Updated second', 'Third'])
  await view.toggle({ label: 'Hold order' })
  assert.deepEqual(labels(), ['Third', 'Updated second', 'First'])
  await view.unmount()
})

test('the first live Working order wins over stale cached timestamps on panel entry', async () => {
  const session = (id: string, updatedAt: number) => ({
    id,
    title: id,
    project: 'App',
    workspace: 'main',
    workspaceId: 'w',
    agent: 'codex',
    state: 'working' as const,
    last: '',
    updatedAt,
  })
  const host = mockHost({
    requests: {
      'trails.list': (input) => ({
        sessions: input?.preferCache
          ? [session('Earlier', 2), session('Later', 1)]
          : [session('Later', 3), session('Earlier', 2)],
        revalidate: input?.preferCache,
        warnings: [],
        trail: { pins: [], links: [], visits: [] },
      }),
    },
  })
  const view = await mount(panel, { host })
  assert.deepEqual(
    view.findAll({ type: 'ListItem' }).map((i) => i.label),
    ['Later', 'Earlier'],
  )
  await view.unmount()
})

test('a native fork opens the branching reply by ID, even when later replies exist', async () => {
  const parent = {
    id: 'orca:source',
    title: 'Main',
    project: 'Demo',
    workspace: 'main',
    workspaceId: 'w',
    agent: 'codex',
    state: 'done' as const,
    updatedAt: 1,
    last: 'Later tangent',
  }
  const child = {
    ...parent,
    id: 'orca:child',
    title: 'Video',
    forkParentId: parent.id,
    forkItemId: 'story',
  }
  const trail = {
    pins: [],
    visits: [],
    links: [{ parent: parent.id, child: child.id, fork: true }],
  }
  const calls: string[] = []
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'trails.list': () => ({ sessions: [child, parent], warnings: [], trail }),
        'trails.edit': () => trail,
        'trails.brief': () => ({ insights: [] }),
        'trails.response': ({ id, itemId }) => {
          calls.push(id + '/' + itemId)
          return { text: 'Approved story arc', limited: false }
        },
      },
    }),
  })
  await view.press(view.findAll({ text: 'Details' })[0])
  await view.press({ text: 'Read fork point' })
  assert.deepEqual(calls, ['orca:source/story'])
  assert.ok(
    view.findAll({ type: 'Markdown' }).some((x) => x.props.content === 'Approved story arc'),
  )
  await view.unmount()
})
test('named replies in Now can be read and renamed without marking the latest reply read', async () => {
  const trail = {
    pins: [],
    links: [],
    visits: [],
    marks: {
      'orca:root': { bookmarks: [{ itemId: 'specific', name: 'Video review', savedAt: 123 }] },
    },
  }
  const session = {
    id: 'orca:root',
    paneKey: 'structured-agent-session-root:group',
    title: 'Main',
    originalTitle: 'Earlier title',
    project: 'Demo',
    workspace: 'main',
    workspaceId: 'w',
    agent: 'codex',
    state: 'done' as const,
    updatedAt: 1,
    last: 'New work',
  }
  const calls: string[] = []
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'trails.list': () => ({ sessions: [session], trail, warnings: [] }),
        'trails.response': ({ itemId }) => ({
          text: 'Reading ' + itemId,
          limited: false,
          previous: 'earlier',
          next: 'later',
          findText: 'A phrase unique to this reply',
        }),
        'trails.open': ({ id, resume }) => {
          assert.ok(!resume)
          calls.push(id)
          return { opened: true, exact: false, guide: { pane: '', position: 2, total: 5, title: 'Main' } }
        },
        'trails.edit': (c) => {
          calls.push(c.action + ' ' + c.itemId + ' ' + c.name)
          return trail
        },
      },
    }),
  })
  await view.press({ label: 'Video review' })
  assert.ok(view.findAll({ type: 'Markdown' }).some((x) => x.props.content === 'Reading specific'))
  assert.equal(view.find({ label: 'Find in chat' })?.props.value, 'A phrase unique to this reply')
  assert.ok(view.find({ text: '“Main” or “Earlier title”' }))
  await view.press({ text: 'Previous reply' })
  assert.equal(view.find({ type: 'Markdown' })?.props.content, 'Reading earlier')
  await view.press({ text: 'Next reply' })
  assert.equal(view.find({ type: 'Markdown' })?.props.content, 'Reading later')
  await view.press({ text: 'Back to bookmark' })
  assert.equal(view.find({ type: 'Markdown' })?.props.content, 'Reading specific')
  assert.deepEqual(calls, [])
  await view.press({ text: 'Open workspace' })
  assert.deepEqual(calls.splice(0), ['orca:root'])
  assert.ok(view.find({ text: 'Tab 2 of 5' }))
  await view.type({ label: 'Bookmark name' }, 'Story arc', { replace: true })
  await view.press({ text: 'Save bookmark' })
  assert.deepEqual(calls, ['bookmark specific Story arc'])
  await view.unmount()
})

test('pinning an archive-only match makes it available in Now without opening it', async () => {
  const trail = { links: [], pins: [], visits: [] }
  const hit = {
    id: 'older', title: 'Older demo', project: 'Film', workspace: 'dev', workspaceId: 'w',
    agent: 'codex', updatedAt: 1, last: '', state: 'history' as const,
  }
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'trails.list': () => ({ sessions: [], warnings: [], trail }),
        'trails.archive': () => ({ sessions: [hit], warnings: [] }),
        'trails.edit': ({ id, action }) => {
          assert.equal(action, 'pin')
          return { ...trail, pins: [id] }
        },
      },
    }),
  })
  await view.press({ text: 'Find' })
  await view.type({ label: 'Search' }, 'demo')
  await view.press({ text: 'Full history' })
  await view.press({ text: 'Pin' })
  await view.press({ text: 'Now' })
  assert.ok(view.find({ label: hit.title }))
  await view.toggle({ label: 'Pinned' })
  assert.ok(!view.find({ label: hit.title }))
  await view.toggle({ label: 'Pinned' })
  assert.ok(view.find({ label: hit.title }))
  assert.ok(view.find({ text: 'Unpin' }))
  await view.unmount()
})

test('Resume targets only eligible history rows and records a visit only after terminal focus', async () => {
  const session = {
    id: 'old',
    title: 'Old session',
    agent: 'codex',
    state: 'history' as const,
    nativeId: 'native',
    workspaceId: 'w',
    workspace: 'dev',
    project: 'Project',
    updatedAt: 5,
    last: '',
  }
  const sessions: Snapshot['sessions'] = [
    session,
    { ...session, id: 'live', title: 'Finished tab', state: 'done' },
    { ...session, id: 'running', title: 'Running terminal', running: true },
    { ...session, id: 'saved', title: 'Saved', archived: true },
    { ...session, id: 'unknown', title: 'Unknown', nativeId: '' },
    { ...session, id: 'missing', title: 'Missing', workspaceId: null },
    { ...session, id: 'other', title: 'Other', agent: 'other' },
  ]
  const trail = { pins: ['old'], links: [], visits: [{ id: 'old', at: 5 }] }
  const calls: string[] = []
  let opened = false
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'trails.list': () => ({ sessions, trail, warnings: [] }),
        'trails.open': ({ id, resume }) => {
          calls.push('open ' + id + ' ' + resume)
          return { opened }
        },
        'trails.edit': ({ id, action }) => {
          calls.push(action + ' ' + id)
          return trail
        },
      },
    }),
  })
  assert.deepEqual(view.errors, [])
  assert.ok(view.find({ label: session.title }))
  await view.press({ text: 'Resume' })
  assert.ok(view.find({ text: /could not focus/ }))
  assert.deepEqual(calls, ['open old true'])
  opened = true
  for (const tab of ['Find', 'Visits']) {
    await view.press({ text: tab })
    assert.equal(view.findAll({ text: 'Resume' }).length, 1)
    await view.press({ text: 'Resume' })
  }
  assert.deepEqual(calls, [
    'open old true',
    'open old true',
    'visit old',
    'open old true',
    'visit old',
  ])
  await view.unmount()
})

test('resuming an archive match discards the stale result when Orca reports it running', async () => {
  const hit = {
    id: 'older', title: 'Older demo', project: 'Film', workspace: 'dev', workspaceId: 'w',
    agent: 'claude', nativeId: 'thread', updatedAt: 1, last: '', state: 'history' as const,
  }
  const trail = { pins: [], links: [], visits: [] }
  let running = false
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'trails.list': () => ({ sessions: running ? [{ ...hit, running }] : [], trail, warnings: [] }),
        'trails.archive': () => ({ sessions: [hit], warnings: [] }),
        'trails.open': ({ resume }) => {
          running = !!resume
          return { opened: true }
        },
        'trails.edit': () => trail,
      },
    }),
  })
  await view.press({ text: 'Find' })
  await view.type({ label: 'Search' }, 'demo')
  await view.press({ text: 'Full history' })
  await view.press({ text: 'Resume' })
  assert.ok(view.find({ label: hit.title }))
  assert.ok(!view.find({ text: 'Resume' }))
  await view.unmount()
})
