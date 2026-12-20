import { assert, test } from 'orca/testing'
import { installationKey } from './installation'

const installed = (pluginKey: string) => ({
  pluginKey,
  name: 'Orca Trails',
  status: 'running',
  panels: [{ id: 'orca-trails' }, { id: 'graph' }],
})
test('navigation uses the installed key for both a local folder and a Git repository', () => {
  for (const key of ['local.session-trails', 'example.session-trails']) {
    assert.equal(installationKey([installed('local.other'), installed(key)]), key)
  }
})
test('never navigate to an unrelated or ambiguous installation', () => {
  assert.throws(() => installationKey([{ ...installed('example.session-trails'), panels: [] }]))
  assert.throws(() =>
    installationKey([installed('local.session-trails'), installed('example.session-trails')]),
  )
})
