import { assert, test } from 'orca/testing'
import { stamp, infer, sessionLabel } from './context'
import type { Session, Trail } from './protocol'
const now = new Date(2026, 11, 20, 14, 5).getTime()
test('relative under four hours then local date and time, including Insights timestamps', () => {
  assert.equal(stamp(now, now), 'Just now')
  assert.equal(stamp('2026-12-20 14:02', now), '3 minutes ago')
  const cutoff = now - 4 * 3600000
  assert.equal(stamp(cutoff + 1, now), '3 hours ago')
  assert.match(stamp(cutoff, now), /Dec.*20.*2026.*10:05.*AM/)
  assert.match(stamp('2026-12-19 14:05', now), /Dec.*19.*2026.*2:05.*PM/)
  assert.match(stamp(now - 2 * 86400000, now), /Dec.*18.*2026.*2:05.*PM/)
  assert.match(stamp(now, now, true), /Dec.*20.*2026.*2:05.*PM/)
  assert.match(stamp(now - 7 * 86400000, now), /Dec.*13.*2026.*2:05.*PM/)
  assert.equal(stamp('invalid', now), 'Time unknown')
})
const s = (id: string, title: string, at: number): Session => ({
  id,
  title,
  project: id,
  workspace: 'main',
  workspaceId: id,
  agent: 'codex',
  updatedAt: at,
  state: 'history',
  last: '',
})
const a = s('a', 'Design outcome capture task-450.manifest.yaml', 1)
const b = s('b', 'Film demo for task-450.manifest.yaml', 2)
const c = s('c', 'Fix pending issues', 3)
const trail: Trail = { links: [], pins: [], visits: [] }
test('shared artifacts can connect worktrees, without duplicating or overriding known links', () => {
  const sessions = [a, { ...b, project: a.project }, c]
  const edges = infer(sessions, trail)
  assert.equal(edges.length, 1)
  assert.equal(edges[0].parent, 'a')
  assert.equal(edges[0].child, 'b')
  assert.match(edges[0].reason, /task-450/)
  assert.deepEqual(infer(sessions, { ...trail, links: [{ parent: 'c', child: 'b' }] }), [])
  assert.deepEqual(infer(sessions, { ...trail, dismissed: [{ parent: 'a', child: 'b' }] }), [])
  assert.deepEqual(infer(sessions, { ...trail, links: [{ parent: 'b', child: 'a' }] }), [])
})
test('same project alone and identical titles are not evidence', () => {
  assert.deepEqual(
    infer([a, { ...a, id: 'other', updatedAt: 5 }, { ...c, project: a.project }], trail),
    [],
  )
})
test('hidden parents remain reserved when suggesting links', () => {
  assert.deepEqual(
    infer([a, { ...b, project: a.project }], { ...trail, hiddenParentChildren: ['b'] }),
    [],
  )
})
test('Sample Kit mentions never chain a video, a compliance PR and a comparison across projects', () => {
  const cases = [
    s('example-video', 'Sample Kit explainer video for Demo', 1),
    s('demo-portal', 'Sample kit fit for compliance', 2),
    s('sample-kit', 'Compare Demo Tool with Sample Kit | sample-kit', 3),
  ]
  assert.deepEqual(infer(cases, trail), [])
  assert.deepEqual(
    infer(
      cases.map((x) => ({ ...x, project: 'Same' })),
      trail,
    ),
    [],
  )
  assert.deepEqual(infer([a, b], trail), [])
})
test('matching distinctive references in the reply and later request can suggest a continuation in the same project', () => {
  assert.match(
    infer(
      [
        { ...a, last: 'Changed release-checks.ts' },
        { ...b, project: a.project, title: 'Finish release-checks.ts' },
      ],
      trail,
    )[0].reason,
    /release-checks.ts/,
  )
})

test('chat prefixes follow the live tab and truncate at a whole grapheme only beyond 24', () => {
  const chat: Session = { ...s('1', 'Summary', now), state: 'working', originalTitle: 'Old tab', titleSource: 'automatic' }
  const exact = '1234567890123456789012👩‍💻X'
  assert.equal(sessionLabel({ ...chat, orcaTabTitle: exact }), exact + ' — Summary')
  assert.equal(sessionLabel({ ...chat, orcaTabTitle: exact + 'Y' }), '1234567890123456789012👩‍💻… — Summary')
  assert.equal(sessionLabel({ ...chat, orcaTabTitle: 'New tab' }), 'New tab — Summary')
  assert.equal(sessionLabel({ ...chat, orcaTabTitle: 'Summary' }), 'Summary')
  assert.equal(sessionLabel(chat), 'Summary')
})

test('a long unrenamed multiline Orca title is shown only once', () => {
  const tab = 'Question\n' + 'long '.repeat(80)
  const chat = { ...s('1', tab.slice(0, 320), now), state: 'working' as const, orcaTabTitle: tab }
  assert.equal(sessionLabel(chat), chat.title)
})
