import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { generateTitle } from './title-source.ts'
import { semantic } from './ai.ts'
import type { Session } from './protocol'
const id = '01a27992-e600-7000-8000-000000000001'
const base: Session = {
  title: 'Please help',
  nativeId: id,
  id: 'session',
  agent: 'codex',
  workspaceId: null,
  workspace: 'dev',
  project: 'Film',
  state: 'history',
  last: '',
  updatedAt: 0,
}
async function fixture(fn: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'trails-source-'))
  try {
    await fn(root)
  } finally {
    await rm(root, { force: true, recursive: true })
  }
}
test('Codex uses only dialogue across bounded first and last chunks', () =>
  fixture(async (root) => {
    const dir = join(root, '.codex', 'sessions', '2026', '12', '15')
    await mkdir(dir, { recursive: true })
    const rows = [
      {
        type: 'response_item',
        payload: {
          role: 'developer',
          type: 'message',
          content: [{ type: 'input_text', text: 'private instruction' }],
        },
      },
      {
        type: 'response_item',
        payload: {
          role: 'user',
          type: 'message',
          content: [{ type: 'input_text', text: 'Adjust screen recording' }],
        },
      },
      {
        type: 'response_item',
        payload: { type: 'function_call_output', output: 'private tool result'.repeat(50000) },
      },
      {
        type: 'event_msg',
        payload: { type: 'task_complete', last_agent_message: 'Updated the bitrate' },
      },
    ]
    await writeFile(
      join(dir, 'rollout-2026-12-15T19-50-06-' + id + '.jsonl'),
      rows.map((r) => JSON.stringify(r)).join('\n'),
    )
    const result = await generateTitle(
      base,
      async (_, data) => {
        const text = JSON.stringify(data)
        assert.match(text, /screen recording/)
        assert.match(text, /bitrate/)
        assert.doesNotMatch(text, /private/)
        return { title: 'Adjust recording bitrate' }
      },
      root,
    )
    assert.equal(result, 'Adjust recording bitrate')
  }))
test('Claude text excludes reasoning, credentials and symlink targets', () =>
  fixture(async (root) => {
    const dir = join(root, '.claude', 'projects', '-film')
    await mkdir(dir, { recursive: true })
    const transcript = join(dir, id + '.jsonl')
    const sampleValue = 'privatecredential'
    const rows = [
      { type: 'user', message: { content: 'Normalize narration\nAPI_KEY=' + sampleValue } },
      {
        type: 'assistant',
        message: {
          content: [
            { type: 'thinking', text: 'private thoughts' },
            { type: 'text', text: 'Audio leveled' },
          ],
        },
      },
    ]
    await writeFile(transcript, rows.map((r) => JSON.stringify(r)).join('\n'))
    const s = { ...base, agent: 'claude' }
    await generateTitle(
      s,
      async (_, data) => {
        const text = JSON.stringify(data)
        assert.match(text, /Normalize narration/)
        assert.match(text, /Audio leveled/)
        assert.doesNotMatch(text, /private/)
        return { title: 'Normalize narration volume' }
      },
      root,
    )
    await rm(transcript)
    await symlink('/dev/null', transcript)
    await assert.rejects(generateTitle(s, async () => ({ title: 'Never reached' }), root))
  }))
test('live reply wins, original title remains searchable and unsafe output is refused', async () => {
  const s = {
    ...base,
    originalTitle: 'Clip contrast',
    nativeId: '../escape',
    last: 'Fixed gamma\nBearer privatecredential',
  }
  await generateTitle(s, async (_, data) => {
    const text = JSON.stringify(data)
    assert.match(text, /Fixed gamma/)
    assert.match(text, /Clip contrast/)
    assert.doesNotMatch(text, /privatecredential/)
    return { title: 'Fix gamma in clip' }
  })
  assert.deepEqual(await semantic('contrast', [s], async () => ({ terms: ['brightness'] })), [s.id])
  for (const title of [
    'New chat',
    '',
    'Rate limit exceeded',
    'API_KEY=privatecredential',
    'two\nlines',
    'x'.repeat(500),
  ])
    await assert.rejects(generateTitle(s, async () => ({ title })))
  await assert.rejects(
    generateTitle(s, async () => {
      throw Error('HTTP 429')
    }),
    /429/,
  )
})

test('rate-limit notices and generic titles alone do not trigger model generation', async () => {
  let calls = 0
  for (const last of [
    "You've hit your limit · resets tomorrow",
    '[429] Too many requests',
    'API Error: 429 quota exceeded',
  ]) {
    await assert.rejects(
      generateTitle({ ...base, nativeId: undefined, title: 'New chat', last }, async () => {
        calls++
        return { title: 'Unknown' }
      }),
      /No meaningful/,
    )
  }
  assert.equal(calls, 0)
})
test('weekly quota outcomes are preserved without guessing a successful run', async () => {
  assert.equal(
    await generateTitle(
      {
        ...base,
        title: 'This is an exampleapp sweep session.',
        last: "You've hit your weekly limit · resets tomorrow",
      },
      async () => {
        throw Error('no model needed')
      },
    ),
    'Sweep — Weekly limit reached',
  )
})
