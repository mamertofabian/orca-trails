import { assert, test, mountWorker, mockHost } from 'orca/testing'
import { focusSession, readConversation, selectedSession, observedFocus, locateChat } from './focus'
import type { Session } from './protocol'
const session: Session = {
  id: 'orca:one',
  title: 'demo',
  paneKey: 'tab:leaf',
  agent: 'codex',
  workspace: 'dev',
  workspaceId: 'w',
  project: 'project',
  state: 'working',
  updatedAt: 10,
  last: '',
}
test('only exact active panes match and archived or ambiguous panes do not', () => {
  assert.equal(selectedSession([session], 'tab', 'leaf'), session.id)
  assert.equal(selectedSession([session], 'tab', 'other'), null)
  assert.equal(selectedSession([{ ...session, archived: true }], 'tab', 'leaf'), null)
  assert.equal(selectedSession([session, { ...session, id: 'other' }], 'tab', 'leaf'), null)
  assert.equal(
    selectedSession(
      [{ ...session, paneKey: 'structured-agent-session-one:group' }],
      'structured-agent-session-one',
      null,
    ),
    session.id,
  )
})
test('terminal navigation resolves exact pane key and opens only the selected handle', async () => {
  const calls: string[][] = []
  const worker = await mountWorker(
    {
      default(orca) {
        orca.panels.handle('probe', () =>
          focusSession(orca, session, async (args) => {
            calls.push(args)
            return args[1] === 'list'
              ? {
                  terminals: [
                    { tabId: 'tab', leafId: 'other', handle: 'wrong' },
                    {
                      tabId: 'tab',
                      leafId: 'leaf',
                      handle: 'term_right',
                      executionHostId: 'local',
                    },
                  ],
                }
              : { focus: { navigated: true } }
          }),
        )
      },
    },
    { host: mockHost() },
  )
  assert.deepEqual(await worker.request('probe'), { opened: true, exact: true })
  assert.ok(calls[1].includes('term_right'))
  await worker.deactivate()
})
test('conversation reader excludes tools/system and refuses identity mismatches', async () => {
  const result = await readConversation(session, async () => ({
    orcaSessionId: 'one',
    entries: [
      { kind: 'message', role: 'system', text: 'hidden' },
      { kind: 'message', role: 'user', text: 'visible' },
    ],
  }))
  assert.deepEqual(result.messages, [{ role: 'user', text: 'visible' }])
  await assert.rejects(
    readConversation(session, async () => ({ orcaSessionId: 'different', entries: [] })),
  )
})

test('native chats open the workspace quietly and never switch a terminal', async () => {
  const host = mockHost({ results: { 'workspace.readContext': null, 'workspace.open': { opened: true } } })
  const worker = await mountWorker(
    {
      default(orca) {
        orca.panels.handle('probe', () =>
          focusSession(
            orca,
            { ...session, paneKey: 'structured-agent-session-one:group' },
            async () => {
              throw Error('no CLI call expected')
            },
          ),
        )
      },
    },
    { host },
  )
  const result = (await worker.request('probe')) as Awaited<ReturnType<typeof focusSession>>
  assert.equal(result.opened, true)
  assert.equal(result.exact, false)
  assert.equal(result.message, undefined)
  assert.deepEqual(host.callsOf('workspace.open'), [{ workspaceId: 'w' }])
  await worker.deactivate()
})
test('repeated chat clicks leave the focused workspace in place without claiming exact focus', async () => {
  const host = mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'w', branch: 'main', displayName: 'dev', terminals: [] },
      'workspace.open': { opened: true },
    },
  })
  const worker = await mountWorker(
    {
      default(orca) {
        orca.panels.handle('probe', () =>
          focusSession(orca, { ...session, paneKey: 'structured-agent-session-one:group' }),
        )
      },
    },
    { host },
  )
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await worker.request('probe'), { opened: true, exact: false })
  assert.deepEqual(host.callsOf('workspace.open'), [])
  await worker.deactivate()
})
test('profile metadata identifies active panes and locates duplicate chat titles in another workspace', async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { DatabaseSync } = await import('node:sqlite')
  const root = await mkdtemp(join(tmpdir(), 'focus-test-'))
  try {
    const dir = join(root, 'profiles', 'local')
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(root, 'orca-profile-index.json'),
      JSON.stringify({ activeProfileId: 'local' }),
    )
    const db = new DatabaseSync(join(dir, 'profile-state.db'))
    try {
      db.exec('CREATE TABLE profile_state_document_parts(domain,part_key,payload)')
      const add = (parts: string[], value: unknown) =>
        db
          .prepare('INSERT INTO profile_state_document_parts VALUES (?,?,?)')
          .run('workspaceSession', JSON.stringify(parts), JSON.stringify(value))
      add(['activeWorktreeId'], 'w')
      add(['activeWorkspaceExecutionHostId'], 'local')
      add(['activeGroupIdByWorktree', 'w'], 'foreground')
      add(
        ['tabGroups', 'w'],
        [
          { id: 'background', activeTabId: 'tab' },
          { id: 'foreground', activeTabId: 'structured-agent-session-one' },
        ],
      )
      add(['terminalLayoutsByTabId', 'tab'], { activeLeafId: 'leaf' })
      const target = 'structured-agent-session-two'
      add(
        ['tabGroups', 'other'],
        [
          { id: 'right', activeTabId: 'editor', tabOrder: ['file', 'terminal', target, 'editor'] },
          {
            id: 'left',
            activeTabId: 'structured-agent-session-three',
            tabOrder: ['structured-agent-session-three'],
          },
        ],
      )
      add(['activeGroupIdByWorktree', 'other'], 'left')
      add(['tabGroupLayouts', 'other'], {
        type: 'split',
        direction: 'horizontal',
        first: { type: 'leaf', groupId: 'left' },
        second: { type: 'leaf', groupId: 'right' },
      })
      add(
        ['unifiedTabs', 'other'],
        [
          ...['file', 'editor', 'terminal'].map((id) => ({ id, groupId: 'right' })),
          {
            id: target,
            entityId: 'two',
            groupId: 'right',
            contentType: 'agent-session',
            label: 'Review  task',
          },
          {
            id: 'structured-agent-session-three',
            entityId: 'three',
            groupId: 'left',
            contentType: 'agent-session',
            label: 'Review task',
          },
        ],
      )
    } finally {
      db.close()
    }
    const chat = { ...session, id: 'orca:chat', paneKey: 'structured-agent-session-one:group' }
    assert.equal(await observedFocus([session, chat], root), chat.id)
    assert.equal(await observedFocus([session], root), null)
    const target = { ...session, id: 'orca:two', paneKey: 'structured-agent-session-two:group' }
    const located = await locateChat(target, root)
    assert.equal(located.unique, false)
    assert.equal(located.here, false)
    assert.deepEqual(located.guide, {
      pane: 'Right',
      position: 3,
      total: 4,
      title: 'Review task',
    })
    await assert.rejects(locateChat({ ...target, id: 'orca:wrong' }, root))
    assert.equal(
      (await locateChat(
        {
          ...target,
          id: 'orca:three',
          paneKey: 'structured-agent-session-three:group',
        },
        root,
      )).guide,
      null,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
