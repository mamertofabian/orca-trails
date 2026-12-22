import { replyMarkdown } from './reply-render'
import {
  atom,
  read,
  set,
  plugin,
  Button,
  List,
  ListItem,
  Text,
  Input,
  Row,
  Stack,
  Heading,
  Box,
  Callout,
} from 'orca'
import type { Reply, Change, ResponseRef, Session, Snapshot } from './protocol'
import { stamp } from './context'
import { locationRow } from './location'

type Page = { items: ResponseRef[]; before?: number }
type Reader = {
  anchor?: string
  id: string
  itemId?: string
  page?: Page
  reply?: Reply
  error?: string
}
const state = atom<Reader | null>(null)
const name = atom<string | null>(null)
const busy = atom(false)
let sequence = 0
export function activeReply() {
  const reader = read(state)
  return reader && [reader.id, reader.itemId]
}
export function closeReader() {
  sequence++
  set(state, null)
  set(name, null)
}
export async function openReader(id: string, itemId?: string, before?: number, anchor = itemId) {
  const version = ++sequence
  const prior = read(state)
  const base = {
    id,
    ...(itemId ? { itemId, anchor } : {}),
    ...(itemId && prior?.id === id && prior.page ? { page: prior.page } : {}),
  }
  set(state, base)
  set(name, null)
  try {
    if (itemId) {
      const reply = await plugin.request('trails.response', { id, itemId })
      if (version === sequence) set(state, { ...base, reply })
    } else {
      const page = await plugin.request('trails.responses', {
        id,
        ...(before === undefined ? {} : { before }),
      })
      if (version === sequence) set(state, { id, page })
    }
  } catch (e) {
    if (version === sequence)
      set(state, { ...base, error: e instanceof Error ? e.message : String(e) })
  }
}

export function responseReader(
  data: Snapshot,
  edit: (change: Change) => Promise<boolean>,
  choose: (id: string) => unknown,
  requestOpen: (id: string) => Promise<{ opened: boolean }>,
) {
  const current = read(state)
  if (!current) return null
  const { id, itemId, page, reply, error } = current
  const s = data.sessions.find((x) => x.id === id)
  if (!s)
    return (
      <Stack>
        <Button onPress={closeReader}>← Back</Button>
        <Text>Session no longer visible.</Text>
      </Stack>
    )
  const bookmarks = data.trail.marks?.[id]?.bookmarks ?? []
  const saved = bookmarks.find((b) => b.itemId === itemId)
  const branches = data.sessions.filter(
    (child) =>
      child.forkItemId === itemId &&
      data.trail.links.some((l) => l.parent === id && l.fork && l.child === child.id),
  )
  const label = read(name) ?? saved?.name ?? ''
  async function workspace() {
    const version = sequence
    try {
      const result = await requestOpen(id)
      if (!result.opened) throw Error('Could not open this workspace.')
      if (sequence === version) set(state, { ...current!, error: undefined })
    } catch (e) {
      if (sequence === version)
        set(state, { ...current!, error: e instanceof Error ? e.message : String(e) })
    }
  }
  async function save(remove: boolean) {
    if (!itemId) return
    const version = sequence
    set(busy, true)
    try {
      const ok = await edit(
        remove
          ? { id, itemId, action: 'forget' }
          : { id, itemId, action: 'bookmark', name: label.trim() },
      )
      if (ok && version === sequence) {
        set(name, null)
        if (remove) closeReader()
      }
    } finally {
      set(busy, false)
    }
  }
  return (
    <Stack gap="sm">
      <Row justify="between">
        <Button size="sm" variant="ghost" onPress={closeReader}>
          ← Back
        </Button>
        <Button size="sm" variant="ghost" onPress={() => choose(id)}>
          Session details
        </Button>
      </Row>
      {locationRow(s)}
      <Heading>{saved?.name || s.title}</Heading>
      {error && <Callout tone="warning">{error}</Callout>}
      {itemId ? (
        <Stack gap="sm">
          {reply && (
            <Stack gap="xs">
              {reply.at && (
                <Text muted size="xs">
                  {stamp(reply.at, Date.now(), true)}
                </Text>
              )}
              <Row wrap>
                {reply.previous && (
                  <Button
                    size="sm"
                    onPress={() => openReader(id, reply.previous, undefined, current.anchor)}
                  >
                    Previous reply
                  </Button>
                )}
                {reply.next && (
                  <Button
                    size="sm"
                    onPress={() => openReader(id, reply.next, undefined, current.anchor)}
                  >
                    Next reply
                  </Button>
                )}
                {current.anchor && current.anchor !== itemId && (
                  <Button size="sm" onPress={() => openReader(id, current.anchor)}>
                    {bookmarks.some((b) => b.itemId === current.anchor)
                      ? 'Back to bookmark'
                      : 'Back to reply'}
                  </Button>
                )}
              </Row>
              {reply.limited && <Text tone="warning">This response is truncated.</Text>}
              <Box height={410} scroll="y" padding="sm" border radius="md">
                {replyMarkdown(reply.text)}
              </Box>
              {reply.findText && (
                <Stack gap="xs">
                  <Input label="Find in chat" value={reply.findText} />
                  <Text muted size="xs">
                    Copy the phrase, select the chat below, then press Ctrl+F (⌘F on Mac) and paste.
                  </Text>
                  <Text size="sm">
                    {s.originalTitle && s.originalTitle !== s.title
                      ? `“${s.title}” or “${s.originalTitle}”`
                      : s.title}
                  </Text>
                </Stack>
              )}
              {s.workspaceId && (
                <Button size="sm" onPress={workspace}>
                  Open workspace
                </Button>
              )}
              <Input
                label="Bookmark name"
                placeholder="What do you want to return to?"
                value={label}
                maxLength={100}
                onChange={(v) => set(name, v)}
              />
              <Row wrap>
                <Button
                  size="sm"
                  disabled={read(busy) || !label.trim() || saved?.name === label.trim()}
                  onPress={() => save(false)}
                >
                  Save bookmark
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onPress={() => (page ? set(state, { id, page }) : openReader(id))}
                >
                  Browse responses
                </Button>
              </Row>
            </Stack>
          )}
          {!reply && !error && <Text muted>Reading response…</Text>}
          {saved && (
            <Button size="sm" variant="ghost" disabled={read(busy)} onPress={() => save(true)}>
              Remove bookmark
            </Button>
          )}
          {branches.map((child) => (
            <Button variant="ghost" size="sm" onPress={() => choose(child.id)}>
              ↳ Fork · {child.title.slice(0, 80)}
            </Button>
          ))}
        </Stack>
      ) : page ? (
        <Stack gap="xs">
          <Text muted>Choose an assistant response to read or bookmark. Newest first.</Text>
          <List label="Assistant responses">
            {page.items.map((item, i) => {
              const mark = bookmarks.find((b) => b.itemId === item.itemId)
              return (
                <ListItem
                  icon={mark ? 'star' : 'file-text'}
                  title={mark?.name || item.preview.slice(0, 135)}
                  description={item.at ? stamp(item.at, Date.now(), true) : 'Response ' + (i + 1)}
                  onPress={() => openReader(id, item.itemId)}
                />
              )
            })}
          </List>
          {!page.items.length && <Text muted>No assistant replies on this page.</Text>}
          <Row wrap>
            <Button size="sm" onPress={() => openReader(id)}>
              Latest
            </Button>
            {page.before !== undefined && (
              <Button size="sm" onPress={() => openReader(id, undefined, page.before)}>
                Older responses
              </Button>
            )}
          </Row>
        </Stack>
      ) : (
        !error && <Text muted>Loading responses…</Text>
      )}
    </Stack>
  )
}

export function bookmarkList(data: Snapshot, sessions: Session[]) {
  const entries = sessions
    .flatMap((s) => (data.trail.marks?.[s.id]?.bookmarks ?? []).map((b) => ({ s, b })))
    .sort((a, b) => b.b.savedAt - a.b.savedAt)
  if (!entries.length) return null
  return (
    <Stack gap="xs">
      <Heading level={3}>Saved responses</Heading>
      <List label="Saved responses">
        {entries.map(({ s, b }) => (
          <ListItem
            icon="book"
            title={b.name}
            description={s.project + ' · ' + s.title.slice(0, 95)}
            onPress={() => openReader(s.id, b.itemId)}
          />
        ))}
      </List>
    </Stack>
  )
}
export function responseTools(s: Session, data: Snapshot) {
  const forks = data.trail.links.filter(
    (edge) => edge.fork && (edge.child === s.id || edge.parent === s.id),
  )
  return (
    <Stack gap="xs">
      {forks.map((edge) => {
        const child = data.sessions.find((x) => x.id === edge.child)
        const point = child?.forkItemId
        if (!point) return null
        return (
          <Button
            icon="branch"
            size="sm"
            variant="ghost"
            onPress={() => openReader(edge.parent, point)}
          >
            {edge.child === s.id ? 'Read fork point' : 'Fork point · ' + child.title.slice(0, 60)}
          </Button>
        )
      })}
      {bookmarkList(data, [s])}
      {(s.orcaId || s.canRename) && (
        <Button size="sm" icon="book" onPress={() => openReader(s.id)}>
          Browse responses
        </Button>
      )}
    </Stack>
  )
}
