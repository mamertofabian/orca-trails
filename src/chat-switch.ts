import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { TabGuide } from './protocol'
import { linuxPress } from './linux-press'

export type ChatTarget = { here: boolean; guide: TabGuide | null; unique: boolean }
export type AccessibilitySnapshot = {
  app?: { bundleId?: string }
  window?: { id?: number | string }
  truncation?: { truncated?: boolean }
  treeText?: string
}
type ComputerCli = (
  args: string[],
  signal: AbortSignal,
) => Promise<{ snapshot?: AccessibilitySnapshot }>

// The outer draggable tab repeats its accessible label after "Close tab".
// The nested close control and text in the conversation are never targets.
export function macTabIndex(tree: string, title: string): number | null {
  if (!title || /[\r\n]/.test(title)) return null
  const hits: number[] = []
  for (const line of tree.split(/\r?\n/)) {
    const match = /^\s*(\d+) sortable (.+)$/.exec(line)
    if (!match) continue
    const text = match[2].trim()
    const pair = title + ' Close tab ' + title
    if (text === pair || text.endsWith(' ' + pair)) hits.push(Number(match[1]))
  }
  return hits.length === 1 && Number.isSafeInteger(hits[0]) ? hits[0] : null
}

export async function pressMacTab(
  title: string,
  signal: AbortSignal,
  run: ComputerCli,
  stillTarget: () => Promise<boolean>,
) {
  const app = 'com.stablyai.orca'
  const options = ['--app', app, '--session', 'trails-' + randomUUID(), '--no-screenshot']
  const { snapshot } = await run(
    ['computer', 'get-app-state', ...options, '--query', 'Close tab'],
    signal,
  )
  const window = String(snapshot?.window?.id ?? '')
  if (
    snapshot?.app?.bundleId !== app ||
    snapshot.truncation?.truncated !== false ||
    !/^\d+$/.test(window) ||
    !snapshot.treeText
  )
    return false
  const index = macTabIndex(snapshot.treeText, title)
  if (index === null || !(await stillTarget()) || signal.aborted) return false
  await run(
    ['computer', 'click', ...options, '--window-id', window, '--element-index', String(index)],
    signal,
  )
  return true
}

export function pressLinuxTab(
  title: string,
  signal: AbortSignal,
  stillTarget: () => Promise<boolean>,
): Promise<boolean> {
  return new Promise((resolve) => {
    const child = execFile(
      '/usr/bin/python3',
      ['-I', '-c', linuxPress],
      { signal, timeout: 3000, maxBuffer: 65536 },
      (err, stdout) => resolve(!err && stdout.trim() === 'ready\npressed'),
    )
    child.stdin?.on('error', () => resolve(false))
    // Hold the native element reference while the worker checks the latest layout.
    child.stdout?.once('data', async (data) => {
      try {
        if (String(data).trim() === 'ready' && (await stillTarget()) && !signal.aborted) {
          child.stdin?.end('press\n')
          return
        }
      } catch {
        // An unverifiable target must not receive a press.
      }
      child.stdin?.end()
    })
    child.stdin?.write(JSON.stringify(title) + '\n')
  })
}

export async function switchChat(
  readTarget: () => Promise<ChatTarget>,
  press: (title: string, signal: AbortSignal) => Promise<boolean>,
  signal: AbortSignal,
  pause = async () => {
    await delay(120, undefined, { signal })
  },
): Promise<{ opened: boolean; exact: boolean; guide?: TabGuide }> {
  let target = await readTarget()
  try {
    // Workspace activation and accessibility presses can precede profile persistence.
    for (let i = 0; !target.here && i < 20 && !signal.aborted; i++) {
      await pause()
      target = await readTarget()
    }
    if (target.here && target.guide && target.unique && target.guide.title && !signal.aborted) {
      const pressed = await press(target.guide.title, signal).catch(() => false)
      if (!pressed && !signal.aborted) {
        target = await readTarget()
        if (!target.here) return { opened: true, exact: false }
      }
      if (pressed) {
        for (let i = 0; i < 20 && !signal.aborted; i++) {
          await pause()
          target = await readTarget()
          if (!target.here) return { opened: true, exact: false }
          if (!target.guide) break
        }
      }
    }
  } catch {
    // Keep the last verified guide if accessibility or subsequent reads fail.
  }
  if (signal.aborted) return { opened: false, exact: false }
  if (target.here && !target.guide) return { opened: true, exact: true }
  return { opened: true, exact: false, ...(target.guide ? { guide: target.guide } : {}) }
}
