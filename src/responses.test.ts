import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { response, responses } from './responses.ts'
import type { Session } from './protocol'

const chat: Session = {
  id: 'orca:main',
  nativeId: 'thread',
  project: 'Docs',
  workspace: 'Docs',
  workspaceId: 'docs',
  title: 'Review',
  state: 'done',
  last: '',
  agent: 'codex',
  updatedAt: 1,
}
async function fixture(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'responses-'))
  try {
    const db = new DatabaseSync(join(root, 'agent-session-domain.db'))
    try {
      db.exec(`
 CREATE TABLE agent_session_records(session_id,record_json,adopted_native_id);
 INSERT INTO agent_session_records VALUES ('main','{"provider":"codex","location":{"executionHostId":"local"}}','thread');
 CREATE TABLE journal_chat_state(session_id,epoch);
 INSERT INTO journal_chat_state VALUES ('main','new');
 CREATE TABLE journal_items(session_id,epoch,item_id,ordinal,hidden,root,subagent_row,kind,message_role,payload_json);
 `)
      const add = db.prepare('INSERT INTO journal_items VALUES (?,?,?,?,?,?,?,?,?,?)')
      function insert(
        n: number,
        {
          session = 'main',
          epoch = 'new',
          hidden = 0,
          root = 1,
          sub = 0,
          kind = 'message',
          role = 'assistant',
          text = 'Reply ' + n,
        } = {},
      ) {
        const id = 'item-' + n
        add.run(
          session,
          epoch,
          id,
          n,
          hidden,
          root,
          sub,
          kind,
          role,
          JSON.stringify({
            itemId: id,
            observedAt: n + 5,
            body: {
              kind,
              role,
              blocks: [
                { type: 'thinking', text: 'private' },
                { type: 'text', text },
                { type: 'tool_result', text: 'private' },
              ],
            },
          }),
        )
      }
      for (let n = 0; n < 17; n++)
        insert(
          n,
          n === 8
            ? {
                text: 'A common phrase from the original prompt\nA unique conclusion from this particular reply',
              }
            : {},
        )
      insert(17, { text: 'z'.repeat(120010) })
      insert(18, { session: 'other' })
      insert(19, { epoch: 'old' })
      insert(20, { hidden: 1 })
      insert(21, { root: 0 })
      insert(22, { sub: 1 })
      insert(23, { kind: 'tool-call' })
      insert(24, { role: 'user', text: 'A common phrase from the original prompt' })
      insert(25, { text: '' })
    } finally {
      db.close()
    }
    await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
test('pages only eligible assistant replies newest first, without tool or hidden content', () =>
  fixture(async (root) => {
    const first = await responses(chat, undefined, root)
    assert.equal(first.items.length, 15)
    assert.equal(first.items[0].itemId, 'item-17')
    assert.ok(first.items[0].preview.length < 300)
    assert.equal(first.items[1].preview, 'Reply 16')
    assert.equal(first.items[1].at, 21)
    const second = await responses(chat, first.before, root)
    assert.deepEqual(
      second.items.map((x) => x.itemId),
      ['item-2', 'item-1', 'item-0'],
    )
    assert.equal(second.before, undefined)
  }))
test('exact reads enforce session, visibility, role and size limits', () =>
  fixture(async (root) => {
    assert.deepEqual(await response(chat, 'item-0', root), {
      text: 'Reply 0',
      next: 'item-1',
      at: 5,
      limited: false,
    })
    const huge = await response(chat, 'item-17', root)
    assert.equal(huge.text.length, 120000)
    assert.equal(huge.limited, true)
    for (let n = 18; n <= 25; n++) await assert.rejects(response(chat, 'item-' + n, root))
    await assert.rejects(responses(chat, -1, root))
  }))
test('history uses a verified local native identity and rejects mismatched mapping', () =>
  fixture(async (root) => {
    const history: Session = {
      ...chat,
      id: JSON.stringify(['local', 'codex', 'thread']),
      state: 'history',
      orcaId: 'main',
    }
    assert.equal((await response(history, 'item-1', root)).text, 'Reply 1')
    await assert.rejects(response({ ...history, nativeId: 'other' }, 'item-1', root))
    await assert.rejects(response({ ...history, agent: 'claude' }, 'item-1', root))
    await assert.rejects(response({ ...history, nativeId: undefined }, 'item-1', root))
  }))

test('opens an older response in context with precise adjacent visible reply targets', () =>
  fixture(async (root) => {
    const result = await response(chat, 'item-15', root)
    assert.equal(result.previous, 'item-14')
    assert.equal(result.next, 'item-16')
    assert.equal((await response(chat, 'item-17', root)).next, undefined)
  }))

test('native Find hints skip repeated passages and do not match other visible messages', async () => {
  const { findPhrase } = await import('./responses.ts')
  const common = 'This is a very common phrase for all the updates'
  const distinct = 'Changing the narration fixes this particular transition'
  assert.equal(
    findPhrase(common + '\n' + distinct, (p) => p !== common),
    distinct,
  )
  assert.equal(
    findPhrase(common, () => false),
    undefined,
  )
  assert.equal(
    findPhrase('api_key=secret', () => true),
    undefined,
  )
})

test('search hints discard text shared with the original prompt', () =>
  fixture(async (root) => {
    assert.equal(
      (await response(chat, 'item-8', root)).findText,
      'A unique conclusion from this particular reply',
    )
  }))
