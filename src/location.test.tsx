import { assert, mount, test } from 'orca/testing'
import { Stack } from 'orca'
import { projectPill } from './location'

test('project pills have stable theme tints and readable labels across refreshes', async () => {
  const names = ['App', 'Film', 'Studio', 'APP', 'No project']
  const panel = { default: () => <Stack>{names.map(projectPill)}</Stack> }
  const view = await mount(panel, { theme: 'dark' })
  const colors = () => view.findAll({ type: 'Box' }).map((p) => p.props.background)
  const initial = colors()
  assert.equal(new Set(initial.slice(0, 3)).size, 3)
  assert.equal(initial[0], initial[3])
  assert.equal(initial[4], 'muted')
  assert.ok(view.findAll({ type: 'Box' }).every((p) => p.props.radius === 'full'))
  names.reverse()
  await view.rerender()
  assert.deepEqual(colors(), initial.reverse())
  assert.deepEqual(view.errors, [])
  await view.unmount()
  const light = await mount(panel, { theme: 'light' })
  assert.deepEqual(
    light.findAll({ type: 'Box' }).map((p) => p.props.background),
    initial,
  )
  assert.deepEqual(light.errors, [])
  await light.unmount()
})
