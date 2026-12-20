import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Session } from './protocol'
import { resolveCli } from './sessions'

type CliResult = {
  terminals?: { tabId: string; leafId: string; handle: string; executionHostId?: string }[]
  focus?: { navigated: boolean }
  orcaSessionId?: string
  limited?: boolean
  entries?: { kind: string; role?: string; text?: string }[]
}
async function run(args: string[]): Promise<CliResult> {
  const { stdout } = await promisify(execFile)(
    resolveCli(process.platform, process.env.ORCA_USER_DATA_PATH),
    [...args, '--environment', 'local', '--json'],
    {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
      timeout: 5000,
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
  const result = await orca.host.call('workspace.open', { workspaceId: s.workspaceId })
  if (live && !chat)
    return {
      opened: result.opened,
      exact: false,
      message: 'Terminal unavailable. Opened the workspace only.',
    }
  // Orca exposes no plugin call that selects a native chat tab.
  if (live && chat)
    return {
      opened: result.opened,
      exact: false,
      message:
        'Opened the workspace only. Orca cannot select a chat tab from a plugin. ' +
        'Choose the chat in the workspace.',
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

// Read only active selection metadata. Orca stores current state in document
// parts; the similarly named whole document may be an older migration snapshot.
export async function observedFocus(
  sessions: Session[],
  root = process.env.ORCA_USER_DATA_PATH,
): Promise<string | null> {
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
    const worktree = part('activeWorktreeId')
    if (!worktree || part('activeWorkspaceExecutionHostId') !== 'local') return null
    const group = part('activeGroupIdByWorktree', worktree)
    const groups = part('tabGroups', worktree)
    if (!group || !Array.isArray(groups)) return null
    const tab = groups.find((g) => g.id === group)?.activeTabId
    if (typeof tab !== 'string') return null
    const leaf = part('terminalLayoutsByTabId', tab)?.activeLeafId ?? null
    return selectedSession(sessions, tab, leaf)
  } finally {
    db.close()
  }
}
