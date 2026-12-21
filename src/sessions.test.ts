import { canResume } from './resume'
import { assert, test, mockHost, mountWorker } from 'orca/testing'
import { assemble, discover, resolveCli } from './sessions'

const ws = {
  id: 'opaque',
  name: 'dev',
  project: 'App',
  hostId: 'local',
  kind: 'worktree' as const,
  branch: 'dev',
  path: '/app',
}
const past = {
  sessionId: 'thread',
  agent: 'codex',
  updatedAt: 123,
  workspaceId: 'opaque',
  hostId: 'local',
  branch: 'dev',
  title: 'History',
  createdAt: 1,
  messageCount: 3,
  totalTokens: 50,
  running: false,
}
const chat = {
  orcaSessionId: 'chat',
  worktreeId: 'repo::/app',
  workspace: 'dev',
  repo: 'App',
  agent: 'codex',
  state: 'blocked' as const,
  updatedAt: 124,
  title: 'Question',
  lastAssistantMessage: 'Please review',
  paneKey: 'chat:1',
}

test('maps local chats by checkout path and distinguishes Orca IDs from provider IDs', () => {
  const [open, history] = assemble([ws], [past], [chat])
  assert.equal(open.state, 'waiting')
  assert.equal(open.workspaceId, 'opaque')
  assert.equal(open.last, 'Please review')
  assert.equal(open.nativeId, undefined)
  assert.equal(history.nativeId, 'thread')
  assert.equal(history.project, 'App')
})
test('remote and unmapped worktrees are never guessed from a branch name', () => {
  const [open, history] = assemble(
    [{ ...ws, hostId: 'ssh:h' }],
    [{ ...past, workspaceId: null }],
    [chat],
  )
  assert.equal(open.workspaceId, null)
  assert.equal(history.workspaceId, null)
})
test('a conversation in two panes has one stable trail node', () => {
  const sessions = assemble([ws], [], [chat, { ...chat, paneKey: 'other' }])
  assert.equal(sessions.length, 1)
  assert.equal(sessions[0].id, assemble([ws], [], [{ ...chat, paneKey: 'other' }])[0].id)
})

test('reports failure to collect open chats and keeps available history', async () => {
  const host = mockHost({
    results: {
      'workspace.list': { workspaces: [ws], truncated: false },
      'agent.listSessions': { sessions: [past], truncated: true },
    },
  })
  const worker = await mountWorker(
    {
      default(orca) {
        orca.panels.handle('probe', () =>
          discover(
            orca,
            async () => {
              throw Error('Unavailable')
            },
            async () => [],
          ),
        )
      },
    },
    { host },
  )
  const reply = (await worker.request('probe')) as Awaited<ReturnType<typeof discover>>
  assert.equal(reply.sessions[0].nativeId, 'thread')
  assert.equal(reply.warnings.length, 2)
  assert.deepEqual(host.refusals, [])
  await worker.deactivate()
})

test('uses the Orca IDE shim when Linux PATH contains the unrelated screen reader', () => {
  assert.equal(
    resolveCli('linux', '/home/test/.config/orca'),
    '/home/test/.config/orca/linux-orca-cli-shim/orca',
  )
  assert.equal(resolveCli('darwin', '/Library/Orca'), 'orca')
})

test('consolidates an open native chat with its verified provider session only', () => {
  const mapped = { ...chat, kind: 'chat' as const, hostId: 'local' }
  const rows = assemble(
    [ws],
    [
      past,
      { ...past, agent: 'claude' },
      { ...past, hostId: 'ssh:server' },
      { ...past, sessionId: 'other', title: chat.title },
    ],
    [mapped],
    [{ id: 'chat', agent: 'codex', nativeId: 'thread' }],
  )
  assert.equal(rows.length, 4)
  assert.equal(rows[0].canRename, true)
  assert.equal(rows[0].id, 'orca:chat')
  assert.equal(rows[0].nativeId, 'thread')
  assert.equal(rows[0].mergedId, JSON.stringify(['local', 'codex', 'thread']))
  assert.equal(rows[0].createdAt, past.createdAt)
  assert.equal(rows[0].last, chat.lastAssistantMessage)
})
test('ambiguous mappings, terminal sessions and mismatched agents keep separate history', () => {
  for (const [agent, kind] of [
    ['other', 'chat'],
    ['codex', 'terminal'],
    ['codex', 'chat'],
  ] as const) {
    const ids = agent === 'codex' && kind === 'chat' ? ['chat', 'chat2'] : ['chat']
    const rows = assemble(
      [ws],
      [past],
      ids.map((orcaSessionId) => ({ ...chat, orcaSessionId, kind })),
      ids.map((id) => ({ id, agent, nativeId: 'thread' })),
    )
    assert.equal(rows.length, ids.length + 1)
    if (kind === 'terminal') assert.ok(!rows[0].canRename)
    assert.equal(rows[0].mergedId, undefined)
  }
})

test('workspace labels do not replace the live or recorded Git branch', () => {
  const [open, record] = assemble(
    [{ ...ws, name: 'Review queue', branch: 'feature/reader' }],
    [{ ...past, branch: 'release/v2' }],
    [chat],
  )
  assert.equal(open.branch, 'feature/reader')
  assert.equal(record.branch, 'release/v2')
  assert.equal(record.workspace, 'Review queue')
  const [folder] = assemble([{ ...ws, branch: null, name: 'Drafts' }], [], [chat])
  assert.ok(!folder.branch)
})
test('verified native fork maps across history and open sessions', () => {
  const rows = assemble(
    [ws],
    [past, { ...past, sessionId: 'child' }],
    [{ ...chat, kind: 'chat' }],
    [
      { id: 'chat', agent: 'codex', nativeId: 'thread' },
      { id: 'new', agent: 'codex', nativeId: 'child', parent: 'chat', itemId: 'review' },
    ],
  )
  assert.equal(rows[0].paneKey, chat.paneKey)
  assert.equal(rows[1].forkParentId, 'orca:chat')
  assert.equal(rows[1].forkItemId, 'review')
  assert.equal(rows[1].orcaId, 'new')
})

test('only live chat rows carry an Orca tab title for display', () => {
  const [open, terminal, history] = assemble([ws], [past], [
    { ...chat, kind: 'chat', title: '  Current tab  ' },
    { ...chat, kind: 'terminal', orcaSessionId: 'term', paneKey: 'term:1' },
  ])
  assert.equal(open.orcaTabTitle, 'Current tab')
  assert.equal(terminal.orcaTabTitle, undefined)
  assert.equal(history.orcaTabTitle, undefined)
})

test('only closed history sessions offer Resume when a terminal has a separate history row', () => {
  const [running] = assemble([ws], [{ ...past, running: true }], [])
  const [closed] = assemble([ws], [past], [])
  assert.equal(canResume(running), false)
  assert.equal(canResume(closed), true)
})
