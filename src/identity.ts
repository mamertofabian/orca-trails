import { createsCycle } from './trails'
import type { Session, Trail } from './protocol'

// The stored endpoint can be the history ID or the Orca chat ID, depending on
// which surface originally recorded it. Only resolve verified pairs.
export function identities(current: Session[], saved: Session[]) {
  const sessions = new Map(current.map((s) => [s.id, s]))
  const aliases = new Map<string, string>()
  for (const s of current) if (s.mergedId) aliases.set(s.mergedId, s.id)
  for (const s of saved) {
    if (sessions.has(s.id) || aliases.has(s.id)) continue
    const target = s.mergedId && (aliases.get(s.mergedId) ?? s.mergedId)
    if (target && sessions.has(target)) aliases.set(s.id, target)
    else sessions.set(s.id, s)
  }
  // The archive index has no Orca journal IDs. Preserve the saved address
  // only for the same provider identity; the reader rechecks it in SQLite.
  for (const savedRow of saved) {
    const id = aliases.get(savedRow.id) ?? savedRow.id
    const row = sessions.get(id)
    if (
      row?.state === 'history' &&
      !row.orcaId &&
      savedRow.orcaId &&
      row.agent === savedRow.agent &&
      row.nativeId &&
      row.nativeId === savedRow.nativeId
    ) {
      sessions.set(id, { ...row, orcaId: savedRow.orcaId })
    }
  }
  return { sessions, aliases }
}
export class IdentityConflict extends Error {}
export function resolveTrail(trail: Trail, aliases: Map<string, string>): Trail {
  if (!aliases.size) return trail
  const resolve = (id: string) => aliases.get(id) ?? id
  const mapEdge = ({ parent, child }: { parent: string; child: string }) => ({
    parent: resolve(parent),
    child: resolve(child),
  })
  const original = new Map<string, string>()
  const links: Trail['links'] = []
  for (const raw of trail.links) {
    const edge = mapEdge(raw)
    if (
      edge.parent === edge.child ||
      links.some((e) => e.parent === edge.parent && e.child === edge.child)
    )
      continue
    if (original.has(edge.child) && original.get(edge.child) !== raw.child)
      throw new IdentityConflict('Conflicting session links.')
    if (createsCycle(links, edge.parent, edge.child))
      throw new IdentityConflict('Merging session IDs would create a loop.')
    original.set(edge.child, raw.child)
    links.push(edge)
  }
  const marks: NonNullable<Trail['marks']> = Object.create(null)
  for (const [id, mark] of Object.entries(trail.marks ?? {})) {
    const key = resolve(id)
    const existing = marks[key]
    if (existing) {
      // Never silently replace either note when separately marked rows converge.
      if (existing.note && mark.note && existing.note !== mark.note)
        throw new IdentityConflict('Conflicting session notes.')
      const tags = [...new Set([...(existing.tags ?? []), ...(mark.tags ?? [])])]
      if (tags.length > 16) throw new IdentityConflict('Conflicting session tags.')
      const bookmarks = [
        ...new Map(
          [...(existing.bookmarks ?? []), ...(mark.bookmarks ?? [])]
            .sort((a, b) => a.savedAt - b.savedAt)
            .map((b) => [b.itemId, b]),
        ).values(),
      ].sort((a, b) => b.savedAt - a.savedAt)
      marks[key] = {
        ...existing,
        ...mark,
        ...(bookmarks.length ? { bookmarks } : {}),
        ...(tags.length ? { tags } : {}),
      }
    } else marks[key] = mark
  }
  const readAt: Record<string, number> = Object.create(null)
  for (const [id, at] of Object.entries(trail.readAt ?? {}))
    readAt[resolve(id)] = Math.max(at, readAt[resolve(id)] ?? 0)
  return {
    ...trail,
    ...(trail.marks ? { marks } : {}),
    ...(trail.readAt ? { readAt } : {}),
    pins: [...new Set(trail.pins.map(resolve))],
    links,
    visits: trail.visits.map((v) => ({ ...v, id: resolve(v.id) })),
    ...(trail.dismissed ? { dismissed: trail.dismissed.map(mapEdge) } : {}),
  }
}
