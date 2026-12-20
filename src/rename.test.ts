import { test, assert } from 'orca/testing'
import { renameChat } from './rename'
import type { Session } from './protocol'
const chat: Session = {
  id: 'orca:00000000-0000-4000-8000-000000000002',
  agent: 'codex',
  title: 'old',
  workspaceId: 'one',
  workspace: 'Main',
  project: 'App',
  state: 'working',
  updatedAt: 1,
  last: '',
  canRename: true,
  nativeId: 'thread',
}
test('renames only a verified chat using its Orca ID and a single literal title', async () => {
  const calls: string[][] = []
  await renameChat(chat, 'New $name', async (args) => {
    calls.push(args)
    return JSON.stringify({ ok: true, result: { applied: true, name: 'New $name' } })
  })
  assert.deepEqual(calls, [
    [
      'chat',
      'rename',
      '--session',
      chat.id.slice(5),
      '--name',
      'New $name',
      '--environment',
      'local',
      '--json',
    ],
  ])
})
test('rejects unconfirmed rename targets and invalid titles before invoking the CLI', async () => {
  let calls = 0
  const run = async () => {
    calls++
    return ''
  }
  for (const s of [
    { ...chat, archived: true },
    { ...chat, state: 'history' as const },
    { ...chat, canRename: false },
    { ...chat, id: 'orca:' },
  ])
    await assert.rejects(renameChat(s, 'New', run))
  for (const title of ['  ', '--help', 'a\nb', 'a'.repeat(201)])
    await assert.rejects(renameChat(chat, title, run))
  assert.equal(calls, 0)
})
test('requires positive rename acknowledgement', async () => {
  await assert.rejects(
    renameChat(chat, 'New', async () => JSON.stringify({ ok: true, result: { applied: false } })),
  )
})
