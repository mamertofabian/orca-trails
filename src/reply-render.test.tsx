import { assert, test, mount } from 'orca/testing'
import { replyMarkdown, markdownParts } from './reply-render'
test('a long bookmarked answer preserves Markdown tables and fenced code in a single native block', async () => {
  const content =
    '## Review\n\n' +
    'An introductory sentence. '.repeat(149) +
    '\n\n|A|B|\n|---|---|\n|1|2|\n\n```ts\nconst ok = true\n```'
  const view = await mount({ default: () => replyMarkdown(content) })
  assert.equal(view.find({ type: 'Markdown' })?.props.content, content)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
test('overlong fenced snippets stay fenced and unicode is never split mid-character', () => {
  const contents = '🦉'.repeat(18000)
  const parts = markdownParts('```json\n' + contents + '\n```')
  assert.ok(parts.length > 1)
  for (const part of parts) {
    assert.ok(part.startsWith('```json\n') && part.endsWith('```'))
    assert.ok(Buffer.byteLength(part) <= 16384)
  }
  assert.equal(parts.map((p) => p.slice(8, -3).trim()).join(''), contents)
})
