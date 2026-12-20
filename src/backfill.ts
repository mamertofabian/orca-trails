import type { PluginBridgeApi } from 'orca'
import type { Snapshot } from './protocol'

// One request per title keeps the worker alive and makes a pause take effect
// between inferences. Closing the panel stops the pump, saved work survives.
export function titlePump(
  bridge: PluginBridgeApi,
  read: () => Snapshot | null,
  update: (data: Snapshot) => void,
  fail: (e: unknown) => void,
  signal?: AbortSignal,
) {
  let active = false
  return async function pump() {
    if (active) return
    active = true
    try {
      while (!signal?.aborted) {
        const before = read()
        if (!before?.naming?.enabled || !before.naming.remaining) return
        const { naming, session } = await bridge.request('trails.batch', undefined, {
          signal,
          timeoutMs: 60000,
        })
        const current = read()
        if (signal?.aborted || !current?.naming?.enabled) return
        const sessions = current.sessions.map((s) =>
          session &&
          session.id === s.id &&
          s.titleSource !== 'manual' &&
          s.updatedAt === session.updatedAt
            ? {
                ...s,
                title: session.title,
                titleSource: session.titleSource,
                originalTitle: session.originalTitle,
              }
            : s,
        )
        update({ ...current, sessions, naming })
      }
    } catch (e) {
      if (!signal?.aborted) fail(e)
    } finally {
      active = false
    }
  }
}
