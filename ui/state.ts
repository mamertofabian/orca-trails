// One small store per HTML frame. Keep the TSX view logic shared with the
// Orca testing kit; the browser bundle binds its imports to this adapter.
import type { Atom, JsonValue, ReadonlyAtom, PanelContext } from 'orca'
export const plugin = orca.plugin
export const on = orca.on.bind(orca)
type Cell = { value: unknown; key?: string }
const saved: Cell[] = []
let redraw = () => {}
let scheduled = false
function repaint() {
  if (scheduled) return
  scheduled = true
  queueMicrotask(() => {
    scheduled = false
    redraw()
  })
}
export function atom<T>(initial: T): Atom<T>
export function atom<T>(name: string, initial: T, options: { persist: string }): Atom<T>
export function atom(...args: unknown[]) {
  const cell: Cell = { value: args.length === 1 ? args[0] : args[1] }
  if (args.length > 1) {
    cell.key = String(args[0])
    saved.push(cell)
  }
  return cell as unknown as Atom<unknown>
}
export function read<T>(cell: ReadonlyAtom<T>): T {
  return (cell as unknown as Cell).value as T
}
export function report(error: unknown) {
  document.getElementById('failure')!.textContent =
    error instanceof Error ? error.message : String(error)
}
let writes = Promise.resolve()
export function set<T>(atom: Atom<T>, value: T) {
  const cell = atom as unknown as Cell
  cell.value = value
  const key = cell.key
  if (key) writes = writes.then(() => orca.storage.set(key, value as JsonValue)).catch(report)
  repaint()
}
export async function start(draw: () => void, setup: (ctx: PanelContext) => void) {
  await Promise.all(
    saved.map(async (cell) => {
      try {
        const stored = await orca.storage.get(cell.key!)
        if (stored != null) cell.value = stored
      } catch (e) {
        report(e)
      }
    }),
  )
  const controller = new AbortController()
  const visible = atom(!document.hidden)
  const ctx: PanelContext = {
    panel: { id: 'orca-trails' },
    subscriptions: [],
    signal: controller.signal,
    visible,
  }
  document.addEventListener('visibilitychange', () => set(visible, !document.hidden))
  window.addEventListener(
    'pagehide',
    () => {
      controller.abort()
      for (const sub of ctx.subscriptions) sub.dispose()
    },
    { once: true },
  )
  redraw = () => {
    try {
      draw()
    } catch (e) {
      report(e)
    }
  }
  setup(ctx)
  repaint()
}
