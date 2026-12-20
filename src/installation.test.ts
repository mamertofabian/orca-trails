import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

test('a single HTML sidebar panel hosts both the session views and interactive map', () => {
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
  assert.deepEqual(
    manifest.contributes.panels.map(({ id, ui }: { id: string; ui: string }) => ({ id, ui })),
    [{ id: 'orca-trails', ui: 'html' }],
  )
})

test('community name is consistent across the listing and sidebar and keeps existing storage', async () => {
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
  const { header } = await import('./header')
  assert.equal(manifest.id, 'session-trails')
  assert.ok(!/^orca\b|official orca/i.test(manifest.name))
  assert.equal(manifest.name, header.title)
  assert.equal(manifest.contributes.panels[0].title, manifest.name)
})
