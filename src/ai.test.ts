import assert from 'node:assert/strict'
import { test } from 'node:test'
import { semantic, summarize } from './ai.ts'
import type { Session } from './protocol'

function item(title: string): Session {
  return {
    id: title,
    title,
    agent: 'codex',
    workspaceId: 'private',
    project: 'Demo',
    workspace: 'main',
    updatedAt: 10,
    state: 'history',
    last: '',
  }
}

test('semantic retrieval ranks a literal title before synonyms and excludes unrelated sessions', async () => {
  const rows = ['Fix captions', 'Audio mixer', 'Sound levels'].map(item)
  const ids = await semantic('sound', rows, async (_, data) => {
    assert.deepEqual(data, { query: 'sound' })
    return { terms: ['audio', 'volume'] }
  })
  assert.deepEqual(ids, ['Sound levels', 'Audio mixer'])
})

test('summary uses excerpts and notes without workspace or provider IDs', async () => {
  const result = await summarize(
    { ...item('Voiceover'), last: 'Review pending', nativeId: 'sensitive' },
    [{ title: 'Clip', date: '', prompt: 'Cut silence', summary: 'Trimmed intro', tags: [] }],
    async (_, data) => {
      const text = JSON.stringify(data)
      assert.doesNotMatch(text, /private|sensitive/)
      assert.match(text, /Trimmed intro/)
      assert.match(text, /Review pending/)
      return { summary: 'Intro cut. Review pending.' }
    },
  )
  assert.equal(result, 'Intro cut. Review pending.')
})

test('malformed local responses never masquerade as summaries or no search matches', async () => {
  await assert.rejects(
    semantic('music', [item('clip')], async () => ({ terms: [] })),
    /terms/,
  )
  await assert.rejects(
    summarize(item('Music'), [], async () => ({ summary: ' ' })),
    /summary/,
  )
})
test('question filler does not retrieve unrelated conversations', async () => {
  const ids = await semantic(
    'Where did I edit the sound?',
    [item('Where did I put the keys'), item('Audio levels')],
    async () => ({ terms: ['audio'] }),
  )
  assert.deepEqual(ids, ['Audio levels'])
})
