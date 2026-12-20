import { test, assert } from 'orca/testing'
import { archiveRows, literalPage, vectorPage } from './archive'
const spaces = [{ id: 'w', name: 'Dev', project: 'Video', hostId: 'local', path: '/video' }]
const hit = {
  title: 'Session',
  agent: 'codex',
  sessionId: '123',
  cwd: '/video',
  branch: 'fix',
  updatedAt: '2025-05-01T13:15:00Z',
  evidence: { snippet: 'Match' },
}
test('archive IDs align with history, search evidence is separate from replies', () => {
  const [s] = archiveRows([hit, hit], spaces, 'Video', [], [])
  assert.equal(s.id, JSON.stringify(['local', 'codex', '123']))
  assert.equal(s.workspaceId, 'w')
  assert.equal(s.searchSnippet, 'Match')
  assert.equal(s.last, '')
  assert.equal(s.branch, 'fix')
  assert.equal(s.updatedAt, Date.parse(hit.updatedAt))
  assert.deepEqual(archiveRows([hit], spaces, 'Video', ['codex'], []), [])
  assert.deepEqual(archiveRows([hit], spaces, 'Video', [], ['Video']), [])
  assert.deepEqual(archiveRows([hit], spaces, 'Other', [], []), [])
})
test('literal search passes opaque cursor and query as separate arguments', async () => {
  const page = await literalPage('two words', 'ss2.123', [], async (args) => {
    assert.equal(args[args.indexOf('--query') + 1], 'two words')
    assert.equal(args[args.indexOf('--cursor') + 1], 'ss2.123')
    return JSON.stringify({
      ok: true,
      result: { hits: [hit], page: { hasMore: true, cursor: 'ss2.456' } },
    })
  })
  assert.equal(page.cursor, 'ss2.456')
  assert.deepEqual(page.hits, [hit])
  await assert.rejects(
    literalPage('query', undefined, [], async () => JSON.stringify({ ok: false })),
  )
})

test('vector search ranks only visible candidates and pages through the matching session IDs', async () => {
  const rows = archiveRows(
    Array.from({ length: 55 }, (_, i) => ({ ...hit, sessionId: String(i) })),
    spaces,
    'Video',
    [],
    [],
  )
  const reversed = rows.map((_, i) => 54 - i)
  const first = vectorPage(rows, reversed)
  assert.equal(first.sessions.length, 50)
  assert.equal(first.sessions[0].nativeId, '54')
  assert.equal(first.cursor, '50')
  const next = vectorPage(rows, reversed, first.cursor)
  assert.deepEqual(
    next.sessions.map((s) => s.nativeId),
    ['4', '3', '2', '1', '0'],
  )
  assert.equal(next.cursor, undefined)
  assert.throws(() => vectorPage(rows, [55]))
  assert.throws(() => vectorPage(rows, [1], '-1'))
})

test('restores only exact verified local archive IDs after the worker restarts', async () => {
  const { restoreArchive } = await import('./archive')
  const valid = JSON.stringify(['local', 'codex', '123'])
  const restored = await restoreArchive(
    [valid, 'orca:123', 'garbage'],
    spaces,
    [],
    [],
    async () => [hit, { ...hit, agent: 'claude' }],
  )
  assert.deepEqual(
    restored.map((s) => s.id),
    [valid],
  )
  assert.equal(restored[0].workspaceId, 'w')
  assert.deepEqual(await restoreArchive([valid], spaces, ['codex'], [], async () => [hit]), [])
})
