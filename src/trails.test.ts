import { assert, test } from 'orca/testing'
import type { Session, Trail } from './protocol'
import { edit, tree } from './trails'

const empty: Trail = { links: [], pins: [], visits: [] }
const link = (trail: Trail, parent: string, child: string) => edit(trail, 'link', child, parent, 0)
const chain = link(link(empty, 'a', 'b'), 'b', 'c')

test('reparenting replaces only the incoming edge and unlink preserves descendants', () => {
  const moved = link(chain, 'd', 'b')
  assert.deepEqual(moved.links, [
    { parent: 'b', child: 'c' },
    { parent: 'd', child: 'b' },
  ])
  assert.deepEqual(edit(moved, 'unlink', 'b', '', 0).links, [{ parent: 'b', child: 'c' }])
  assert.equal(chain.links[0]?.parent, 'a')
  assert.equal(empty.links.length, 0)
})

test('rejects self links, indirect cycles and missing parents', () => {
  assert.throws(() => link(chain, 'a', 'a'), /cycle/)
  assert.throws(() => link(chain, 'c', 'a'), /cycle/)
  assert.throws(() => link(chain, '', 'a'), /parent/)
})

test('bookmarks toggle and visits collapse only consecutive repeats, newest first', () => {
  let trail = edit(empty, 'pin', 'a', '', 0)
  assert.deepEqual(trail.pins, ['a'])
  for (const [at, id] of ['a', 'b', 'a', 'a'].entries()) trail = edit(trail, 'visit', id, '', at)
  assert.deepEqual(trail.visits, [
    { id: 'a', at: 3 },
    { id: 'b', at: 1 },
    { id: 'a', at: 0 },
  ])
  assert.deepEqual(edit(trail, 'pin', 'a', '', 0).pins, [])
  for (let i = 4; i <= 204; i++) trail = edit(trail, 'visit', String(i), '', i)
  assert.equal(trail.visits.length, 200)
  assert.equal(trail.visits[199]?.at, 5)
})

test('focus includes ancestors and sibling branches across projects, overview omits isolated sessions', () => {
  const sessions: Session[] = [...'cbaedfgh'].map((id) => ({
    id,
    title: id,
    project: id,
    workspace: '',
    workspaceId: null,
    agent: 'codex',
    state: 'history',
    updatedAt: 0,
    last: '',
  }))
  const forest = link(link(link(chain, 'a', 'd'), 'e', 'f'), 'missing', 'h')
  const rows = (focus: string) =>
    tree(sessions, forest, focus).map(({ session, depth }) => session.id + depth)
  assert.deepEqual(rows('c'), ['a0', 'b1', 'c2', 'd1'])
  assert.deepEqual(rows(''), ['a0', 'b1', 'c2', 'd1', 'e0', 'f1'])
  assert.deepEqual(rows('g'), ['g0'])
  assert.deepEqual(rows('missing'), [])
})
test('a convergence retains both parents, can drop one, and rejects indirect cycles on either path', () => {
  const joined = edit(chain, 'merge', 'c', 'd', 1)
  assert.deepEqual(
    joined.links.map((l) => l.parent),
    ['a', 'b', 'd'],
  )
  assert.throws(() => edit(joined, 'merge', 'a', 'c', 1), /cycle/)
  assert.throws(() => edit(joined, 'merge', 'd', 'c', 1), /cycle/)
  assert.deepEqual(edit(joined, 'unlink', 'c', 'd', 1).links, chain.links)
  assert.deepEqual(edit(joined, 'merge', 'c', 'd', 1).links, joined.links)
})
test('native fork edges require visible same-project parent and can be dismissed', async () => {
  const { withForks } = await import('./trails')
  const base = {
    agent: 'codex',
    workspace: 'main',
    workspaceId: 'w',
    state: 'history' as const,
    title: 'a',
    project: 'Demo',
    updatedAt: 1,
    last: '',
  }
  const pair = [
    { ...base, id: 'a' },
    { ...base, id: 'b', forkParentId: 'a' },
  ]
  assert.deepEqual(withForks(empty, pair).links, [{ parent: 'a', child: 'b', fork: true }])
  assert.deepEqual(
    withForks({ ...empty, dismissed: [{ parent: 'a', child: 'b' }] }, pair).links,
    [],
  )
  assert.deepEqual(withForks(empty, pair.slice(1)).links, [])
})
