import type { Change, Mark, Session, Trail } from './protocol'

export const noteLimit = 4000
const presets = ['blocked', 'bug', 'follow-up', 'idea', 'in-progress', 'review', 'testing', 'urgent']

// Keep saved spellings ahead of presets in both the editor and the group picker.
export function tagChoices(tags: string[]) {
  const unique = new Map<string, string>()
  for (const tag of tags) {
    const key = tag.toLowerCase()
    if (!unique.has(key)) unique.set(key, tag)
  }
  const saved = [...unique.values()].sort((a, b) => a.localeCompare(b))
  return [...saved, ...presets.filter((tag) => !unique.has(tag))]
}

function cleanTags(values: string[]) {
  const tags = new Map<string, string>()
  for (const value of values) {
    const label = value.trim().replace(/^#+/, '').trim()
    if (!label) continue
    if (label.length > 40 || /[,\p{Cc}]/u.test(label))
      throw Error('Use tags up to 40 characters each, separated by commas.')
    const key = label.toLowerCase()
    if (!tags.has(key)) tags.set(key, label)
  }
  if (tags.size > 16) throw Error('Use up to 16 tags per session.')
  return [...tags.values()]
}

export function markSession(
  trail: Trail,
  change: Change,
  lookup: (id: string) => Session,
  visible: (s: Session) => boolean,
): Trail {
  const { id, action } = change
  const marks = { ...trail.marks }
  function update(key: string, mark: Mark) {
    if (Object.keys(mark).length) marks[key] = mark
    else delete marks[key]
  }
  const current = { ...marks[id] }
  if (action === 'bookmark' || action === 'forget') {
    const itemId = change.itemId
    if (!itemId || itemId.length > 512 || /[\p{Cc}]/u.test(itemId))
      throw Error('Select a response first.')
    const others = (current.bookmarks ?? []).filter((b) => b.itemId !== itemId)
    if (action === 'bookmark') {
      const name = change.name?.trim()
      if (!name || name.length > 100 || /[\p{Cc}]/u.test(name))
        throw Error('Use a one-line name up to 100 characters.')
      others.unshift({ itemId, name, savedAt: Date.now() })
    }
    if (others.length) current.bookmarks = others
    else delete current.bookmarks
  } else if (action === 'star') {
    if (current.star) delete current.star
    else current.star = true
  } else if (action === 'resume') {
    if (current.resume) delete current.resume
    else {
      const project = lookup(id).project
      if (!project || project === 'No project')
        throw Error('Choose a session with a project to set a return point.')
      for (const [other, mark] of Object.entries(marks)) {
        if (mark.resume && lookup(other).project === project) {
          if (!visible(lookup(other)))
            throw Error(
              'This project has a return point in a hidden tool. Show that tool before moving it.',
            )
          const { resume, ...rest } = mark
          update(other, rest)
        }
      }
      current.resume = true
    }
  } else if (action === 'annotate') {
    if (typeof change.note !== 'string' || !Array.isArray(change.tags))
      throw Error('Provide both tags and note.')
    const tags = cleanTags(change.tags)
    const note = change.note.trim()
    if (note.length > noteLimit) throw Error('Use a note of 4,000 characters or fewer.')
    if (tags.length) current.tags = tags
    else delete current.tags
    if (note) current.note = note
    else delete current.note
  } else throw Error('Unknown annotation action.')
  update(id, current)
  return { ...trail, marks }
}
export function markText(mark?: Mark) {
  return [
    mark?.note,
    ...(mark?.bookmarks ?? []).map((b) => b.name),
    ...(mark?.tags ?? []).map((t) => '#' + t),
  ].join(' ')
}

export function marker(mark?: Mark) {
  return (
    (mark?.resume ? '⚑ ' : '') + (mark?.star ? '★ ' : '') + (mark?.bookmarks?.length ? '◆ ' : '')
  )
}
