import { modelUrl } from './model-url.ts'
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

test('model endpoints accept a server, API base or full completions URL', () => {
  for (const suffix of ['', '/', '/v1/', '/v1/chat/completions']) {
    assert.equal(
      modelUrl(' https://desktop.example.ts.net:9443' + suffix + ' '),
      'https://desktop.example.ts.net:9443/v1/chat/completions',
    )
  }
  assert.equal(modelUrl('http://localhost:8080'), 'http://localhost:8080/v1/chat/completions')
  for (const bad of [
    '',
    'http://desktop.local',
    'file:///v1',
    'https://user:pass@host',
    'https://host/v1?token=secret',
    'https://host/#token',
    'https://host/v1?key',
  ]) {
    assert.throws(() => modelUrl(bad), /URL|HTTPS/)
  }
})

test('hosted requests use a bearer header and a named model without llama.cpp options', async () => {
  const { modelAt } = await import('./ai.ts')
  const calls: RequestInit[] = []
  const send = async (_url: string, options: RequestInit) => {
    calls.push(options)
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{}' } }] })
  }
  await modelAt('https://example.org/api/v1', 'org/model', 'test-secret', send)('Test', {})
  await modelAt('http://localhost:1234', undefined, undefined, send)('Test', {})
  assert.equal(new Headers(calls[0].headers).get('Authorization'), 'Bearer test-secret')
  assert.equal(calls[0].redirect, 'error')
  assert.ok(!String(calls[0].body).includes('test-secret'))
  assert.equal(JSON.parse(String(calls[0].body)).model, 'org/model')
  assert.ok(!String(calls[0].body).includes('chat_template_kwargs'))
  assert.equal(new Headers(calls[1].headers).get('Authorization'), null)
  assert.equal(JSON.parse(String(calls[1].body)).chat_template_kwargs.enable_thinking, false)
})

test('the normalized model URL always fits the saved setting', () => {
  const origin = 'https://example.com/'
  const longest = origin + 'x'.repeat(512 - origin.length - '/chat/completions'.length)
  const saved = modelUrl(longest)
  assert.equal(modelUrl(saved), saved)
  assert.throws(() => modelUrl(longest + 'x'), /URL/)
})
