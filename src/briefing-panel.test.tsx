import { assert, test, mockHost, mount } from 'orca/testing'
import { daily, generatedTime } from './briefing-panel'
import type { Snapshot } from './protocol'

test('daily queue opens the chosen brief and defers Git and model work until requested', async () => {
  const calls: string[] = []
  const snapshot: Snapshot = {
    sessions: [
      {
        id: 's',
        title: 'Mix narration',
        project: 'Film',
        workspace: 'dev',
        branch: 'dev',
        workspaceId: 'w',
        agent: 'codex',
        state: 'waiting',
        last: 'Approve?',
        updatedAt: Date.now(),
      },
    ],
    warnings: [],
    trail: { pins: [], visits: [], links: [] },
  }
  const view = await mount(
    { default: () => daily(snapshot, (id) => calls.push(id)) },
    {
      host: mockHost({
        requests: {
          'trails.daily': () => {
            calls.push('summary')
            return {
              total: 2,
              selected: 2,
              unverified: [{ id: 'missing', project: 'Other', title: 'Check levels' }],
              items: [
                {
                  id: 's',
                  project: 'Film',
                  branch: 'dev',
                  kind: 'decision' as const,
                  text: 'Review the mix',
                },
              ],
            }
          },
          'trails.git': ({ id }) => {
            calls.push('git ' + id)
            return { text: 'Clean worktree' }
          },
        },
      }),
    },
  )
  assert.deepEqual(calls, [])
  await view.toggle({ label: /Daily briefing/ })
  await view.press({ label: 'Needs you · Film' })
  await view.press({ text: 'Generate local briefing' })
  assert.ok(view.find({ text: 'Review the mix' }))
  assert.equal(view.find({ type: 'Box', text: 'Film' })?.props.background, 'warning')
  assert.ok(view.find({ text: 'Decisions' }))
  assert.ok(view.find({ label: /No reply text/ }))
  await view.press({ label: 'Open session' })
  await view.toggle({ label: 'Recent worktrees' })
  await view.press({ text: 'Check Git changes' })
  assert.ok(view.find({ text: 'Clean worktree' }))
  assert.deepEqual(calls, ['s', 'summary', 's', 'git s'])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a status refresh during generation does not discard the briefing or hide it after later visits', async () => {
  const snapshot: Snapshot = {
    sessions: [
      {
        id: 's',
        agent: 'codex',
        workspaceId: 'w',
        workspace: 'main',
        project: 'App',
        title: 'Record demo',
        state: 'working',
        last: '',
        updatedAt: Date.now(),
      },
    ],
    trail: { pins: [], links: [], visits: [] },
    warnings: [],
  }
  const view = await mount(
    { default: () => daily(snapshot, () => {}) },
    {
      host: mockHost({
        requests: {
          'trails.daily': () => {
            snapshot.sessions[0].state = 'done'
            snapshot.sessions[0].updatedAt++
            return {
              total: 1,
              selected: 1,
              unverified: [],
              items: [
                { id: 's', project: 'App', kind: 'next' as const, text: 'Check the recording' },
              ],
            }
          },
        },
      }),
    },
  )
  await view.toggle({ label: /Daily briefing/ })
  await view.press({ text: 'Generate local briefing' })
  assert.ok(view.find({ text: 'Check the recording' }))
  snapshot.trail.visits.push({ id: 's', at: Date.now() + 1000 })
  await view.rerender()
  assert.ok(view.find({ text: 'Check the recording' }))
  snapshot.hiddenProjects = ['App']
  await view.rerender()
  assert.ok(!view.find({ text: 'Check the recording' }))
  await view.unmount()
})

test('briefing generation shows the exact time once and adds relative time only under four hours', () => {
  const at = new Date(2026, 11, 20, 9, 15).getTime()
  assert.match(generatedTime(at, at + 60000), /^1 minute ago · Dec 20, 2026, 9:15 AM$/)
  assert.match(generatedTime(at, at + 4 * 3600000), /^Dec 20, 2026, 9:15 AM$/)
})
