import type { OrcaWorkerApi } from 'orca/worker'
import { createHash } from 'node:crypto'
import type { Session, Naming } from './protocol'
import { generateTitle } from './title-source'
import { renameChat } from './rename'

type Entry = { title: string; original: string; manual: boolean; stamp: string }
export type Services = {
  generate: (s: Session) => Promise<string>
  sync: (s: Session, title: string) => Promise<void>
}
const defaults: Services = { generate: generateTitle, sync: renameChat }
function key(s: Session) {
  return s.mergedId ?? s.id
}
function stamp(s: Session) {
  return s.last
    ? createHash('sha256').update(s.last).digest('hex').slice(0, 24)
    : String(s.updatedAt)
}
function validate(value: string) {
  const title = value.trim()
  if (!title || title.length > 120 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(title))
    throw Error('Use a single line of 1–120 characters.')
  return title
}
export function titles(
  orca: OrcaWorkerApi,
  rows: () => Session[],
  find: (id: string) => Session,
  services: Services | undefined = defaults,
  ensureLoaded: () => Promise<void>,
) {
  const cache = new Map<string, Entry>()
  const failures = new Map<string, string>()
  let enabled = false
  let ready: Promise<void> | undefined
  let pending = Promise.resolve()
  let job: Promise<{ naming: Naming; session?: Session }> | undefined
  const storage = 'session-titles-v1'
  async function init() {
    const stored = await orca.storage.get(storage)
    if (stored != null) {
      if (!Array.isArray(stored)) throw Error('Invalid title cache.')
      for (const { id, ...entry } of stored as (Entry & { id: string })[]) cache.set(id, entry)
    }
    enabled = (await orca.storage.get('auto-titles')) === true
  }
  async function load() {
    await (ready ??= init())
    await pending
  }
  function entry(s: Session) {
    const live = cache.get(s.id)
    return live?.manual ? live : (cache.get(key(s)) ?? live)
  }
  // A chat can receive a provider ID after it has already been named.
  function reconcile() {
    const write = pending.then(async () => {
      const next = new Map(cache)
      let changed = false
      for (const s of rows()) {
        if (!s.mergedId) continue
        const live = next.get(s.id)
        if (!live) continue
        if (live.manual || !next.has(s.mergedId)) next.set(s.mergedId, live)
        next.delete(s.id)
        changed = true
      }
      if (!changed) return
      await orca.storage.set(
        storage,
        [...next].map(([id, row]) => ({ id, ...row })),
      )
      cache.clear()
      for (const [id, row] of next) cache.set(id, row)
    })
    pending = write.then(
      () => {},
      () => {},
    )
    return write
  }
  function display(s: Session): Session {
    const e = entry(s)
    return e
      ? {
          ...s,
          title: e.title,
          originalTitle: e.original,
          titleSource: e.manual ? 'manual' : 'automatic',
        }
      : s
  }
  function next() {
    return rows().filter((s) => {
      const e = entry(s)
      return (
        !s.archived &&
        !s.remoteHost &&
        !e?.manual &&
        !failures.has(key(s)) &&
        (!e || e.stamp !== stamp(s)) &&
        (s.state === 'history' || Boolean(s.last.trim()))
      )
    })
  }
  function status(): Naming {
    return {
      enabled,
      remaining: next().length,
      running: !!job,
      issue: failures.size ? failures.size + ' skipped. ' + failures.values().next().value : '',
    }
  }
  function save(s: Session, value: string, manual: boolean) {
    const write = pending.then(async () => {
      const current = find(s.id)
      const old = entry(current)
      if (!manual && (old?.manual || stamp(s) !== stamp(current))) return display(current)
      const id = key(current)
      const e = {
        title: validate(value),
        manual,
        original: old?.original ?? current.originalTitle ?? current.title,
        stamp: stamp(current),
      }
      const entries = new Map(cache)
      entries.set(id, e)
      await orca.storage.set(
        storage,
        [...entries].map(([id, row]) => ({ id, ...row })),
      )
      cache.set(id, e)
      failures.delete(id)
      return display(current)
    })
    pending = write.then(
      () => {},
      () => {},
    )
    return write
  }
  orca.panels.handle('trails.title', async ({ action, id, title }) => {
    await ensureLoaded()
    await load()
    const s = find(id)
    if (action === 'sync') {
      const saved = entry(s)
      if (!saved || title !== saved.title || !s.canRename || s.archived)
        throw Error('Check the saved title and select an open Orca chat.')
      await services.sync(s, saved.title)
      return { title: saved.title }
    }
    if (action === 'manual') return { title: (await save(s, title ?? '', true)).title }
    if (action !== 'generate' || entry(s)?.manual)
      throw Error('This manual title is protected. Edit it directly.')
    return { title: (await save(s, await services.generate(display(s)), false)).title }
  })
  orca.panels.handle('trails.naming', async (input) => {
    await load()
    if (typeof input.enabled !== 'boolean') throw Error('Invalid naming preference.')
    await orca.storage.set('auto-titles', input.enabled)
    enabled = input.enabled
    if (enabled) failures.clear()
    return status()
  })
  async function batch() {
    const s = next()[0]
    let session: Session | undefined
    if (enabled && s) {
      try {
        const title = await services.generate(display(s))
        if (enabled && rows().some((r) => r.id === s.id)) session = await save(s, title, false)
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Naming failed'
        failures.set(key(s), message)
        if (/model (unavailable|returned HTTP)|storage|quota|too large/i.test(message)) {
          enabled = false
          await orca.storage.set('auto-titles', false)
        }
      }
    }
    return { naming: { ...status(), running: false }, ...(session ? { session } : {}) }
  }
  orca.panels.handle('trails.batch', async () => {
    await ensureLoaded()
    await load()
    return (job ??= batch().finally(() => {
      job = undefined
    }))
  })
  return { load, display, status, reconcile }
}
