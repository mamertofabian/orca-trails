import type { Session, Trail } from './protocol'

export const day = 86400000
export type Attention = {
  session: Session
  reason: string
  unread: boolean
  rank: number
  excerpt: string
}
export function priorities(sessions: Session[], trail: Trail, now: number): Attention[] {
  const readAt = new Map(Object.entries<number>(trail.readAt ?? {}))
  for (const v of trail.visits) readAt.set(v.id, Math.max(v.at, readAt.get(v.id) ?? 0))
  const queue: Attention[] = []
  for (const session of sessions) {
    if (session.archived || session.state === 'working') continue
    const unread = session.state === 'done' && session.updatedAt > (readAt.get(session.id) ?? 0)
    const age = now - session.updatedAt
    const last = session.last.trim()
    const evidence = last
      .split(/\n|(?<=[.!?])\s+/)
      .reverse()
      .filter(
        (line) =>
          !/\b(?:no |zero |0 )(?:more |other |remaining )?(?:fail(?:ed|ures)|pending|remaining|unfinished|unresolved|work|next steps)|\b(?:not|no longer) (?:blocked|pending|waiting)\b/i.test(
            line,
          ),
      )
      .find((line) =>
        /\b(?:awaiting|waiting for|blocked (?:on|by)|still need|remaining work|not yet|please (?:confirm|choose|review|approve)|next step|needs? (?:review|approval)|to do|unfinished|unresolved|pending|failed|could not|unable to)\b|\?$|weekly limit/i.test(
          line,
        ),
      )
    let rank = 0,
      reason = ''
    if (session.state === 'waiting') {
      rank = 1
      reason = 'Needs you'
    } else if (evidence && age < 7 * day) {
      rank = 2
      reason = 'Possible follow-up'
    } else if (unread) {
      rank = 3
      reason = 'Unread completion'
    } else continue
    queue.push({ session, rank, reason, unread, excerpt: (evidence || last).slice(0, 220) })
  }
  return queue.sort((a, b) => a.rank - b.rank || b.session.updatedAt - a.session.updatedAt)
}
export function diverse(rows: Session[], limit: number) {
  const first = new Map<string, Session>()
  for (const s of rows) if (!first.has(s.project)) first.set(s.project, s)
  return [...new Set([...first.values(), ...rows])].slice(0, limit)
}

export const sections = {
  decision: 'Decisions',
  blocker: 'Blockers',
  next: 'Next steps',
  progress: 'Progress',
} as const

export type DailyItem = {
  id: string
  project: string
  branch?: string
  kind: keyof typeof sections
  text: string
}
export type DailyBriefing = {
  selected: number
  total: number
  items: DailyItem[]
  unverified: { id: string; project: string; title: string }[]
}
