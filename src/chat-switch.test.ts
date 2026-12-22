import { assert, test } from 'orca/testing'
import { macTabIndex, pressMacTab, switchChat } from './chat-switch'

const title = 'Continue Orca Session Work'
const tree = [
  '0 standard window Orca',
  '\t30 container',
  '\t\t31 sortable Synapse Close tab Synapse',
  '\t\t32 sortable Monitoring background tasks Continue Orca Session Work Close tab Continue Orca Session Work',
  '\t\t33 push button Close tab Continue Orca Session Work',
  '\t\t34 static Continue Orca Session Work Close tab Continue Orca Session Work',
].join('\n')
const guide = { position: 2, total: 2, title, pane: '' }
const target = { here: true, guide, unique: true }
const focused = { ...target, guide: null }
const pause = async () => {}
const signal = new AbortController().signal

test('macOS matches only one sortable tab, never the close control, lookalikes or duplicates', () => {
  assert.equal(macTabIndex(tree, title), 32)
  assert.equal(macTabIndex(tree, 'Session Work'), null)
  assert.equal(macTabIndex(tree + '\n35 sortable ' + title + ' Close tab ' + title, title), null)
  assert.equal(macTabIndex('33 sortable Close tab ' + title, title), null)
  assert.equal(macTabIndex(tree, 'Continue Orca'), null)
})

test('macOS uses a fresh window-scoped element click without screenshots or foreground takeover', async () => {
  const calls: string[][] = []
  const snapshot = {
    app: { bundleId: 'com.stablyai.orca' },
    window: { id: 7441 },
    truncation: { truncated: false },
    treeText: tree,
  }
  const run = async (args: string[]) => {
    calls.push(args)
    return { snapshot }
  }
  assert.equal(await pressMacTab(title, signal, run, async () => true), true)
  assert.equal(calls[1][1], 'click')
  for (const [flag, value] of [
    ['--window-id', '7441'],
    ['--element-index', '32'],
  ])
    assert.equal(calls[1][calls[1].indexOf(flag) + 1], value)
  for (const args of calls) {
    assert.ok(args.includes('--no-screenshot'))
    assert.ok(!args.includes('--restore-window'))
    assert.ok(!args.includes(title))
  }
  assert.equal(await pressMacTab(title, signal, run, async () => false), false)
  snapshot.truncation.truncated = true
  assert.equal(await pressMacTab(title, signal, run, async () => true), false)
  assert.equal(calls.length, 4)
})

test('waits for the destination workspace and verifies the selected chat after a single press', async () => {
  const states = [{ ...target, here: false }, target, target, focused]
  const clicks: string[] = []
  const result = await switchChat(
    async () => states.shift() ?? focused,
    async (label) => {
      clicks.push(label)
      return true
    },
    signal,
    pause,
  )
  assert.deepEqual(clicks, [title])
  assert.deepEqual(result, { opened: true, exact: true })
})

test('an ambiguous, unavailable or unconfirmed tab retains its guide without guessing', async () => {
  const fallback = { opened: true, exact: false, guide }
  const unexpected = async () => {
    throw Error('unexpected press')
  }
  let calls = 0
  const press = async () => {
    calls++
    return true
  }
  assert.deepEqual(
    await switchChat(async () => ({ ...target, unique: false }), press, signal, pause),
    fallback,
  )
  assert.deepEqual(
    await switchChat(async () => ({ ...target, here: false }), press, signal, pause),
    fallback,
  )
  assert.deepEqual(await switchChat(async () => focused, press, signal, pause), {
    opened: true,
    exact: true,
  })
  assert.equal(calls, 0)
  assert.deepEqual(await switchChat(async () => target, unexpected, signal, pause), fallback)
  assert.deepEqual(await switchChat(async () => target, press, signal, pause), fallback)
  assert.equal(calls, 1)
})

test('a newer session request cancels a pending switch before any press', async () => {
  const controller = new AbortController()
  let calls = 0
  const result = await switchChat(
    async () => ({ ...target, here: controller.signal.aborted }),
    async () => {
      calls++
      return true
    },
    controller.signal,
    async () => controller.abort(),
  )
  assert.equal(calls, 0)
  assert.equal(result.exact, false)
})

test('leaving the destination after pressing a tab suppresses the stale guide', async () => {
  let here = true
  const result = await switchChat(
    async () => ({ ...target, here }),
    async () => { here = false; return true },
    signal, pause,
  )
  assert.deepEqual(result, { opened: true, exact: false })
})

test('leaving during accessibility lookup suppresses the guide even if no press was sent', async () => {
  let here = true
  const result = await switchChat(
    async () => ({ ...target, here }),
    async () => {
      here = false
      return false
    },
    signal,
    pause,
  )
  assert.deepEqual(result, { opened: true, exact: false })
})
