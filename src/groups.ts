import type { Session } from './protocol'

type RunGroup = { key: string; label: string; sessions: Session[] }

// Keep the caller's ranking and every distinct session, even if every title matches.
export function groupRuns(sessions: Session[]): RunGroup[] {
  const groups = new Map<string, RunGroup>()
  for (const s of sessions) {
    const original = s.originalTitle ?? s.title
    const label = /^this is an? (.{1,70}?) session[.!]/i.exec(original)?.[1] ?? original
    const key = JSON.stringify([s.project, s.remoteHost, s.workspaceId, s.workspace, s.branch, s.agent, original])
    const group = groups.get(key) ?? { key, label, sessions: [] }
    group.sessions.push(s)
    groups.set(key, group)
  }
  return [...groups.values()]
}

export function graphRuns(sessions: Session[], keep: string[], expanded: Set<string>) {
  const groups = new Map<string, RunGroup>()
  const shown = new Set(keep)
  for (const group of groupRuns(sessions)) {
    shown.add(group.sessions[0].id)
    if (group.sessions.length < 2) continue
    for (const session of group.sessions) {
      groups.set(session.id, group)
      if (expanded.has(group.key)) shown.add(session.id)
    }
  }
  return { groups, visible: sessions.filter((s) => shown.has(s.id)) }
}

export type WorkingOrder = { ids: string[]; sortedAt: number }

// Remember identities only. Titles, activity and membership always come from
// the live snapshot, and filtering the list does not change the stored ranks.
export function workingOrder(
  previous: WorkingOrder | null,
  sessions: Session[],
  now: number,
  held: boolean,
): WorkingOrder {
  const active = sessions.filter((s) => s.state === 'working')
  if (!previous?.ids.length || (!held && now - previous.sortedAt >= 5 * 60_000)) {
    return { ids: active.sort((a, b) => b.updatedAt - a.updatedAt).map((s) => s.id), sortedAt: now }
  }
  const arriving = new Set(active.map((s) => s.id))
  const staying = previous.ids.filter((id) => arriving.delete(id))
  return { ids: [...staying, ...arriving], sortedAt: previous.sortedAt }
}
