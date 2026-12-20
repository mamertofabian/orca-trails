import type { Change, Session, Trail } from './protocol'

export function createsCycle(links: Trail['links'], parent: string, child: string) {
  const stack = [parent]
  const seen = new Set<string>()
  while (stack.length) {
    const id = stack.pop()!
    if (id === child) return true
    if (seen.has(id)) continue
    seen.add(id)
    for (const l of links) if (l.child === id) stack.push(l.parent)
  }
  return false
}

export function edit(
  trail: Trail,
  action: Change['action'],
  id: string,
  parent: string,
  now: number,
): Trail {
  if (!id) throw new Error('Choose a session first.')
  const { pins, visits, links } = trail
  switch (action) {
    case 'dismiss':
      if (!parent || id === parent) throw new Error('Invalid suggestion')
      return {
        ...trail,
        dismissed: [...(trail.dismissed ?? []), { parent, child: id }].slice(-500),
      }
    case 'pin':
      return {
        ...trail,
        pins: pins.includes(id) ? pins.filter((pin) => pin !== id) : [...pins, id],
      }
    case 'visit': {
      const previous = visits[0]?.id === id ? visits.slice(1) : visits
      const readAt = Object.fromEntries(
        Object.entries({ ...trail.readAt, [id]: now })
          .sort((a, b) => b[1] - a[1])
          .slice(0, 1000),
      )
      return { ...trail, readAt, visits: [{ id, at: now }, ...previous.slice(0, 199)] }
    }
    case 'unlink':
      return {
        ...trail,
        links: links.filter((l) => l.child !== id || (parent && l.parent !== parent)),
      }
    case 'merge':
    case 'link': {
      if (!parent) throw Error('Choose a parent session.')
      if (createsCycle(links, parent, id)) throw Error('This link would create a cycle.')
      const keep =
        action === 'merge'
          ? links.filter((l) => l.child !== id || l.parent !== parent)
          : links.filter((l) => l.child !== id)
      return { ...trail, links: [...keep, { parent, child: id }] }
    }
    default:
      throw new Error('Unknown trail action.')
  }
}

export function tree(
  sessions: Session[],
  trail: Trail,
  focus: string,
): { session: Session; depth: number }[] {
  const byId = new Map(sessions.map((session) => [session.id, session]))
  const parents = new Map<string, string>()
  const children = new Map<string, string[]>()
  for (const { parent, child } of trail.links) {
    if (!byId.has(parent) || !byId.has(child)) continue
    parents.set(child, parent)
    const branch = children.get(parent) ?? []
    branch.push(child)
    children.set(parent, branch)
  }

  let roots: string[]
  if (focus) {
    let root = focus
    const seen = new Set<string>()
    while (parents.has(root) && !seen.has(root)) {
      seen.add(root)
      root = parents.get(root)!
    }
    roots = [root]
  } else {
    roots = sessions
      .map((session) => session.id)
      .filter((id) => children.has(id) && !parents.has(id))
  }

  // Iterative preorder keeps siblings in link order even on long trails.
  const pending = roots.reverse().map((id) => ({ id, depth: 0 }))
  const rows: { session: Session; depth: number }[] = []
  const visited = new Set<string>()
  while (pending.length) {
    const { id, depth } = pending.pop()!
    const session = byId.get(id)
    if (!session || visited.has(id)) continue
    visited.add(id)
    rows.push({ session, depth })
    for (const child of (children.get(id) ?? []).reverse()) {
      pending.push({ id: child, depth: depth + 1 })
    }
  }
  return rows
}

export function withForks(trail: Trail, sessions: Session[]): Trail {
  const byId = new Map(sessions.map((s) => [s.id, s]))
  const links = [...trail.links]
  for (const s of sessions) {
    const parent = s.forkParentId
    if (!parent || byId.get(parent)?.project !== s.project || s.project === 'No project') continue
    if (
      links.some((l) => l.parent === parent && l.child === s.id) ||
      trail.dismissed?.some((l) => l.parent === parent && l.child === s.id) ||
      createsCycle(links, parent, s.id)
    )
      continue
    links.push({ parent, child: s.id, fork: true })
  }
  return { ...trail, links }
}
