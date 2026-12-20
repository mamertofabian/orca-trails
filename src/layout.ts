import type { Snapshot, Session } from './protocol'
import { infer } from './context'
import { createsCycle } from './trails'

type Edge = { parent: string; child: string; reason?: string; fork?: boolean }
type Node = { session: Session; x: number; y: number }
type Region = { label: string; y: number; height: number; width: number }
const column = 196 + 24
export const nodeHeight = 116
const row = nodeHeight + 54
const padding = 12

export function layout(data: Snapshot, showSuggested: boolean) {
  const sessions = new Map(data.sessions.map((s) => [s.id, s]))
  const edges: Edge[] = []
  const parents = new Map<string, string[]>()
  const children = new Map<string, string[]>()
  function connect(edge: Edge) {
    const { parent, child } = edge
    if (
      !sessions.has(parent) ||
      !sessions.has(child) ||
      parents.get(child)?.includes(parent) ||
      createsCycle(edges, parent, child)
    )
      return
    parents.set(child, [...(parents.get(child) ?? []), parent])
    children.set(parent, [...(children.get(parent) ?? []), child])
    edges.push(edge)
  }
  data.trail.links.forEach(connect)
  if (showSuggested) infer([...sessions.values()], data.trail).forEach(connect)

  // Each connected component is laid out once. Depth is the longest path from
  // any root, so a merged session is always below all of its parents.
  const seen = new Set<string>()
  const sections = new Map<string, string[][][]>()
  for (const id of sessions.keys()) {
    if (seen.has(id)) continue
    const component = new Set([id])
    for (const key of component) {
      seen.add(key)
      for (const other of [...(parents.get(key) ?? []), ...(children.get(key) ?? [])])
        component.add(other)
    }
    const incoming = new Map([...component].map((k) => [k, parents.get(k)?.length ?? 0]))
    const queue = [...component].filter((k) => !incoming.get(k))
    const depth = new Map<string, number>()
    const levels: string[][] = []
    for (const key of queue) {
      const level = depth.get(key) ?? 0
      ;(levels[level] ??= []).push(key)
      for (const next of children.get(key) ?? []) {
        depth.set(next, Math.max(depth.get(next) ?? 0, level + 1))
        incoming.set(next, incoming.get(next)! - 1)
        if (!incoming.get(next)) queue.push(next)
      }
    }
    const projects = new Set([...component].map((k) => sessions.get(k)!.project))
    const label = projects.size === 1 ? sessions.get(id)!.project : 'Linked projects'
    const section = sections.get(label) ?? []
    section.push(levels)
    sections.set(label, section)
  }

  const nodes: Node[] = []
  const regions: Region[] = []
  const columns = Math.max(2, Math.ceil(Math.sqrt((sessions.size * row) / (column * 1.5))))
  let top = 0,
    width = 0
  for (const [label, components] of sections) {
    const start = top
    top += 32
    let x = 0,
      bottom = top,
      right = 0
    for (const levels of components.sort((a, b) => b.length - a.length)) {
      const span = Math.max(...levels.map((l) => l.length))
      if (x + span > columns) {
        x = 0
        top = bottom
      }
      levels.forEach((keys, level) => {
        keys.forEach((key, i) =>
          nodes.push({
            session: sessions.get(key)!,
            x: padding + column * (x + ((i + 0.5) * span) / keys.length - 0.5),
            y: top + level * row,
          }),
        )
      })
      bottom = Math.max(bottom, top + levels.length * row)
      x += span
      right = Math.max(right, x * column)
    }
    top = bottom - 54 + padding
    regions.push({ label, y: start, height: top - start, width: right })
    top += padding
    width = Math.max(width, right)
  }
  return { nodes, edges, regions, width, height: top }
}
