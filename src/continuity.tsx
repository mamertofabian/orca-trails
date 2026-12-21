import {
  atom,
  read,
  set,
  Row,
  Button,
  IconButton,
  Stack,
  Text,
  Textarea,
  Input,
  Card,
  Heading,
} from 'orca'
import type { Change, Mark, Session, Snapshot } from './protocol'
import { noteLimit } from './marks'
import { locationRow } from './location'
import { stamp, sessionLabel } from './context'

type Edit = (change: Change, onError?: (error: unknown) => void) => Promise<boolean>
type Draft = {
  error?: string
  slot?: string
  focus?: { field: 'tags' | 'note' }
  id: string
  tags: string
  note: string
}
type ClearRequest = { id: string; slot: string; error?: string }
const clearing = atom<ClearRequest | null>(null)
export function cancelClear() {
  if (read(clearing) && !read(saving)) set(clearing, null)
}

const drafts = atom<Record<string, Draft>>({})
function writeDraft(id: string, entry?: Draft) {
  if (read(clearing)?.id === id) cancelClear()
  const next = { ...read(drafts) }
  if (entry) next[id] = entry
  else delete next[id]
  set(drafts, next)
}
const saving = atom(false)

export function starButton(id: string, marked: boolean, edit: Edit, compact = false) {
  return (
    <Button
      size="sm"
      variant="ghost"
      tone={marked ? 'warning' : 'neutral'}
      tooltip={marked ? 'Remove star' : 'Star session'}
      onPress={() => edit({ action: 'star', id })}
    >
      {compact ? (marked ? '★' : '☆') : marked ? '★ Unstar' : '☆ Star'}
    </Button>
  )
}

function begin(id: string, mark?: Mark, slot?: string, field?: 'tags' | 'note') {
  const current = read(drafts)[id]
  writeDraft(id, {
    id,
    slot,
    focus: field && { field },
    error: current?.error,
    tags: current?.tags ?? mark?.tags?.join(', ') ?? '',
    note: current?.note ?? mark?.note ?? '',
  })
}

type Marks = Snapshot['trail']['marks']
function editor(writing: Draft, edit: Edit, marks: Marks, slot: string) {
  const mark = marks?.[writing.id]
  const tagOptions = Object.values(marks ?? {}).flatMap((entry) => entry.tags ?? [])
  const target = mark?.tags?.length
    ? mark.note
      ? 'tags and note'
      : 'tags'
    : mark?.note
      ? 'note'
      : ''
  const prompt = target && clearPrompt(writing, mark, slot, edit, target)
  const { id } = writing
  const save = async (value: Draft) => {
    if (read(saving)) return
    set(saving, true)
    try {
      const ok = await edit(
        {
          action: 'annotate',
          id,
          note: value.note,
          tags: value.tags.split(',').map((t) => t.trim()),
        },
        (error) =>
          writeDraft(id, {
            ...read(drafts)[id],
            error: error instanceof Error ? error.message : String(error),
          }),
      )
      if (ok) writeDraft(id)
    } finally {
      set(saving, false)
    }
  }
  const cancel = () => {
    if (!read(saving)) writeDraft(id)
  }
  const field = (key: 'tags' | 'note') => ({
    ...(key === 'tags' ? { tagOptions } : {}),
    value: writing[key],
    disabled: read(saving) || Boolean(prompt),
    focusRequest: writing.focus?.field === key ? writing.focus : undefined,
    onEscape: cancel,
    onChange: (value: string) =>
      writeDraft(id, { ...read(drafts)[id], error: undefined, [key]: value }),
    onSubmit: () => save(read(drafts)[id]),
  })
  return (
    <Stack gap="xs">
      <Input label="Tags" placeholder="review, audio, blocked" {...field('tags')} />
      <Textarea
        label="Note"
        rows={writing.slot ? 3 : 4}
        maxLength={noteLimit}
        placeholder="Where did you stop? What should you do next?"
        {...field('note')}
      />
      {prompt || (
        <Stack gap="xs">
          <Text muted size="xs">
            {writing.slot
              ? 'Comma-separated tags · Enter to save tags · Ctrl+Enter in notes · Esc to cancel'
              : 'Separate tags with commas. Saved only in Trails.'}
          </Text>
          {writing.error && (
            <Text size="xs" tone="danger">
              {writing.error}
            </Text>
          )}
          <Row wrap gap="xs" justify="between">
            <Row gap="xs">
              <Button size="sm" disabled={read(saving)} onPress={() => save(writing)}>
                Save
              </Button>
              <Button size="sm" variant="ghost" disabled={read(saving)} onPress={cancel}>
                Cancel
              </Button>
            </Row>
            {target && (
              <Button
                size="xs"
                variant="ghost"
                tone="danger"
                disabled={read(saving)}
                onPress={() => set(clearing, { id, slot })}
              >
                {'Clear ' + target}
              </Button>
            )}
          </Row>
        </Stack>
      )}
    </Stack>
  )
}

function clearPrompt(
  writing: Draft,
  mark: Mark | undefined,
  slot: string,
  edit: Edit,
  target: string,
) {
  const { id } = writing
  const request = read(clearing)
  if (request?.id !== id || request.slot !== slot) return null
  const changed =
    writing.tags !== (mark?.tags?.join(', ') ?? '') || writing.note !== (mark?.note ?? '')
  async function confirmClear() {
    if (read(saving) || read(clearing) !== request) return
    set(saving, true)
    try {
      const ok = await edit({ action: 'annotate', id, tags: [], note: '' }, (error) =>
        set(clearing, { id, slot, error: error instanceof Error ? error.message : String(error) }),
      )
      if (ok) {
        set(clearing, null)
        writeDraft(id)
      }
    } finally {
      set(saving, false)
    }
  }
  return (
    <Stack gap="xs">
      <Text weight="medium">Clear this session’s {target}?</Text>
      {changed && (
        <Text size="xs" tone="warning">
          Unsaved edits will also be discarded.
        </Text>
      )}
      {request.error && (
        <Text size="xs" tone="danger">
          {request.error}
        </Text>
      )}
      <Row>
        <Button size="sm" variant="ghost" disabled={read(saving)} onPress={cancelClear}>
          Cancel
        </Button>
        <Button size="sm" tone="danger" disabled={read(saving)} onPress={confirmClear}>
          {target === 'tags and note' ? 'Clear both' : 'Confirm clear'}
        </Button>
      </Row>
    </Stack>
  )
}

const actionRow = { gap: 'none', className: 'annotation-actions' } as const
export const noteIcon = { icon: 'file-text' } as const
const previews = { gap: 'none', align: 'start', className: 'annotation-previews' } as const

export function annotationButtons(id: string, mark: Mark | undefined, slot: string) {
  return (
    <Row {...actionRow}>
      <IconButton
        size="xs"
        variant="ghost"
        label="Edit tags"
        icon="edit"
        onPress={() => begin(id, mark, slot, 'tags')}
      />
      <IconButton
        size="xs"
        variant="ghost"
        label="Edit note"
        icon="file-text"
        onPress={() => begin(id, mark, slot, 'note')}
      />
    </Row>
  )
}

export function inlineAnnotations(id: string, marks: Marks, slot: string, edit: Edit) {
  const mark = marks?.[id]
  const draft = read(drafts)[id]
  if (draft?.slot === slot) return editor(draft, edit, marks, slot)
  if (!mark?.tags?.length && !mark?.note) return null
  return (
    <Stack {...previews}>
      {!!mark.tags?.length && (
        <Button
          variant="ghost"
          size="xs"
          tone="accent"
          tooltip="Edit tags"
          onPress={() => begin(id, mark, slot, 'tags')}
        >
          {mark.tags.map((tag) => '#' + tag).join('  ')}
        </Button>
      )}
      {mark.note && (
        <Button
          variant="ghost"
          size="xs"
          icon="file-text"
          tooltip="Edit note"
          onPress={() => begin(id, mark, slot, 'note')}
        >
          {mark.note.slice(0, 200) + (mark.note.length > 200 ? '…' : '')}
        </Button>
      )}
    </Stack>
  )
}

export function selectedAnnotations(id: string, marks: Marks, slot: string, edit: Edit) {
  return (
    <Stack gap="xs">
      {annotationButtons(id, marks?.[id], slot)}
      {inlineAnnotations(id, marks, slot, edit)}
    </Stack>
  )
}

export function annotations(
  s: Session,
  data: Snapshot,
  edit: Edit,
  choose: (id: string) => unknown,
) {
  const mark = data.trail.marks?.[s.id]
  const writing = read(drafts)[s.id]
  const assigned = s.project !== 'No project' && !!s.project
  const other = data.sessions.find(
    (x) => x.project === s.project && x.id !== s.id && data.trail.marks?.[x.id]?.resume,
  )
  const children = data.trail.links.filter((e) => e.parent === s.id)
  const parents = data.trail.links.filter((e) => e.child === s.id)
  return (
    <Stack gap="xs">
      <Row wrap gap="xs">
        {(assigned || mark?.resume) && (
          <Button
            size="sm"
            icon="flag"
            variant={mark?.resume ? 'solid' : 'outline'}
            onPress={() => edit({ action: 'resume', id: s.id })}
          >
            {mark?.resume ? 'Clear return point' : 'Resume here'}
          </Button>
        )}
        {writing?.id !== s.id && (
          <Button size="sm" variant="ghost" onPress={() => begin(s.id, mark)}>
            {mark?.note || mark?.tags ? 'Edit tags & note' : 'Add tags & note'}
          </Button>
        )}
      </Row>
      {mark?.resume ? (
        <Text tone="accent" size="xs">
          Return point for {s.project}
        </Text>
      ) : other ? (
        <Button size="xs" variant="ghost" onPress={() => choose(other.id)}>
          Return point · {sessionLabel(other).slice(0, 72)}
        </Button>
      ) : (
        assigned && (
          <Text size="xs" muted>
            Resume here keeps this session at the top of Now for {s.project}.
          </Text>
        )
      )}
      {writing?.id === s.id ? (
        editor(writing, edit, data.trail.marks, 'details')
      ) : (
        <Stack gap="xs">
          {tagLine(mark)}
          {mark?.note && (
            <Card title="Your note">
              <Text {...noteIcon}>{mark.note}</Text>
            </Card>
          )}
        </Stack>
      )}
      {parents.length > 0 && (
        <Text muted size="xs">
          From
        </Text>
      )}
      {parents.map((l) => (
        <Button variant="ghost" size="sm" onPress={() => choose(l.parent)}>
          ↖ {sessionLabel(data.sessions.find((p) => p.id === l.parent)).slice(0, 72)}
        </Button>
      ))}
      {children.length > 0 && (
        <Text muted size="xs">
          Continued in
        </Text>
      )}
      {children.map((l) => {
        const child = data.sessions.find((x) => x.id === l.child)
        return (
          child && (
            <Button variant="ghost" size="sm" onPress={() => choose(child.id)}>
              ↳ {sessionLabel(child).slice(0, 65)} · {l.fork ? 'fork · ' : ''}
              {child.state}
            </Button>
          )
        )
      })}
    </Stack>
  )
}
export function tagLine(mark?: Mark) {
  return mark?.tags?.length ? (
    <Text size="xs" tone="accent">
      {mark.tags.map((t) => '#' + t).join('  ')}
    </Text>
  ) : null
}
export function returnPoints(
  data: Snapshot,
  matches: Session[],
  choose: (id: string) => unknown,
  project: string,
  edit: Edit,
) {
  const points = matches
    .filter((s) => data.trail.marks?.[s.id]?.resume)
    .sort((a, b) => a.project.localeCompare(b.project))
  if (!points.length && project) {
    const last = data.trail.visits.map((v) => matches.find((s) => s.id === v.id)).find(Boolean)
    if (last)
      return (
        <Card>
          <Text muted size="xs">
            Last visited in {project}
          </Text>
          <Text weight="semibold">{sessionLabel(last)}</Text>
          <Row>
            <Button size="sm" onPress={() => choose(last.id)}>
              Continue
            </Button>
            <Text size="xs" muted>
              Select Resume here in Details to keep your place.
            </Text>
          </Row>
        </Card>
      )
  }
  if (!points.length) return null
  return (
    <Stack gap="sm">
      <Heading level={3}>Resume by project</Heading>
      {points.map((s) => {
        const children = data.trail.links.filter((l) => l.parent === s.id)
        const latest = data.trail.visits.find((v) => children.some((l) => l.child === v.id))
        const branch = latest && data.sessions.find((x) => x.id === latest.id)
        return (
          <Card>
            {locationRow(s)}
            <Text weight="semibold">{sessionLabel(s)}</Text>
            {selectedAnnotations(s.id, data.trail.marks, 'return', edit)}
            <Row wrap gap="xs">
              <Button size="sm" icon="flag" onPress={() => choose(s.id)}>
                Continue
              </Button>
              <Text muted size="xs">
                {s.archived ? 'Saved' : s.state} · {stamp(s.updatedAt)}
                {children.length ? ' · ' + children.length + ' linked' : ''}
              </Text>
            </Row>
            {branch && (
              <Button size="xs" variant="ghost" onPress={() => choose(branch.id)}>
                Last branch · {sessionLabel(branch).slice(0, 60)}
              </Button>
            )}
          </Card>
        )
      })}
    </Stack>
  )
}
