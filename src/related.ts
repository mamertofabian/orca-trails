import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Session } from './protocol'
import { resolveCli } from './sessions'

async function runCli(args: string[]): Promise<string> {
  const cli = resolveCli(process.platform, process.env.ORCA_USER_DATA_PATH)
  const { stdout } = await promisify(execFile)(cli, args, {
    timeout: 7000,
    maxBuffer: 1024 * 1024,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
  })
  return stdout
}

// Orca's plugin agent.launch starts a terminal. Only a native chat has a
// stable Orca session ID before the first human message, so request one explicitly.
export async function launchRelated(
  orca: OrcaWorkerApi,
  parent: Session,
  run = runCli,
): Promise<Session> {
  if (!orca.grantedCapabilities.includes('agent:launch'))
    throw Error('Approve agent launch access in Orca first.')
  if (parent.archived || !parent.workspaceId || !['claude', 'codex'].includes(parent.agent))
    throw Error('Choose a Claude or Codex session in a current workspace.')
  const { workspaces } = await orca.host.call('workspace.list')
  const ws = workspaces.find((w) => w.id === parent.workspaceId)
  if (!ws || (ws.hostId && ws.hostId !== 'local')) throw Error('A local workspace is required.')
  const selector = /^(identity|id|folder):/.test(ws.id)
    ? ws.id
    : ws.id.includes('::')
      ? 'id:' + ws.id
      : 'path:' + ws.path
  let reply
  try {
    reply = JSON.parse(
      await run([
        'agent',
        'launch',
        '--agent',
        parent.agent,
        '--worktree',
        selector,
        '--surface',
        'chat',
        '--focus',
        '--environment',
        'local',
        '--json',
      ]),
    )
  } catch {
    throw Error('Could not confirm launch. Check the workspace before trying again.')
  }
  const outcome = reply?.result?.outcome ?? reply?.result?.launch?.outcome
  if (outcome?.kind === 'terminal')
    throw Error(
      'Orca opened a terminal instead of a chat. Link it manually after the first message.',
    )
  if (
    !reply?.ok ||
    outcome?.kind !== 'structured' ||
    typeof outcome.sessionId !== 'string' ||
    !outcome.sessionId.trim() ||
    'orca:' + outcome.sessionId === parent.id
  )
    throw Error('Missing new chat ID. Check the workspace and link manually if the chat opened.')
  const now = Date.now()
  return {
    createdAt: now,
    id: 'orca:' + outcome.sessionId,
    title: 'New ' + parent.agent + ' chat',
    agent: parent.agent,
    workspaceId: ws.id,
    project: parent.project,
    workspace: ws.name || parent.workspace,
    ...(ws.branch ? { branch: ws.branch } : {}),
    updatedAt: now,
    state: 'done',
    last: '',
  }
}
