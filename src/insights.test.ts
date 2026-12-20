import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { lookupInsights } from './insights.ts'

const note = (id: string, date: string) => `# Investigate

**Captured:** ${date}
**Tags:** code, tests
**Session ID:** \`${id}\`
**Reason:** score rationale

**User prompt:** Explain
why

---

Response text

**Session ID:** \`real\``

test('matches exact header IDs, newest first, ignoring links and unrelated notes', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'trails-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  assert.deepEqual(await lookupInsights(root, 'real'), [])
  const dir = join(root, '.claude', 'insights', 'review', '2026')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, '1.md'), note('real', '2026-01-01'))
  await writeFile(join(dir, '2.md'), note('real', '2026-03-04'))
  await writeFile(join(dir, '3.md'), note('real-extra', '2026-04-02'))
  await symlink(join(dir, '1.md'), join(dir, 'alias.md'))
  await symlink(root, join(dir, 'cycle'), 'dir')
  const hits = await lookupInsights(root, 'real')
  assert.deepEqual(
    hits.map((hit) => hit.date),
    ['2026-03-04', '2026-01-01'],
  )
  assert.deepEqual(hits[0], {
    title: 'Investigate',
    date: '2026-03-04',
    prompt: 'Explain\nwhy',
    summary: 'Response text\n\n**Session ID:** `real`',
    tags: ['code', 'tests'],
  })
})

test('refuses symlinked insight roots', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'trails-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await symlink(root, join(root, '.claude'), 'dir')
  await assert.rejects(lookupInsights(root, 'real'), /symlink/i)
})
