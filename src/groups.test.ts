import { assert, test, mount, mockHost } from 'orca/testing'
import * as panel from './panel'
import { groupRuns, graphRuns, workingOrder } from './groups'
import type { Session } from './protocol'

const run = (id: string, extra: Partial<Session> = {}): Session => ({
  id,
  title: 'Sweep',
  project: 'ExampleApp',
  workspace: 'dev',
  workspaceId: 'w1',
  agent: 'codex',
  updatedAt: Number(id),
  state: 'history',
  last: '',
  ...extra,
})

test('recurring original titles stay together even with different generated summaries', () => {
  const data = [
    run('3', { title: 'Fix retries', originalTitle: 'Sweep' }),
    run('2', { title: 'Fix retries' }),
    run('1'),
  ]
  const groups = groupRuns(data)
  assert.deepEqual(
    groups.map((g) => [g.label, g.sessions.map((s) => s.id)]),
    [
      ['Sweep', ['3', '1']],
      ['Fix retries', ['2']],
    ],
  )
})

test('same titles in different agents, projects or workspaces stay separate', () => {
  const data = [
    run('1'),
    run('2', { agent: 'claude' }),
    run('3', { project: 'Elsewhere' }),
    run('4', { workspaceId: 'w2' }),
    run('5', { workspace: 'main' }),
  ]
  assert.equal(groupRuns(data).length, 5)
})

test('collapsing retains selected, pinned and connected runs and expansion restores every member', () => {
  const data = ['6', '5', '4', '3', '2', '1'].map((id) => run(id))
  const graph = graphRuns(data, ['1', '2', '3'], new Set())
  assert.deepEqual(
    graph.visible.map((s) => s.id),
    ['6', '3', '2', '1'],
  )
  const group = graph.groups.get('1')!
  assert.equal(group.sessions.length, 6)
  assert.equal(graph.groups.get('4'), group)
  assert.deepEqual(graphRuns(data, [], new Set([group.key])).visible, data)
})

test('Outline drills into an individual run without creating a lineage link', async () => {
  const edits: string[] = []
  const trail = { pins: [], visits: [], links: [] }
  const host = mockHost({
    requests: {
      'trails.list': () => ({ sessions: [run('3'), run('2'), run('1')], warnings: [], trail }),
      'trails.edit': ({ action, id }) => {
        edits.push(action + ':' + id)
        return trail
      },
      'trails.brief': () => ({ insights: [] }),
    },
  })
  const view = await mount(panel, { host })
  await view.press({ text: 'Outline' })
  await view.select({ label: 'Choose run · 3 sessions' }, '1')
  await view.press({ text: 'Open brief' })
  assert.deepEqual(edits, ['visit:1'])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
test('scheduled run headings show the task without the repeated prompt instructions', () => {
  const title = 'This is an exampleapp sweep session. Read /tmp/example'
  assert.equal(groupRuns([run('2', { title }), run('1', { title })])[0].label, 'exampleapp sweep')
})

test('runs on different branches of the same checkout remain distinct', () => {
  assert.equal(
    groupRuns([run('1', { branch: 'release/one' }), run('2', { branch: 'release/two' })]).length,
    2,
  )
})

test('working order only re-sorts on the first update after five minutes, unless held', () => {
  const a = run('1', { state: 'working' }),
    b = run('2', { state: 'working' })
  const first = workingOrder(null, [b, a], 100, false)
  const newer = [{ ...a, updatedAt: 15 }, b]
  assert.deepEqual(workingOrder(first, newer, 300099, false).ids, ['2', '1'])
  assert.deepEqual(workingOrder(first, newer, 300100, false).ids, ['1', '2'])
  assert.deepEqual(workingOrder(first, newer, 600100, true).ids, ['2', '1'])
  const c = run('3', { state: 'working' })
  assert.deepEqual(workingOrder(first, [c, ...newer], 110, false).ids, ['2', '1', '3'])
  assert.deepEqual(workingOrder(first, [c, { ...b, state: 'done' }, a], 115, false).ids, ['1', '3'])
})

test('Outline session and run dropdowns include the local date and time of the selected entry', async () => {
  const at = new Date(2026, 3, 1, 15, 42).getTime()
  const sessions = [
    run('1', { updatedAt: at }),
    run('2', { updatedAt: at - 60000 }),
    run('3', { updatedAt: at, title: 'Release notes' }),
  ]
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
  const options = (label: string) => view.find({ label })?.props.options as { label: string }[]
  assert.match(options('Center on a session')[0].label, /Apr 1, 2026, 3:42 PM/)
  assert.match(options('Center on a session')[1].label, /Apr 1, 2026, 3:42 PM/)
  await view.select({ label: 'Choose run · 2 sessions' }, '2')
  assert.match(options('Center on a session')[0].label, /Apr 1, 2026, 3:41 PM/)
  assert.match(options('Choose run · 2 sessions')[1].label, /Apr 1, 2026, 3:41 PM/)
  await view.unmount()
})

test('a long title cannot push the recent date and time out of the Outline picker', async () => {
  const session = run('1', {
    title: 'An intentionally long session name '.repeat(4),
    updatedAt: Date.now() - 120000,
  })
  const view = await mount(panel, {
    host: mockHost({
      requests: {
        'trails.list': () => ({
          sessions: [session],
          trail: { links: [], pins: [], visits: [] },
          warnings: [],
        }),
      },
    }),
  })
  await view.press({ text: 'Outline' })
  const options = view.find({ label: 'Center on a session' })?.props.options as { label: string }[]
  assert.match(options[0].label, /^[A-Z][a-z]+ \d{1,2}, \d{1,2}:\d{2} [AP]M · An intentionally/)
  assert.match(options[0].label, /minutes ago/)
  await view.unmount()
})
