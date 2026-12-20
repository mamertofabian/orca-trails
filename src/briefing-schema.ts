import { sections, type DailyItem } from './briefing'
import type { Session } from './protocol'

const maxItems = 10
const maxLength = 180

// Only send numeric references to the model. Source IDs and display labels
// always come from the visible session that supplied the reply excerpt.
export function dailySchema(count: number) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['items'],
    properties: {
      items: {
        type: 'array',
        minItems: 1,
        maxItems,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['source', 'kind', 'text'],
          properties: {
            source: { type: 'integer', enum: Array.from({ length: count }, (_, i) => i + 1) },
            kind: { type: 'string', enum: Object.keys(sections) },
            text: { type: 'string', minLength: 1, maxLength },
          },
        },
      },
    },
  }
}
function invalid(): never {
  throw Error('Invalid structured briefing from the local model. Try again.')
}
export function readDailyItems(output: unknown, sources: Session[]): DailyItem[] {
  if (
    !output ||
    typeof output !== 'object' ||
    Object.keys(output).length !== 1 ||
    !('items' in output)
  )
    invalid()
  const { items } = output
  if (!Array.isArray(items) || !items.length || items.length > maxItems) invalid()
  const result: DailyItem[] = []
  for (const item of items) {
    if (!item || typeof item !== 'object' || Object.keys(item).length !== 3) invalid()
    const { source, kind, text } = item
    if (
      !Number.isInteger(source) ||
      source < 1 ||
      source > sources.length ||
      typeof kind !== 'string' ||
      !Object.hasOwn(sections, kind) ||
      typeof text !== 'string' ||
      text.length > maxLength
    )
      invalid()
    const clean = text
      .replace(/^(?:[-*•]|#{1,6})\s+/, '')
      .replace(/\*\*|\x60/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!clean) invalid()
    const { id, project, branch } = sources[source - 1]
    if (result.some((i) => i.id === id && i.text === clean)) continue
    result.push({
      id,
      project,
      ...(branch ? { branch } : {}),
      kind: kind as DailyItem['kind'],
      text: clean,
    })
  }
  return result
}
