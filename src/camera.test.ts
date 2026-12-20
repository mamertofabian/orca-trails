import { assert, test } from 'orca/testing'
import { zoomAt, fit } from './camera'
test('zoom keeps the point under the cursor fixed and clamps extreme wheel input', () => {
  const before = { x: -100, y: 50, k: 1 }
  assert.deepEqual(zoomAt(before, 2, 20, 70), { x: -220, y: 30, k: 2 })
  assert.equal(zoomAt(before, 100, 0, 0).k, 3)
  assert.ok(zoomAt(before, 0, 0, 0).k > 0)
})
test('fit centers the full graph in the viewport', () => {
  const { x, y, k } = fit(400, 800, 1000, 1500)
  assert.equal(x + 500 * k, 200)
  assert.equal(y + 750 * k, 400)
  assert.ok(x >= 0 && y >= 0)
})
