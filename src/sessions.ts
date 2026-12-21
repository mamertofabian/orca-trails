import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { HostResult } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Session } from './protocol'

type Workspace = HostResult<'workspace.list'>['workspaces'][number]
type History = HostResult<'agent.listSessions'>['sessions'][number]
type Mapping = { id: string; agent: string; nativeId: string; parent?: string; itemId?: string }
type Live = {
  kind?: 'chat' | 'terminal'
  hostId?: string
  orcaSessionId: string | null
  paneKey: string
  worktreeId: string | null
  title: string | null
  workspace: string | null
  repo: string | null
  agent: string
  updatedAt: number
  lastAssistantMessage: string | null
  state: 'working' | 'blocked' | 'waiting' | 'done'
}

export function resolveCli(platform: string, userData?: string) {
  return platform === 'linux' && userData ? join(userData, 'linux-orca-cli-shim', 'orca') : 'orca'
}

// The CLI includes native chats and last replies. Its session IDs identify Orca
// conversations, never pass them to provider resume or insight lookup.
async function readLive(): Promise<{ agents: Live[]; truncated: boolean }> {
  const { stdout } = await promisify(execFile)(
    resolveCli(process.platform, process.env.ORCA_USER_DATA_PATH),
    ['agent', 'list', '--environment', 'local', '--json'],
    {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
      timeout: 4500,
      maxBuffer: 8 * 1024 * 1024,
    },
  )
  const reply = JSON.parse(stdout)
  if (!reply.ok || !Array.isArray(reply.result?.agents)) throw new Error('Invalid Orca agent list')
  return reply.result
}

// Read only provider and fork IDs for current local chats and history. This database belongs
// to Orca; missing files or schema changes leave history and chat rows separate.
async function mappings(live: Live[], history: History[]): Promise<Mapping[]> {
  const ids = live.filter(localChat).map((row) => row.orcaSessionId!)
  const nativeIds = history.filter((r) => r.hostId === 'local').map((r) => r.sessionId)
  if (!ids.length && !nativeIds.length) return []
  const root = process.env.ORCA_USER_DATA_PATH
  if (!root) throw Error('Orca profile unavailable')
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(join(root, 'agent-session-domain.db'), { readOnly: true })
  try {
    const rows = db
      .prepare(
        `SELECT session_id AS id, json_extract(record_json,'$.provider') AS agent, adopted_native_id AS nativeId, json_extract(record_json,'$.forkedFrom.sessionId') AS parent, json_extract(record_json,'$.forkedFrom.itemId') AS itemId
 FROM agent_session_records WHERE json_extract(record_json,'$.location.executionHostId')='local'
 AND adopted_native_id IS NOT NULL AND (session_id IN (${ids.map(() => '?').join(',')}) OR adopted_native_id IN (${nativeIds.map(() => '?').join(',')}))`,
      )
      .all(...ids, ...nativeIds)
    return rows as Mapping[]
  } finally {
    db.close()
  }
}
function localChat(row: Live) {
  return (
    row.kind === 'chat' && (!row.hostId || row.hostId === 'local') && Boolean(row.orcaSessionId)
  )
}

export function assemble(
  workspaces: Workspace[],
  history: History[],
  live: Live[],
  verified: Mapping[] = [],
): Session[] {
  const owners = new Map<string, Set<string>>()
  const mapped = new Map<string, Mapping>()
  for (const m of verified) {
    if (
      !m.nativeId ||
      !live.some((row) => localChat(row) && row.orcaSessionId === m.id && row.agent === m.agent)
    )
      continue
    const key = JSON.stringify(['local', m.agent, m.nativeId])
    const ids = owners.get(key) ?? new Set<string>()
    ids.add(m.id)
    owners.set(key, ids)
    mapped.set(m.id, m)
  }
  const merged = new Set<string>()
  const byId = new Map(workspaces.map((w) => [w.id, w]))
  const local = workspaces.filter((w) => !w.hostId || w.hostId === 'local')
  const entries: Session[] = []
  for (const row of live) {
    const key = row.worktreeId
    const path = key?.includes('::') ? key.slice(key.indexOf('::') + 2) : null
    const mapping = localChat(row) ? mapped.get(row.orcaSessionId!) : undefined
    const alias = mapping && JSON.stringify(['local', row.agent, mapping.nativeId])
    const mergedId = alias && owners.get(alias)?.size === 1 ? alias : undefined
    if (mergedId) merged.add(mergedId)
    const prior = mergedId
      ? history.find(
          (h) => h.hostId === 'local' && h.agent === row.agent && h.sessionId === mapping?.nativeId,
        )
      : undefined
    const ws = local.find((w) => w.id === key) ?? local.find((w) => w.path === path)
    entries.push({
      id: row.orcaSessionId ? 'orca:' + row.orcaSessionId : 'pane:' + row.paneKey,
      ...(row.paneKey && (!row.hostId || row.hostId === 'local') ? { paneKey: row.paneKey } : {}),
      ...(localChat(row) ? { canRename: true } : {}),
      ...(row.kind === 'chat' && row.title?.trim() ? { orcaTabTitle: row.title.trim() } : {}),
      ...(mergedId
        ? {
            nativeId: mapping!.nativeId,
            mergedId,
            ...(prior?.createdAt ? { createdAt: prior.createdAt } : {}),
          }
        : {}),
      title: row.title?.trim().slice(0, 320) || row.agent,
      project: ws?.project || row.repo || 'No project',
      ...(ws?.branch ? { branch: ws.branch } : {}),
      workspace: ws?.name || row.workspace || 'No workspace',
      workspaceId: ws?.id ?? null,
      agent: row.agent,
      state: row.state === 'blocked' ? 'waiting' : row.state,
      updatedAt: row.updatedAt,
      last: row.lastAssistantMessage?.trim().slice(0, 1200) || '',
    })
  }
  for (const row of history) {
    if (merged.has(JSON.stringify([row.hostId, row.agent, row.sessionId]))) continue
    const ws = row.workspaceId ? byId.get(row.workspaceId) : undefined
    entries.push({
      id: JSON.stringify([row.hostId, row.agent, row.sessionId]),
      nativeId: row.sessionId,
      ...(row.createdAt ? { createdAt: row.createdAt } : {}),
      title: row.title?.trim().slice(0, 320) || row.agent,
      project: ws?.project || 'No project',
      ...(row.branch ? { branch: row.branch } : {}),
      workspace: ws?.name || 'No workspace',
      workspaceId: ws?.id ?? null,
      agent: row.agent,
      state: 'history',
      running: row.running,
      updatedAt: row.updatedAt,
      last: '',
    })
  }
  const unique = new Map<string, Session>()
  for (const entry of entries.sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (!unique.has(entry.id)) unique.set(entry.id, entry)
  }
  const records = new Map(verified.map((m) => [m.id, m]))
  const uniqueOwners = new Map<string, number>()
  for (const m of verified) {
    const key = JSON.stringify(['local', m.agent, m.nativeId])
    uniqueOwners.set(key, (uniqueOwners.get(key) ?? 0) + 1)
  }
  function resolve(m: Mapping) {
    const key = JSON.stringify(['local', m.agent, m.nativeId])
    return unique.get('orca:' + m.id) ?? (uniqueOwners.get(key) === 1 ? unique.get(key) : undefined)
  }
  for (const fork of verified) {
    const owner = resolve(fork)
    if (owner) owner.orcaId = fork.id
    const source = fork.parent && records.get(fork.parent)
    if (!source || fork.agent !== source.agent) continue
    const child = resolve(fork),
      parent = resolve(source)
    if (child && parent && parent !== child) {
      child.forkParentId = parent.id
      if (typeof fork.itemId === 'string' && fork.itemId) child.forkItemId = fork.itemId
    }
  }
  return [...unique.values()]
}

export async function discover(
  orca: OrcaWorkerApi,
  liveSource = readLive,
  readMappings = mappings,
): Promise<{ sessions: Session[]; warnings: string[] }> {
  const warnings: string[] = []
  const [workspace, history, live] = await Promise.allSettled([
    orca.host.call('workspace.list'),
    orca.host.call('agent.listSessions', { limit: 200 }),
    liveSource(),
  ])
  if (workspace.status === 'rejected')
    warnings.push('Workspace list unavailable. Navigation disabled.')
  else if (workspace.value.truncated) warnings.push('Some workspaces were omitted by Orca.')
  if (history.status === 'rejected')
    warnings.push('History unavailable. Check Agent Session History and plugin access.')
  else if (history.value.truncated)
    warnings.push('Showing the latest ' + history.value.sessions.length + ' history entries.')
  if (live.status === 'rejected') {
    const code = live.reason?.code
    warnings.push(
      code === 'ENOENT'
        ? 'Open sessions unavailable. Orca IDE CLI executable unavailable.'
        : 'Open sessions unavailable. Check orca agent list --json.',
    )
  } else if (live.value.truncated) warnings.push('Some open sessions were omitted by Orca.')
  const open = live.status === 'fulfilled' ? live.value.agents : []
  let verified: Mapping[] = []
  try {
    verified = await readMappings(
      open,
      history.status === 'fulfilled' ? history.value.sessions : [],
    )
  } catch {
    warnings.push('Orca chat identities unavailable. History may include duplicates.')
  }
  return {
    sessions: assemble(
      workspace.status === 'fulfilled' ? workspace.value.workspaces : [],
      history.status === 'fulfilled' ? history.value.sessions : [],
      open,
      verified,
    ),
    warnings,
  }
}
