import { createsCycle } from './trails'
import type { Session, Trail } from './protocol'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

// Only decorate labels. Keep the saved title intact for editing, sync and grouping.
export function sessionLabel(session?: Session): string {
  if (!session) return ''
  if (!session.titleSource || session.archived || session.state === 'history') return session.title
  const tab = session.orcaTabTitle?.trim().replace(/\s+/g, ' ')
  if (!tab || tab === session.title.trim().replace(/\s+/g, ' ')) return session.title
  const segments = graphemes.segment(tab)
  let count = 0
  let end = 0
  for (const { index } of segments) {
    if (++count === 24) end = index
    if (count > 24) return tab.slice(0, end).trimEnd() + '… — ' + session.title
  }
  return tab + ' — ' + session.title
}

const localTime = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
})

export function stamp(value: number | string, now = Date.now(), exact = false) {
  const date = new Date(
    typeof value === 'string' ? value.replace(/^(\d{4}-\d\d-\d\d) /, '$1T') : value,
  )
  if (!Number.isFinite(date.getTime()) || !date.getTime()) return 'Time unknown'
  const delta = now - date.getTime()
  if (!exact && delta >= 0 && delta < 604800000) {
    if (delta < 60000) return 'Just now'
    const [unit, ms] =
      delta < 3600000
        ? (['minute', 60000] as const)
        : delta < 86400000
          ? (['hour', 3600000] as const)
          : (['day', 86400000] as const)
    const n = Math.floor(delta / ms)
    return n + ' ' + unit + (n === 1 ? '' : 's') + ' ago'
  }
  return localTime.format(date)
}

// Suggestions require a concrete reference in the later request. Shared
// subjects, timestamps and generic repository files are not evidence.
function references(text: string) {
  const matches =
    text
      .toLowerCase()
      .match(
        /\b[\w-]+(?:\.[\w-]+)*\.(?:ya?ml|tsx?|jsx?|py|md|json|cs|rs|go|sql)\b|\b[a-z]{2,12}-\d+\b|\b(?:pr|issue|ticket|task|work item)\s*[#!]?\d+\b|(?:^|\s)[#!]\d{2,}\b/g,
      ) ?? []
  return new Set(
    matches
      .map((x) => x.trim())
      .filter(
        (x) =>
          !/^(?:readme|agents|claude|index|main|package|tsconfig|config|settings|app|setup|package-lock)\./.test(
            x,
          ),
      ),
  )
}
export type Suggestion = { parent: string; child: string; reason: string; score: number }
export function infer(sessions: Session[], trail: Trail): Suggestion[] {
  const rows = sessions
    .filter((s) => !s.archived && s.project !== 'No project')
    .map((s) => ({
      s,
      at: s.createdAt ?? s.updatedAt,
      request: s.originalTitle ?? s.title,
    }))
    .sort((a, b) => a.at - b.at)
  const referencesByProject = new Map<string, Map<string, typeof rows>>()
  const results: Suggestion[] = []
  const links = [...trail.links]
  for (const row of rows) {
    const { s, request, at } = row
    const index = referencesByProject.get(s.project) ?? new Map<string, typeof rows>()
    referencesByProject.set(s.project, index)
    if (!links.some((l) => l.child === s.id) && !trail.hiddenParentChildren?.includes(s.id)) {
      const candidates = new Map<string, Set<string>>()
      for (const ref of references(request)) {
        const existing = index.get(ref) ?? []
        if (existing.length > 5) continue
        for (const p of existing) {
          if (
            p.at >= at ||
            p.request.toLowerCase() === request.toLowerCase() ||
            trail.dismissed?.some((d) => d.parent === p.s.id && d.child === s.id)
          )
            continue
          const shared = candidates.get(p.s.id) ?? new Set<string>()
          shared.add(ref)
          candidates.set(p.s.id, shared)
        }
      }
      const best = [...candidates].sort((a, b) => b[1].size - a[1].size)
      if (best.length && best[0][1].size !== best[1]?.[1].size) {
        const [parent, shared] = best[0]
        if (!createsCycle(links, parent, s.id)) {
          const edge = {
            parent,
            child: s.id,
            score: shared.size,
            reason: 'Shared reference · ' + [...shared].slice(0, 3).join(', '),
          }
          links.push(edge)
          results.push(edge)
        }
      }
    }
    for (const ref of references(request + ' ' + s.last)) {
      const entries = index.get(ref) ?? []
      entries.push(row)
      index.set(ref, entries)
    }
  }
  return results.reverse().sort((a, b) => b.score - a.score)
}

// Older saved references and folder workspaces may have no Git metadata.
export function refLabel(s: Session) {
  if (s.branch === 'HEAD') return 'Detached HEAD'
  if (s.branch) return '⎇ ' + s.branch
  return s.workspace === 'No workspace' ? s.workspace : 'Workspace · ' + s.workspace
}
