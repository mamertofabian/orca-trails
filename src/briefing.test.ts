import { test } from 'orca/testing'
import assert from 'node:assert/strict'
import { priorities } from './briefing'
import { conversationSummary, dailyReview, createSummary } from './briefing-summary'
import { inspectGit } from './briefing-git'
import type { Session, Trail } from './protocol'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'

const trail: Trail = { pins: [], visits: [], links: [] }
const now = Date.now()
const session = (id: string, state: Session['state'] = 'done', last = 'Finished'): Session => ({
  id,
  title: id,
  agent: 'claude',
  project: id,
  workspace: 'main',
  workspaceId: id,
  last,
  updatedAt: now - 10,
  state,
})
test('prioritizes waits and outstanding questions above unseen completions and honors read receipts', () => {
  const sessions = [
    session('read'),
    session('skip', 'working'),
    session('done'),
    session('question', 'done', 'Please confirm which branch.'),
    session('blocked', 'waiting'),
    session('old', 'history'),
  ]
  const queue = priorities(sessions, { ...trail, readAt: { read: now, question: now } }, now)
  assert.deepEqual(
    queue.map((item) => item.session.id),
    ['blocked', 'question', 'done'],
  )
  assert.equal(queue[1].unread, false)
  assert.equal(queue[2].unread, true)
})
test('daily review prioritizes project diversity and omits stale unattended jobs', async () => {
  const rows = [
    ...Array.from({ length: 25 }, (_, i) => ({ ...session('run' + i), project: 'Batch' })),
    session('Film', 'waiting', 'Approve recording?'),
    { ...session('ancient', 'history'), updatedAt: 1 },
  ]
  const result = await dailyReview(
    rows,
    trail,
    async (_, data) => {
      const sent = JSON.stringify(data)
      assert.match(sent, /Approve recording/)
      assert.match(sent, /Batch/)
      assert.doesNotMatch(sent, /ancient/)
      return { items: [{ source: 1, kind: 'decision', text: 'Review Film' }] }
    },
    now,
  )
  assert.equal(result.items[0].id, 'Film')
  assert.equal(result.items[0].text, 'Review Film')
  assert.equal(result.selected, 16)
  assert.equal(result.total, 26)
})
test('dialogue summary includes middle messages and actions, excludes tool output, credentials and reasoning', async () => {
  const root = await mkdtemp(join(tmpdir(), 'trails-review-'))
  try {
    const folder = join(root, '.claude', 'projects', 'Demo')
    await mkdir(folder, { recursive: true })
    const id = '12345678-1234-1234-1234-123456789001'
    const rows = [
      { type: 'user', message: { content: 'Build a dashboard' } },
      {
        type: 'assistant',
        message: {
          content: [
            { type: 'thinking', text: 'private internal' },
            { type: 'tool_use', text: 'private'.repeat(100000) },
            { type: 'text', text: 'Chosen: Graph view\npassword=private' },
          ],
        },
      },
      { type: 'assistant', message: { content: 'Approve now?' } },
    ]
    await writeFile(join(folder, id + '.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n'))
    const result = await conversationSummary(
      { ...session('history', 'history', ''), nativeId: id },
      [],
      async (_, data) => {
        const text = JSON.stringify(data)
        assert.match(text, /Build a dashboard/)
        assert.match(text, /Graph view/)
        assert.match(text, /Approve now/)
        assert.doesNotMatch(text, /private/)
        return { summary: 'Review pending' }
      },
      root,
    )
    assert.match(result, /3 messages/)
    assert.match(result, /Review pending/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
test('history without dialogue or insights reports the coverage gap instead of inventing progress', async () => {
  const result = await conversationSummary(session('Title', 'history', ''), [], async () => {
    throw Error('Unexpected model call')
  })
  assert.match(result, /No dialogue/)
})
test('Git summary counts staged, unstaged and untracked files and preserves the index', async () => {
  const root = await mkdtemp(join(tmpdir(), 'trails-git-'))
  const config = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: root, ...config },
    })
  try {
    git('init', '-q')
    await writeFile(join(root, 'one.txt'), '1')
    git('add', 'one.txt')
    await writeFile(join(root, 'one.txt'), 'two')
    await writeFile(join(root, 'new.txt'), 'new')
    const before = git('ls-files', '-s')
    assert.match(await inspectGit(root, config), /1 staged · 1 unstaged · 1 untracked/)
    assert.equal(git('ls-files', '-s'), before)
    git('config', 'filter.fixture.clean', 'false')
    await assert.rejects(inspectGit(root, config), /Git filters configured/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('long transcripts retain decisions in the middle and resolve them in the final synthesis', async () => {
  const root = await mkdtemp(join(tmpdir(), 'trails-review-'))
  try {
    const folder = join(root, '.claude', 'projects', 'Demo')
    await mkdir(folder, { recursive: true })
    const id = '12345678-1234-1234-1234-123456789001'
    const rows = ['start '.repeat(2050), 'Decision to use blue', 'finish '.repeat(1800)].map(
      (content) => JSON.stringify({ type: 'user', message: { content } }),
    )
    await writeFile(join(folder, id + '.jsonl'), rows.join('\n'))
    const result = await conversationSummary(
      { ...session('history', 'history', ''), nativeId: id },
      [],
      async (_, data) => {
        const text = JSON.stringify(data)
        return { summary: text.includes('use blue') ? 'Decision to use blue' : 'Other work' }
      },
      root,
    )
    assert.match(result, /use blue/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
test('negative status reports do not surface resolved issues as unfinished', () => {
  const read = session('reports', 'done', '0 failed. No unresolved issues. No remaining work.')
  assert.deepEqual(priorities([read], { ...trail, readAt: { reports: now } }, now), [])
})

test('progressive summary visits all nine segments and reduces them without sampling', async () => {
  const root = await mkdtemp(join(tmpdir(), 'trails-entire-'))
  try {
    const dir = join(root, '.claude', 'projects', 'Test')
    const id = '12345678-1234-1234-1234-123456789001'
    await mkdir(dir, { recursive: true })
    const rows = Array.from({ length: 9 }, (_, i) =>
      JSON.stringify({
        type: 'user',
        message: { content: 'segment' + i + ' ' + 'hello '.repeat(1900) },
      }),
    )
    await writeFile(join(dir, id + '.jsonl'), rows.join('\n'))
    let segments = '',
      calls = 0
    const job = createSummary(
      { ...session('history', 'history', ''), nativeId: id },
      [],
      async (_, data) => {
        calls++
        if ('part' in data) segments += data.part
        return { summary: 'Progress' }
      },
      root,
    )
    let progress = 0
    for (;;) {
      const step = await job.next()
      if (step.done) {
        assert.match(step.value, /9 messages/)
        assert.doesNotMatch(step.value, /sampled/)
        break
      }
      progress++
      assert.equal(calls, progress)
    }
    assert.ok(progress > 9)
    for (let i = 0; i < 9; i++) assert.ok(segments.includes('segment' + i))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('oversized records are visibly skipped and the next multilingual dialogue line remains intact', async () => {
  const root = await mkdtemp(join(tmpdir(), 'trails-skip-'))
  try {
    const dir = join(root, '.claude', 'projects', 'Test')
    const id = '12345678-1234-1234-1234-123456789001'
    await mkdir(dir, { recursive: true })
    const rows = [
      JSON.stringify({ type: 'user', message: { content: 'unexpected '.repeat(250000) } }),
      JSON.stringify({ type: 'assistant', message: { content: 'Prêt ✓' } }),
    ]
    await writeFile(join(dir, id + '.jsonl'), rows.join('\n'))
    const result = await conversationSummary(
      { ...session('history', 'history', ''), nativeId: id },
      [],
      async (_, data) => {
        assert.match(JSON.stringify(data), /Prêt ✓/)
        assert.doesNotMatch(JSON.stringify(data), /unexpected/)
        return { summary: 'Done' }
      },
      root,
    )
    assert.match(result, /Partial transcript.*2 MiB skipped/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a daily briefing never sends a title-only session as evidence of completed work', async () => {
  const rows = [session('Film', 'done', 'Reviewed narration'), session('Deploy', 'done', '')]
  const text = await dailyReview(
    rows,
    trail,
    async (_, data) => {
      assert.doesNotMatch(JSON.stringify(data), /Deploy/)
      return { items: [{ source: 1, kind: 'progress', text: 'Narration reviewed' }] }
    },
    now,
  )
  assert.equal(text.unverified[0].project, 'Deploy')
  assert.equal(text.items[0].project, 'Film')
  const empty = await dailyReview(
    [rows[1]],
    trail,
    async () => {
      throw Error('unexpected model call')
    },
    now,
  )
  assert.equal(empty.unverified[0].id, 'Deploy')
  assert.equal(empty.items.length, 0)
})

test('daily output is schema-constrained, grounded in the supplied sessions, and validated locally', async () => {
  const rows = [{ ...session('A', 'waiting'), branch: 'dev' }, session('B', 'working')]
  const item = { source: 1, kind: 'blocker', text: 'Check test results' }
  const result = await dailyReview(
    rows,
    trail,
    async (_, data, schema) => {
      assert.ok(schema)
      assert.deepEqual(
        (data as { reports: { source: number }[] }).reports.map((r) => r.source),
        [1, 2],
      )
      return { items: [item] }
    },
    now,
  )
  assert.deepEqual(result.items, [
    { id: 'A', project: 'A', branch: 'dev', kind: 'blocker', text: item.text },
  ])
  for (const items of [
    [],
    [null],
    [{ ...item, source: 3 }],
    [{ ...item, kind: 'other' }],
    [{ ...item, text: ' ' }],
    [{ ...item, project: 'Forged' }],
    Array(11).fill(item),
  ]) {
    await assert.rejects(
      dailyReview(rows, trail, async () => ({ items }), now),
      /briefing/i,
    )
  }
})
