import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { HostResult } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Session, PairedEnvironment } from './protocol'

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
type Host = { id: string; name: string; kind: string }
type LivePage = {
  hosts?: Host[]
  hostListUnavailable?: boolean
  agents: Live[]
  truncated: boolean
}
async function cli(args: string[], signal?: AbortSignal) {
  const { stdout } = await promisify(execFile)(
    resolveCli(process.platform, process.env.ORCA_USER_DATA_PATH),
    [...args, '--json'],
    {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
      signal,
      timeout: 4500,
      maxBuffer: 8 * 1024 * 1024,
    },
  )
  const reply = JSON.parse(stdout)
  if (!reply.ok || !reply.result) throw Error('Orca CLI request failed')
  return reply.result
}

async function readLive(environment = 'local', signal?: AbortSignal): Promise<LivePage> {
  const result = await cli(['agent', 'list', '--environment', environment], signal)
  if (!Array.isArray(result.agents)) throw Error('Invalid Orca agent list')
  if (environment !== 'local') return result
  // host list reads registrations without dialing the saved servers.
  try {
    const { hosts } = await cli(['host', 'list'])
    if (!Array.isArray(hosts)) throw Error('Invalid host list')
    return { ...result, hosts }
  } catch {
    return { ...result, hostListUnavailable: true }
  }
}

function workspaceFor(row: Live, workspaces: Workspace[]) {
  const key = row.worktreeId
  const path = key?.includes('::') ? key.slice(key.indexOf('::') + 2) : null
  const scope = workspaces.filter((w) => (w.hostId || 'local') === (row.hostId || 'local'))
  const samePath = scope.filter((w) => w.path === path)
  return scope.find((w) => w.id === key) ?? (samePath.length === 1 ? samePath[0] : undefined)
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
  const entries: Session[] = []
  for (const row of live) {
    const mapping = localChat(row) ? mapped.get(row.orcaSessionId!) : undefined
    const alias = mapping && JSON.stringify(['local', row.agent, mapping.nativeId])
    const mergedId = alias && owners.get(alias)?.size === 1 ? alias : undefined
    if (mergedId) merged.add(mergedId)
    const prior = mergedId
      ? history.find(
          (h) => h.hostId === 'local' && h.agent === row.agent && h.sessionId === mapping?.nativeId,
        )
      : undefined
    const remoteHost = row.hostId && row.hostId !== 'local' ? row.hostId : undefined
    const ws = workspaceFor(row, workspaces)
    const id = row.orcaSessionId ? 'orca:' + row.orcaSessionId : 'pane:' + row.paneKey
    entries.push({
      id: remoteHost ? JSON.stringify(['remote', remoteHost, id]) : id,
      ...(remoteHost ? { remoteHost } : {}),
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
    const candidate = row.workspaceId ? byId.get(row.workspaceId) : undefined
    const ws = candidate && (candidate.hostId || 'local') === row.hostId ? candidate : undefined
    const remoteHost = row.hostId && row.hostId !== 'local' ? row.hostId : undefined
    entries.push({
      id: JSON.stringify([row.hostId, row.agent, row.sessionId]),
      ...(remoteHost ? { remoteHost } : { nativeId: row.sessionId }),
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
): Promise<{ sessions: Session[]; warnings: string[]; environments?: PairedEnvironment[] }> {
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
  const page = live.status === 'fulfilled' ? live.value : undefined
  const spaces = workspace.status === 'fulfilled' ? workspace.value.workspaces : []
  const open = [...(page?.agents ?? [])]
  if (page?.hostListUnavailable)
    warnings.push('Remote host names and paired server settings unavailable.')
  const { environments, labels } = await collectRemote(
    orca,
    spaces,
    page,
    open,
    warnings,
    liveSource,
  )
  let verified: Mapping[] = []
  try {
    verified = await readMappings(
      open,
      history.status === 'fulfilled' ? history.value.sessions : [],
    )
  } catch {
    warnings.push('Orca chat identities unavailable. History may include duplicates.')
  }
  const sessions = assemble(
    spaces,
    history.status === 'fulfilled' ? history.value.sessions : [],
    open,
    verified,
  )
  const standalone = new Map(environments.map(e => ['runtime:' + encodeURIComponent(e.id), e.id]))
  for (const session of sessions) {
    if (!session.remoteHost) continue
    const environment = standalone.get(session.remoteHost)
    if (environment) session.pairedEnvironment = environment
    session.remoteHost = labels.get(session.remoteHost) || session.remoteHost
  }
  return { sessions, warnings, ...(environments.length ? { environments } : {}) }
}

// A malformed remote response must not prevent showing sessions from other hosts.
function validAgent(row: Live) {
  return (
    row &&
    typeof row.agent === 'string' &&
    typeof row.paneKey === 'string' &&
    (row.orcaSessionId == null || typeof row.orcaSessionId === 'string') &&
    [row.title, row.worktreeId, row.workspace, row.repo, row.lastAssistantMessage].every(
      (value) => value == null || typeof value === 'string',
    ) &&
    Number.isFinite(row.updatedAt) &&
    ['working', 'waiting', 'done', 'blocked'].includes(row.state)
  )
}

// SSH targets belong to the desktop runtime. Paired runtimes require a separate
// CLI request and report their own machine as "local" in that response.
async function collectRemote(
  orca: OrcaWorkerApi,
  spaces: Workspace[],
  page: LivePage | undefined,
  open: Live[],
  warnings: string[],
  list: typeof readLive,
) {
  const remote = spaces.filter((w) => w.hostId && w.hostId !== 'local')
  const hosts = new Set(remote.map((w) => w.hostId!))
  const labels = new Map<string, string>()
  const environments: PairedEnvironment[] = []
  const selected = await orca.storage.get('paired-environments').catch(() => {
    warnings.push('Could not read paired server preferences.')
    return null
  })
  for (const host of page?.hosts ?? []) {
    if (host.kind !== 'environment' && host.kind !== 'ssh') continue
    const key = (host.kind === 'ssh' ? 'ssh:' : 'runtime:') + encodeURIComponent(host.id)
    labels.set(key, host.name)
    if (host.kind !== 'environment' || hosts.has(key)) continue
    const enabled = Array.isArray(selected) && selected.includes(host.id)
    environments.push({ id: host.id, name: host.name, enabled })
    if (enabled) hosts.add(key)
  }
  const runtimeSignal = AbortSignal.timeout(4500)
  const runtimes = [...hosts].filter(
    (h) => h.startsWith('runtime:') && h !== 'runtime:unresolved-owner',
  )
  await limited(runtimes, async (host) => {
    try {
      const environment = decodeURIComponent(host.slice('runtime:'.length))
      if (!environment || environment === 'local' || environment.startsWith('-')) throw Error()
      runtimeSignal.throwIfAborted()
      const result = await list(environment, runtimeSignal)
      if (!result.agents.every(validAgent)) throw Error('Invalid remote agent data')
      for (const row of result.agents) {
        if (row.hostId && row.hostId !== 'local' && row.hostId !== host) continue
        open.push({ ...row, hostId: host })
      }
      if (result.truncated) warnings.push('Some remote sessions were omitted by Orca.')
    } catch {
      warnings.push('A paired Orca environment is unavailable. Check the connection and refresh.')
    }
  })

  // Query the exact workspace when the runtime did not publish its live rows.
  // A provider session ID from agents.list is not a local Orca conversation ID.
  const signal = AbortSignal.timeout(3000)
  const covered = new Set(open.map((row) => workspaceFor(row, remote)?.id))
  let failed = 0,
    unidentified = 0,
    capped = false
  await limited(
    remote.filter((w) => !covered.has(w.id)),
    async (ws) => {
      try {
        signal.throwIfAborted()
        const { agents } = await orca.host.call('agents.list', { workspaceId: ws.id }, { signal })
        if (agents.length >= 50) capped = true
        for (const agent of agents) {
          const key = agent.sessionId || agent.terminalId
          if (!key) {
            unidentified++
            continue
          }
          open.push({
            hostId: ws.hostId!,
            worktreeId: ws.id,
            orcaSessionId: null,
            paneKey: JSON.stringify([
              ws.id,
              agent.agent,
              agent.sessionId ? 'session' : 'terminal',
              key,
            ]),
            agent: agent.agent || 'unknown',
            state: agent.state,
            updatedAt: agent.stateStartedAt,
            title: agent.title || agent.task?.title || null,
            workspace: ws.name,
            repo: ws.project ?? null,
            lastAssistantMessage: null,
          })
        }
      } catch {
        failed++
      }
    },
  )
  if (capped) warnings.push('Orca returns up to 50 agents per remote workspace lookup.')
  if (failed)
    warnings.push(
      'Remote workspace lookups failed: ' + failed + '. Check the connection and refresh.',
    )
  if (unidentified) warnings.push('Orca omitted stable IDs for ' + unidentified + ' remote agents.')
  return { environments, labels }
}

async function limited<T>(values: T[], run: (value: T) => Promise<void>) {
  let cursor = 0
  await Promise.all(
    Array.from({ length: Math.min(values.length, 4) }, async () => {
      while (cursor < values.length) await run(values[cursor++])
    }),
  )
}
