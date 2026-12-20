import { assert, test } from 'orca/testing'
import { layout } from './layout'
import type { Snapshot } from './protocol'

function fixture(titles: string[], pairs: string[][]): Snapshot {
  return {
    sessions: titles.map((title, i) => ({
      title,
      id: String(i),
      project: 'P',
      workspace: 'main',
      workspaceId: 'w',
      updatedAt: i + 1,
      agent: 'codex',
      state: 'history',
      last: '',
    })),
    trail: { links: pairs.map(([parent, child]) => ({ parent, child })), pins: [], visits: [] },
    warnings: [],
  }
}

test('branches descend from centered parents and isolated nodes pack below them', () => {
  const data = fixture(
    ['solo', 'root', 'A', 'B', 'C', 'D', 'E', 'F', 'other'],
    [
      ['1', '2'],
      ['1', '3'],
      ['2', '4'],
      ['2', '5'],
      ['3', '6'],
      ['3', '7'],
    ],
  )
  const { nodes, width, height } = layout(data, false)
  const positions = new Map(nodes.map((n) => [n.session.id, n]))
  assert.equal(positions.size, 9)
  assert.equal(nodes.length, 9)
  assert.equal(nodes[0].session.id, '1')
  assert.equal(positions.get('1')!.x, (positions.get('2')!.x + positions.get('3')!.x) / 2)
  assert.equal(positions.get('8')!.y, positions.get('0')!.y)
  assert.ok(positions.get('0')!.y > positions.get('7')!.y)
  for (const a of nodes) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + 196 <= width && a.y + 116 <= height)
    for (const b of nodes)
      if (a !== b) assert.ok(Math.abs(a.x - b.x) >= 220 || Math.abs(a.y - b.y) >= 170)
  }
})

test('suggestions never close a cycle across previously separate confirmed branches', () => {
  const data = fixture(
    ['Design alpha.yaml', 'Design beta.yaml', 'Record beta.yaml', 'Record alpha.yaml'],
    [
      ['2', '0'],
      ['3', '1'],
    ],
  )
  assert.deepEqual(layout(data, false).edges, data.trail.links)
  const { edges, nodes } = layout(data, true)
  assert.deepEqual(edges.slice(0, 2), data.trail.links)
  assert.equal(edges.length, 3)
  assert.ok(edges[2].reason)
  const y = new Map(nodes.map((n) => [n.session.id, n.y]))
  for (const edge of edges) assert.ok(y.get(edge.child)! >= y.get(edge.parent)! + 170)
})

test('malformed links and duplicate sessions do not lose or duplicate nodes', () => {
  const data = fixture(
    ['A', 'B'],
    [
      ['0', '1'],
      ['1', '0'],
      ['1', 'gone'],
    ],
  )
  data.sessions.push(data.sessions[0])
  const result = layout(data, true)
  assert.equal(result.nodes.length, 2)
  assert.deepEqual(result.edges, [{ parent: '0', child: '1' }])
  assert.deepEqual(layout(fixture([], []), true).nodes, [])
})

test('fit is useful for a large collection instead of stacking hundreds of unlinked cards vertically', () => {
  const graph = layout(
    fixture(
      Array.from({ length: 225 }, (_, i) => String(i)),
      [],
    ),
    false,
  )
  assert.ok(graph.height < graph.width * 2.5)
})
test('converging branches share one child below every parent and preserve all incoming edges', () => {
  const data = fixture(
    ['A', 'B', 'C', 'D'],
    [
      ['0', '1'],
      ['0', '2'],
      ['1', '3'],
      ['2', '3'],
    ],
  )
  const { nodes, edges } = layout(data, true)
  assert.equal(nodes.length, 4)
  assert.equal(edges.length, 4)
  const byId = new Map(nodes.map((n) => [n.session.id, n]))
  for (const edge of edges) assert.ok(byId.get(edge.child)!.y > byId.get(edge.parent)!.y)
})
test('unrelated projects get separate labelled lanes while intentional cross-project links remain', () => {
  const data = fixture(['Sample Kit video', 'Sample Kit comparison'], [])
  data.sessions[1].project = 'Q'
  const separate = layout(data, true)
  assert.deepEqual(
    separate.regions.map((r) => r.label),
    ['P', 'Q'],
  )
  assert.equal(separate.edges.length, 0)
  data.trail.links.push({ parent: '0', child: '1' })
  const linked = layout(data, true)
  assert.equal(linked.edges.length, 1)
  assert.equal(linked.regions[0].label, 'Linked projects')
})

test('a project filter never proposes replacing a confirmed parent outside the visible project', () => {
  const filtered = fixture(['Build ticket-321.yaml', 'Review ticket-321.yaml'], [['external', '1']])
  assert.deepEqual(layout(filtered, true).edges, [])
})
