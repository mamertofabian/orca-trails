import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Session } from './protocol'
import {
  pressLinuxTab,
  pressMacTab,
  switchChat,
  type ChatTarget,
  type AccessibilitySnapshot,
} from './chat-switch'
import { resolveCli } from './sessions'

type CliResult = {
  snapshot?: AccessibilitySnapshot
  terminals?: { tabId: string; leafId: string; handle: string; executionHostId?: string }[]
  focus?: { navigated: boolean }
  orcaSessionId?: string
  limited?: boolean
  entries?: { kind: string; role?: string; text?: string }[]
}
async function run(args: string[], signal?: AbortSignal): Promise<CliResult> {
  const { stdout } = await promisify(execFile)(
    resolveCli(process.platform, process.env.ORCA_USER_DATA_PATH),
    [...args, '--environment', 'local', '--json'],
    {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
      timeout: 5000,
      signal,
      maxBuffer: 8 * 1024 * 1024,
    },
  )
  const result = JSON.parse(stdout)
  if (!result?.ok || !result.result) throw Error('Orca CLI operation failed.')
  return result.result
}

export async function readConversation(s: Session, cli = run) {
  if (!/^orca:[a-zA-Z0-9_-]+$/.test(s.id)) throw Error('No Orca conversation ID available.')
  const id = s.id.slice(5)
  const response = await cli(['agent', 'read', id, '--limit', '100'])
  if (response.orcaSessionId !== id || !Array.isArray(response.entries))
    throw Error('Cannot verify this conversation.')
  const messages: { role: string; text: string }[] = []
  let limited = Boolean(response.limited)
  let remaining = 48000
  for (const entry of response.entries.slice().reverse()) {
    if (
      entry.kind !== 'message' ||
      !entry.text ||
      !['user', 'assistant'].includes(entry.role ?? '')
    )
      continue
    if (!remaining) {
      limited = true
      break
    }
    const text = entry.text.slice(0, Math.min(remaining, 6000))
    if (text.length !== entry.text.length) limited = true
    remaining -= text.length
    messages.unshift({ role: entry.role!, text })
  }
  return { messages, limited }
}

export async function focusSession(
  orca: OrcaWorkerApi,
  s: Session,
  cli = run,
): Promise<{ opened: boolean; exact: boolean; message?: string }> {
  if (!s.workspaceId) throw Error('Workspace unavailable')
  const chat = s.paneKey?.startsWith('structured-agent-session-')
  const live = s.paneKey && !s.archived && s.state !== 'history'
  if (live && !chat) {
    const { terminals } = await cli(['terminal', 'list'])
    const match = terminals?.filter(
      (t) => t.executionHostId === 'local' && t.tabId + ':' + t.leafId === s.paneKey,
    )
    if (match?.length === 1 && /^term_[a-zA-Z0-9_-]+$/.test(match[0].handle)) {
      const result = await cli(['terminal', 'switch', '--terminal', match[0].handle])
      if (result.focus?.navigated) return { opened: true, exact: true }
      return { opened: false, exact: false, message: 'Orca did not confirm terminal focus.' }
    }
  }
  // Orca can confirm the workspace, but not which native chat is selected.
  if (live && chat) {
    const current = await orca.host.call('workspace.readContext')
    if (current?.workspaceId === s.workspaceId) return { opened: true, exact: false }
  }
  const result = await orca.host.call('workspace.open', { workspaceId: s.workspaceId })
  if (live && !chat)
    return {
      opened: result.opened,
      exact: false,
      message: 'Terminal unavailable. Opened the workspace only.',
    }
  return { opened: result.opened, exact: false }
}

export function selectedSession(
  sessions: Session[],
  tab: string,
  leaf: string | null,
): string | null {
  const matches = sessions.filter(
    (s) =>
      !s.archived &&
      s.state !== 'history' &&
      s.paneKey &&
      (tab.startsWith('structured-agent-session-')
        ? s.paneKey.startsWith(tab + ':')
        : leaf && s.paneKey === tab + ':' + leaf),
  )
  return matches.length === 1 ? matches[0].id : null
}

// Read a consistent snapshot of Orca's current workspace metadata. The whole
// document can be a stale migration snapshot, so only use document parts.
async function workspaceState<T>(
  root: string | undefined,
  read: (part: (...parts: string[]) => unknown, db: import('node:sqlite').DatabaseSync) => T,
): Promise<T> {
  if (!root) throw Error('Orca profile unavailable.')
  const { activeProfileId } = JSON.parse(
    await readFile(join(root, 'orca-profile-index.json'), 'utf8'),
  )
  if (typeof activeProfileId !== 'string' || !/^[\w-]+$/.test(activeProfileId))
    throw Error('Unsupported Orca profile.')
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(join(root, 'profiles', activeProfileId, 'profile-state.db'), {
    readOnly: true,
  })
  try {
    db.exec('BEGIN')
    const query = db.prepare(
      "SELECT payload FROM profile_state_document_parts WHERE domain='workspaceSession' AND part_key=?",
    )
    const part = (...parts: string[]) => {
      const result = query.get(JSON.stringify(parts))?.payload
      return typeof result === 'string' ? JSON.parse(result) : null
    }
    return read(part, db)
  } finally {
    db.close()
  }
}

export async function observedFocus(
  sessions: Session[],
  root = process.env.ORCA_USER_DATA_PATH,
): Promise<string | null> {
  return workspaceState(root, (part) => {
    const worktree = part('activeWorktreeId')
    if (
      typeof worktree !== 'string' ||
      !worktree ||
      part('activeWorkspaceExecutionHostId') !== 'local'
    )
      return null
    const group = part('activeGroupIdByWorktree', worktree)
    const groups = part('tabGroups', worktree)
    if (!group || !Array.isArray(groups)) return null
    const tab = groups.find((g) => g.id === group)?.activeTabId
    if (typeof tab !== 'string') return null
    const layout = part('terminalLayoutsByTabId', tab)
    const leaf =
      layout &&
      typeof layout === 'object' &&
      'activeLeafId' in layout &&
      typeof layout.activeLeafId === 'string'
        ? layout.activeLeafId
        : null
    return selectedSession(sessions, tab, leaf)
  })
}

function panePath(node: unknown, group: string): string[] | null {
  if (!node || typeof node !== 'object' || !('type' in node)) return null
  if (node.type === 'leaf') return 'groupId' in node && node.groupId === group ? [] : null
  if (node.type !== 'split' || !('first' in node && 'second' in node && 'direction' in node))
    return null
  if (node.direction !== 'horizontal' && node.direction !== 'vertical') return null
  const horizontal = node.direction === 'horizontal'
  const first = panePath(node.first, group)
  if (first) return [horizontal ? 'Left' : 'Top', ...first]
  const second = panePath(node.second, group)
  return second && [horizontal ? 'Right' : 'Bottom', ...second]
}

// The destination may not be the active worktree yet. Match by immutable tab
// and conversation IDs, never by title, session recency or workspace name.
export async function locateChat(
  session: Session,
  root = process.env.ORCA_USER_DATA_PATH,
): Promise<ChatTarget> {
  const tab = session.paneKey?.split(':')[0]
  if (!tab?.startsWith('structured-agent-session-') || !session.id.startsWith('orca:'))
    throw Error('Unknown native chat')
  return workspaceState(root, (part, db) => {
    const rows = db
      .prepare(
        `SELECT part_key FROM profile_state_document_parts WHERE domain='workspaceSession'
       AND part_key LIKE '["tabGroups",%' AND instr(payload, ?) > 0`,
      )
      .all(JSON.stringify(tab))
    if (rows.length !== 1 || typeof rows[0].part_key !== 'string') throw Error('Unknown worktree')
    const [, worktree] = JSON.parse(rows[0].part_key)
    const groups = part('tabGroups', worktree)
    const tabs = part('unifiedTabs', worktree)
    if (!Array.isArray(groups) || !Array.isArray(tabs)) throw Error('Unknown tab layout')
    const matches = groups.filter((g) => Array.isArray(g.tabOrder) && g.tabOrder.includes(tab))
    const records = tabs.filter((t) => t.id === tab)
    const group = matches[0]
    const target = records[0]
    if (
      matches.length !== 1 ||
      records.length !== 1 ||
      group.id !== target.groupId ||
      target.contentType !== 'agent-session' ||
      'orca:' + target.entityId !== session.id ||
      new Set(group.tabOrder).size !== group.tabOrder.length
    )
      throw Error('Cannot verify chat position')
    const members = new Set(tabs.filter((t) => t.groupId === group.id).map((t) => t.id))
    if (
      members.size !== group.tabOrder.length ||
      group.tabOrder.some((id: string) => !members.has(id))
    )
      throw Error('Tab order is incomplete')
    const here =
      part('activeWorktreeId') === worktree && part('activeWorkspaceExecutionHostId') === 'local'
    if (group.activeTabId === tab && part('activeGroupIdByWorktree', worktree) === group.id)
      return { here, guide: null, unique: false }
    const path = groups.length === 1 ? [] : panePath(part('tabGroupLayouts', worktree), group.id)
    if (!path || (groups.length > 1 && !path.length)) throw Error('Cannot verify pane')
    const normalize = (value: unknown) =>
      typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
    const label = (t: typeof target) => normalize(t.customLabel || t.label)
    const title = label(target) || normalize(session.orcaTabTitle)
    const unique =
      title.length > 0 &&
      title.length <= 320 &&
      title === label(target) &&
      tabs.filter((t) => label(t) === title).length === 1
    return {
      here,
      unique,
      guide: {
        pane: path.join(' → '),
        position: group.tabOrder.indexOf(tab) + 1,
        total: group.tabOrder.length,
        title: title.slice(0, 320),
      },
    }
  })
}

export function focusChat(session: Session, signal: AbortSignal) {
  return switchChat(
    () => locateChat(session),
    async (title, signal) => {
      const stillTarget = async () => {
        const latest = await locateChat(session)
        return latest.here && latest.unique && latest.guide?.title === title
      }
      if (process.platform === 'darwin') return pressMacTab(title, signal, run, stillTarget)
      if (process.platform === 'linux') return pressLinuxTab(title, signal, stillTarget)
      return false
    },
    signal,
  )
}
