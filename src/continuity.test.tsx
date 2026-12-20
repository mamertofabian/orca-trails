import { assert, mockHost, mount, test } from 'orca/testing'
import type { Snapshot, Session } from './protocol'
import * as panel from './panel'

function fixture() {
  const sessions: Session[] = ['Plan', 'Side task', 'Second project'].map((title, i) => ({
    id: String(i),
    title,
    project: i === 2 ? 'Film' : 'App',
    workspace: 'dev',
    workspaceId: 'w',
    updatedAt: 10,
    agent: 'codex',
    state: 'working',
    last: '',
  }))
  const data: Snapshot = {
    sessions,
    trail: {
      pins: [],
      links: [{ parent: '0', child: '1' }],
      visits: [{ id: '1', at: 100 }],
      marks: {
        '0': { resume: true, note: 'Check the mix', tags: ['review'] },
        '2': { star: true },
      },
    },
    warnings: [],
  }
  const host = mockHost({
    requests: {
      'trails.list': () => data,
      'trails.brief': () => ({ insights: [] }),
      'trails.edit': (change) => {
        const { id, action } = change
        const mark = data.trail.marks![id] ?? {}
        if (action === 'star') mark.star = true
        if (action === 'annotate') {
          mark.note = change.note
          mark.tags = change.tags
        }
        data.trail.marks![id] = mark
        return data.trail
      },
    },
  })
  return { data, host }
}
test('Now surfaces the intended parent with its note even after a child visit and offers linked branches', async () => {
  const { host } = fixture()
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: 'Check the mix' }))
  await view.press({ text: 'Continue' })
  assert.ok(view.find({ text: 'Clear return point' }))
  await view.press({ text: /↳ Side task/ })
  assert.ok(view.find({ text: 'Resume here' }))
  await view.unmount()
})
test('edit tags and notes locally and find a starred session by tag or note', async () => {
  const { data, host } = fixture()
  const view = await mount(panel, { host })
  await view.press(view.findAll({ text: 'Details' })[1])
  await view.press({ text: '☆ Star' })
  await view.press({ text: 'Edit tags & note' })
  await view.type({ label: 'Tags' }, 'review, audio', { replace: true })
  await view.type({ label: 'Note' }, 'Test narration', { replace: true })
  await view.press({ text: 'Save' })
  assert.equal(data.trail.marks!['0'].note, 'Test narration')
  assert.deepEqual(data.trail.marks!['0'].tags, ['review', 'audio'])
  await view.press({ text: '← Back' })
  await view.press({ text: 'Find' })
  await view.toggle({ label: 'Starred only' })
  for (const q of ['#audio', 'narration']) {
    await view.type({ label: 'Search' }, q, { replace: true })
    assert.ok(view.find({ label: 'Plan' }))
    assert.ok(!view.find({ label: 'Second project' }))
  }
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a selected project offers its last visit when it has no manual return point', async () => {
  const { data, host } = fixture()
  data.trail.visits.unshift({ id: '2', at: 200 })
  const view = await mount(panel, { host })
  await view.select({ label: 'Project' }, 'Film')
  assert.ok(view.find({ text: 'Last visited in Film' }))
  await view.press({ text: 'Continue' })
  assert.ok(view.find({ text: 'Second project' }))
  await view.unmount()
})
test('an unfinished note survives jumping to another branch and editing a separate note', async () => {
  const { host } = fixture()
  const view = await mount(panel, { host })
  await view.press({ text: 'Continue' })
  await view.press({ text: 'Edit tags & note' })
  await view.type({ label: 'Note' }, 'Unfinished draft', { replace: true })
  await view.press({ text: /↳ Side task/ })
  await view.press({ text: 'Add tags & note' })
  await view.type({ label: 'Note' }, 'Branch draft')
  await view.press({ text: /↖ Plan/ })
  assert.equal(view.valueOf({ label: 'Note' }), 'Unfinished draft')
  await view.unmount()
})
