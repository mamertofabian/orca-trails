import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { join, basename } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Session } from './protocol'
import { resolveCli } from './sessions'
import { encoder } from './archive-encoder'

type Space = {
  id: string
  name: string
  project?: string | null
  path: string
  hostId: string | null
}
type Hit = {
  title: string
  agent: string
  sessionId: string
  cwd?: string
  branch?: string
  updatedAt?: string
  evidence?: { snippet?: string }
  excerpt?: string
}
type Results = { sessions: Session[]; warnings: string[]; cursor?: string }

export function archiveRows(
  hits: Hit[],
  spaces: Space[],
  project: string,
  tools: string[],
  projects: string[],
): Session[] {
  const byPath = new Map(
    spaces.filter((s) => !s.hostId || s.hostId === 'local').map((s) => [s.path, s]),
  )
  const result = new Map<string, Session>()
  for (const h of hits) {
    if (!h.sessionId || !h.agent || tools.includes(h.agent.toLowerCase())) continue
    const ws = h.cwd ? byPath.get(h.cwd) : undefined
    const name = ws?.project || (h.cwd && basename(h.cwd)) || 'No project'
    if (projects.includes(name) || (project && project !== name)) continue
    const id = JSON.stringify(['local', h.agent, h.sessionId])
    if (result.has(id)) continue
    const snippet = (h.evidence?.snippet || h.excerpt || '').trim().slice(0, 420)
    result.set(id, {
      id,
      nativeId: h.sessionId,
      agent: h.agent,
      project: name,
      workspace: ws?.name || 'No workspace',
      workspaceId: ws?.id ?? null,
      title: h.title?.trim().slice(0, 320) || h.agent,
      updatedAt: Date.parse(h.updatedAt || '') || 0,
      state: 'history',
      last: '',
      ...(h.branch ? { branch: h.branch } : {}),
      ...(snippet ? { searchSnippet: snippet } : {}),
    })
  }
  return [...result.values()]
}
async function run(args: string[]) {
  try {
    return (
      await promisify(execFile)(
        resolveCli(process.platform, process.env.ORCA_USER_DATA_PATH),
        args,
        {
          timeout: 15000,
          maxBuffer: 4 * 1024 * 1024,
          env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
        },
      )
    ).stdout
  } catch {
    throw Error(
      'Orca archive query failed. Check Session History or restart the search if its cursor expired.',
    )
  }
}
export async function literalPage(
  query: string,
  cursor?: string,
  paths: string[] = [],
  execute = run,
) {
  const args = [
    'search',
    '--query',
    query,
    '--scope',
    'conversation',
    '--limit',
    '50',
    '--environment',
    'local',
    '--json',
  ]
  for (const path of paths) args.push('--path', path)
  if (cursor) args.push('--cursor', cursor)
  const { ok, result } = JSON.parse(await execute(args))
  if (!ok || !Array.isArray(result?.hits)) throw Error('Orca archive search unavailable.')
  const next = result.page?.hasMore ? result.page.cursor : undefined
  const warnings: string[] = []
  if (result.truncated?.candidates || result.truncated?.query)
    warnings.push('Orca limited the results. Narrow the query for more specific matches.')
  return { hits: result.hits as Hit[], warnings, ...(next ? { cursor: String(next) } : {}) }
}

async function indexRows() {
  const profile = process.env.ORCA_USER_DATA_PATH
  if (!profile) throw Error('Orca archive requires a desktop profile.')
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(join(profile, 'ai-vault', 'session-search.sqlite'), {
    readOnly: true,
  })
  try {
    return db
      .prepare(
        `SELECT s.session_id sessionId, s.agent, substr(s.title,1,320) title, s.cwd, s.branch, s.updated_at updatedAt,
   (SELECT substr(assistant_text,1,320) FROM messages_fts WHERE rowid=(
    SELECT id FROM messages WHERE session_row_id=s.id AND role='assistant' ORDER BY id DESC LIMIT 1)) excerpt
   FROM sessions s ORDER BY updated_at DESC LIMIT 20001`,
      )
      .all() as unknown as Hit[]
  } finally {
    db.close()
  }
}

async function rank(query: string, sessions: Session[]): Promise<number[]> {
  if (!sessions.length) return []
  const python =
    process.env.ORCA_TRAILS_PYTHON ||
    join(homedir(), '.local', 'share', 'orca-trails', 'embeddings', 'bin', 'python')
  const docs = sessions.map((s) =>
    [s.project, s.branch, s.title.slice(0, 180), s.searchSnippet].join(' '),
  )
  return new Promise((resolve, reject) => {
    const processError = () =>
      reject(
        Error(
          'Local MiniLM search failed or timed out. Check ORCA_TRAILS_PYTHON and the offline model cache.',
        ),
      )
    const child = execFile(
      python,
      ['-I', '-c', encoder],
      {
        timeout: 95000,
        maxBuffer: 1024 * 1024,
        env: {
          ...process.env,
          HF_HUB_OFFLINE: '1',
          HF_HUB_DISABLE_TELEMETRY: '1',
          OMP_NUM_THREADS: '4',
          CUDA_VISIBLE_DEVICES: '',
          TOKENIZERS_PARALLELISM: 'false',
        },
      },
      (err, stdout) => {
        if (err) return processError()
        try {
          resolve(JSON.parse(stdout))
        } catch {
          processError()
        }
      },
    )
    child.stdin?.on('error', processError)
    child.stdin?.end(JSON.stringify([query, docs]))
  })
}

export async function searchArchive(
  orca: OrcaWorkerApi,
  query: string,
  project: string,
  excludedTools: string[],
  excludedProjects: string[],
  semantic: boolean,
  cursor?: string,
): Promise<Results> {
  query = query.trim()
  if (!query || query.length > 500 || query.includes('\0') || (cursor && cursor.length > 100000))
    throw Error('Enter a valid archive query up to 500 characters.')
  const { workspaces, truncated } = await orca.host.call('workspace.list')
  const warnings: string[] = truncated ? ['Orca limited workspace mapping.'] : []
  const rows = (hits: Hit[]) =>
    archiveRows(hits, workspaces, project, excludedTools, excludedProjects)
  if (!semantic) {
    const paths = project
      ? workspaces
          .filter((w) => w.project === project && (!w.hostId || w.hostId === 'local'))
          .map((w) => w.path)
      : []
    const page = await literalPage(query, cursor, paths)
    return {
      sessions: rows(page.hits),
      warnings: [...warnings, ...page.warnings],
      ...(page.cursor ? { cursor: page.cursor } : {}),
    }
  }
  const hits = await indexRows()
  if (hits.length > 20000)
    warnings.push('Vector search limited to 20,000 most recent indexed sessions.')
  const sessions = rows(hits.slice(0, 20000))
  const indices = await rank(query, sessions)
  return vectorPage(sessions, indices, cursor, warnings)
}

export function vectorPage(
  sessions: Session[],
  indices: number[],
  cursor?: string,
  warnings: string[] = [],
): Results {
  if (
    !Array.isArray(indices) ||
    indices.some((i) => !Number.isSafeInteger(i) || i < 0 || i >= sessions.length)
  )
    throw Error('Invalid vector result from the local model.')
  const start = Number(cursor || 0)
  if (!Number.isSafeInteger(start) || start < 0) throw Error('Invalid vector result cursor.')
  warnings.push(
    'Offline MiniLM searched ' +
      sessions.length +
      ' indexed sessions by title and latest reply excerpt.',
  )
  return {
    sessions: indices.slice(start, start + 50).map((i) => sessions[i]),
    warnings,
    ...(start + 50 < indices.length ? { cursor: String(start + 50) } : {}),
  }
}

async function lookupIds(ids: string[]): Promise<Hit[]> {
  const profile = process.env.ORCA_USER_DATA_PATH
  if (!profile) throw Error('Orca archive requires a desktop profile.')
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(join(profile, 'ai-vault', 'session-search.sqlite'), {
    readOnly: true,
  })
  try {
    const query = db.prepare(
      'SELECT session_id sessionId,agent,substr(title,1,320) title,cwd,branch,updated_at updatedAt FROM sessions WHERE session_id=?',
    )
    return ids.flatMap((id) => query.all(id)) as unknown as Hit[]
  } finally {
    db.close()
  }
}
export async function restoreArchive(
  ids: string[],
  spaces: Space[],
  tools: string[],
  projects: string[],
  lookup = lookupIds,
) {
  const requested = new Set(ids)
  const native = ids.flatMap((id) => {
    try {
      const [host, agent, sessionId] = JSON.parse(id)
      return host === 'local' && typeof agent === 'string' && typeof sessionId === 'string'
        ? [sessionId]
        : []
    } catch {
      return []
    }
  })
  if (!native.length) return []
  return archiveRows(await lookup(native), spaces, '', tools, projects).filter((s) =>
    requested.has(s.id),
  )
}
