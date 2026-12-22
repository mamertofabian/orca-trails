import { canResume } from './resume'
import { replyMarkdown } from './reply-render'
import {
  atom,
  read,
  set,
  on,
  plugin,
  Stack,
  Row,
  Box,
  Text,
  Heading,
  Badge,
  Button,
  Checkbox,
  IconButton,
  Spinner,
  Input,
  Select,
  List,
  ListItem,
  Card,
  Collapsible,
  Callout,
  Separator,
  type PanelContext,
} from 'orca'
import type { Snapshot, Change, Insight, Session, Destination, ModelSettings, TabGuide } from './protocol'
import { center, sessionMap, seedMap } from './map'
import { daily, gitPanel } from './briefing-panel'
import {
  bookmarkList,
  responseTools,
  responseReader,
  openReader,
  closeReader,
  activeReply,
} from './response-panel'
import { titlePump } from './backfill'
import { groupRuns, workingOrder, type WorkingOrder } from './groups'
import { header, toolsLabel } from './header'
import {
  annotations,
  returnPoints,
  starButton,
  tagLine,
  annotationButtons,
  cancelClear,
  inlineAnnotations,
  noteIcon,
} from './continuity'
import { edit as applyVisit } from './trails'
import { markText, tagChoices } from './marks'
import { locationRow } from './location'
import { stamp, sessionLabel } from './context'
import { defaultModelUrl } from './model-url'

const snapshot = atom<Snapshot | null>(null)
const error = atom('')
const view = atom('Now')
const activeId = atom<string | null>(null)
let focusRevision = 0
const order = atom<WorkingOrder | null>('working-order', null, { persist: 'plugin' })
const held = atom('hold-working-order', false, { persist: 'plugin' })
function orderWorking(data: Snapshot, reset = false) {
  set(order, workingOrder(reset ? null : read(order), data.sessions, Date.now(), read(held)))
}
function orderedWorking(active: Session[]) {
  const working = new Map(active.filter((s) => s.state === 'working').map((s) => [s.id, s]))
  const ordered: Session[] = []
  for (const id of read(order)?.ids ?? []) {
    const session = working.get(id)
    if (session) {
      ordered.push(session)
      working.delete(id)
    }
  }
  return [...ordered, ...working.values()]
}
const starting = atom(false)
const summary = atom('')
const generating = atom(false)
const archive = atom<{
  sessions: Session[]
  warnings: string[]
  cursor?: string
  semantic: boolean
} | null>(null)
const conversation = atom<{ messages: { role: string; text: string }[]; limited: boolean } | null>(
  null,
)
const reading = atom(false)
const notice = atom('')
const noticeSession = atom('')
let reader = 0
async function viewConversation(id: string) {
  const token = ++reader
  set(reading, true)
  set(error, '')
  try {
    const result = await plugin.request('trails.conversation', { id })
    if (token === reader && id === read(selected)) set(conversation, result)
  } catch (e) {
    if (token === reader) fail(e)
  } finally {
    if (token === reader) set(reading, false)
  }
}
function conversationView(s: Session) {
  const result = read(conversation)
  if (!s.id.startsWith('orca:')) return null
  return (
    <Stack gap="xs">
      <Button
        size="sm"
        disabled={read(reading)}
        onPress={() => (result ? set(conversation, null) : viewConversation(s.id))}
      >
        {result ? 'Close conversation' : read(reading) ? 'Reading…' : 'Read conversation'}
      </Button>
      {result && (
        <Stack>
          {result.limited && (
            <Text muted>Showing recent dialogue only. Long messages may be shortened.</Text>
          )}
          {!result.messages.length && <Text>No dialogue available.</Text>}
          <Box height={330} scroll="y" gap="sm">
            {result.messages
              .slice()
              .reverse()
              .map((m) => (
                <Card title={m.role === 'user' ? 'You' : 'Agent'}>
                  {m.role === 'user' ? <Text size="sm">{m.text}</Text> : replyMarkdown(m.text)}
                </Card>
              ))}
          </Box>
        </Stack>
      )}
    </Stack>
  )
}
const results = atom<string[] | null>(null)
const searching = atom(false)
let request = 0
let summaryToken = 0
function resetSearch() {
  request++
  set(archive, null)
  set(searching, false)
  set(results, null)
}
function linkFrom(id: string) {
  clearSummary()
  set(returnTo, {
    view: read(view),
    id: read(selected),
    project: read(project),
    query: read(query),
  })
  set(origin, id)
  set(query, '')
  set(project, '')
  navigate('Find')
}
async function related(id: string) {
  if (read(starting)) return
  set(starting, true)
  set(error, '')
  try {
    const { child, trail } = await plugin.request('trails.related', { id })
    const data = read(snapshot)!
    revision++
    set(snapshot, {
      ...data,
      sessions: [child, ...data.sessions.filter((s) => s.id !== child.id)],
      trail,
    })
    center(child.id, true)
    navigate('Outline')
  } catch (e) {
    fail(e)
  } finally {
    set(starting, false)
  }
}
function clearSummary() {
  summaryToken++
  set(generating, false)
  set(summary, '')
}
async function generate(id: string) {
  set(summary, '')
  const token = ++summaryToken
  set(generating, true)
  set(error, '')
  try {
    let cursor: string | undefined
    do {
      const part: { text: string; cursor?: string } = await plugin.request(
        'trails.summary',
        { id, ...(cursor ? { cursor } : {}) },
        { timeoutMs: 120000 },
      )
      if (token !== summaryToken || read(selected) !== id) return
      set(summary, part.text)
      cursor = part.cursor
    } while (cursor)
  } catch (e) {
    if (token === summaryToken) {
      set(summary, '')
      fail(e)
    }
  } finally {
    if (token === summaryToken) set(generating, false)
  }
}
async function searchHistory(semantic: boolean, cursor?: string) {
  const token = ++request
  set(searching, true)
  set(error, '')
  set(results, null)
  if (!cursor) set(archive, null)
  try {
    const page = await plugin.request(
      'trails.archive',
      { query: read(query), project: read(project), semantic, ...(cursor ? { cursor } : {}) },
      { timeoutMs: 120000 },
    )
    if (token === request) {
      set(archive, { ...page, semantic })
      set(limit, 50)
    }
  } catch (e) {
    if (token === request) fail(e)
  } finally {
    if (token === request) set(searching, false)
  }
}
async function search() {
  set(archive, null)
  const token = ++request
  set(searching, true)
  set(error, '')
  set(results, null)
  try {
    const { ids } = await plugin.request(
      'trails.semantic',
      { query: read(query), project: read(project) },
      { timeoutMs: 60000 },
    )
    if (token === request) set(results, ids)
  } catch (e) {
    if (token === request) fail(e)
  } finally {
    if (token === request) set(searching, false)
  }
}
const starredOnly = atom(false)
const query = atom('')
const project = atom('')
const selected = atom('')
type WorkspaceVisit = { id: string; name: string; branch: string; at: number }
const spaces = atom<WorkspaceVisit[]>('workspace-visits', [], { persist: 'storage' })
const returnTo = atom({ view: '', id: '', project: '', query: '' })
const origin = atom('')
const notes = atom<Insight[] | null | string>(null)
const limit = atom(25)
const busy = atom(false)
const showTools = atom(false)
type ModelDraft = { url: string; modelName: string; apiKey: string; reuseKey: boolean }
const modelDraft = atom<ModelDraft | null>(null)
const modelBusy = atom(false)
const modelMessage = atom('')
const modelError = atom('')
function editModel(value: ModelDraft | null) {
  set(modelDraft, value)
  set(modelMessage, '')
  set(modelError, '')
}
function toggleTools() {
  clearGuide()
  editModel(null)
  set(showTools, !read(showTools))
}
let serverRevision = 0
function modelChanged({ url, modelName = '', hasKey = false }: ModelSettings) {
  serverRevision++
  revision++
  const data = read(snapshot)
  if (data) set(snapshot, { ...data, modelUrl: url, modelName, hasKey })
  editModel(null)
}
async function configureModel(action: 'test' | 'save', draft: ModelDraft) {
  const before = serverRevision
  const { url, modelName, apiKey, reuseKey } = draft
  set(modelBusy, true)
  set(modelError, '')
  set(modelMessage, action === 'test' ? 'Testing connection…' : 'Saving…')
  try {
    const result = await plugin.request(
      'trails.model',
      {
        action,
        url,
        modelName,
        reuseKey,
        ...(apiKey ? { apiKey } : {}),
      },
      { timeoutMs: 60000 },
    )
    if (action === 'save' && before === serverRevision) modelChanged(result)
    else if (before !== serverRevision) {
      const data = read(snapshot)
      if (
        action === 'test' ||
        data?.modelUrl !== result.url ||
        data.modelName !== (result.modelName ?? '') ||
        data.hasKey !== !!result.hasKey
      )
        throw Error('Model settings changed. Check the server in use.')
    }
    set(modelMessage, action === 'test' ? 'Connection successful.' : 'Model settings saved.')
  } catch (e) {
    set(modelMessage, '')
    set(modelError, e instanceof Error ? e.message : String(e))
  } finally {
    set(modelBusy, false)
  }
}
function modelSettings(data: Snapshot) {
  const saved = data.modelUrl ?? defaultModelUrl
  const draft = read(modelDraft) ?? {
    url: saved,
    modelName: data.modelName ?? '',
    apiKey: '',
    reuseKey: !!data.hasKey,
  }
  const busy = read(modelBusy)
  const changed =
    draft.url !== saved ||
    draft.modelName !== (data.modelName ?? '') ||
    !!draft.apiKey ||
    draft.reuseKey !== !!data.hasKey
  return (
    <Stack gap="xs">
      <Separator />
      <Text weight="semibold">Model server</Text>
      <Text muted size="xs">
        Use an OpenAI-compatible API base or chat completions URL. Use HTTPS outside localhost.
      </Text>
      <Input
        label="Model URL"
        value={draft.url}
        disabled={busy}
        onChange={(url) =>
          editModel({ ...draft, url, apiKey: '', reuseKey: !!data.hasKey && url === saved })
        }
      />
      <Input
        label="Model ID (optional)"
        value={draft.modelName}
        disabled={busy}
        placeholder="Server default"
        onChange={(modelName) => editModel({ ...draft, modelName })}
      />
      <Input
        label="API key (optional)"
        type="password"
        value={draft.apiKey}
        disabled={busy}
        placeholder={draft.reuseKey ? 'Enter a replacement key' : 'Bearer token'}
        onChange={(apiKey) =>
          editModel({ ...draft, apiKey, reuseKey: !apiKey && !!data.hasKey && draft.url === saved })
        }
      />
      {draft.reuseKey && (
        <Row wrap>
          <Text size="xs">API key saved</Text>
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onPress={() => editModel({ ...draft, reuseKey: false })}
          >
            Remove saved key
          </Button>
        </Row>
      )}
      {data.hasKey && !draft.reuseKey && (
        <Text size="xs">
          {draft.apiKey ? 'Saving replaces the previous key.' : 'Saving removes the previous key.'}
        </Text>
      )}
      <Text size="xs" muted>
        {saved
          ? 'In use · ' + saved + (data.modelName ? ' · ' + data.modelName : '')
          : 'Model settings unavailable. Save again to restore AI features.'}
      </Text>
      <Text size="xs">
        Testing sends a sample prompt. Cloud providers may charge for requests. After saving, AI
        features can send search queries, private dialogue and Insights to this server.
      </Text>
      {data.naming?.enabled && (
        <Text size="xs" tone="warning">
          Automatic titles are on. Saving can send session excerpts immediately.
        </Text>
      )}
      <Row wrap>
        <Button
          size="sm"
          disabled={busy || !draft.url.trim()}
          onPress={() => configureModel('test', draft)}
        >
          Test connection
        </Button>
        <Button
          size="sm"
          variant="solid"
          disabled={busy || !draft.url.trim() || !changed}
          onPress={() => configureModel('save', draft)}
        >
          Save settings
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onPress={() =>
            editModel({ url: defaultModelUrl, modelName: '', apiKey: '', reuseKey: false })
          }
        >
          Use localhost
        </Button>
      </Row>
      {read(modelMessage) && <Text size="sm">{read(modelMessage)}</Text>}
      {read(modelError) && <Callout tone="danger">{read(modelError)}</Callout>}
      <Separator />
    </Stack>
  )
}
const savingTool = atom(false)
async function changeTool(agent: string, shown: boolean, kind: 'tool' | 'project' | 'environment' = 'tool') {
  set(savingTool, true)
  set(error, '')
  try {
    if (kind === 'environment') await plugin.request('trails.environment', { id: agent, enabled: shown })
    else if (kind === 'project') await plugin.request('trails.project', { project: agent, hidden: !shown })
    else await plugin.request('trails.tool', { agent, hidden: !shown })
    revision++
    resetSearch()
    await refresh()
  } catch (e) {
    fail(e)
  } finally {
    set(savingTool, false)
  }
}
const labels = { waiting: 'Needs you', working: 'Working', done: 'Finished', history: 'History' }
function fail(e: unknown) {
  set(error, e instanceof Error ? e.message : String(e))
}
let pump: () => Promise<void>
const editing = atom('')
const draft = atom('')
const titleBusy = atom(false)
const synced = atom('')
async function naming(enabled: boolean) {
  try {
    set(error, '')
    await plugin.request('trails.naming', { enabled })
    await refresh()
  } catch (e) {
    fail(e)
  }
}
async function titleAction(s: Session, action: 'manual' | 'sync' | 'generate') {
  set(titleBusy, true)
  set(error, '')
  try {
    await plugin.request(
      'trails.title',
      { id: s.id, action, title: action === 'manual' ? read(draft) : s.title },
      { timeoutMs: 60000 },
    )
    set(editing, '')
    set(synced, action === 'sync' ? s.id : '')
    revision++
    await refresh()
  } catch (e) {
    fail(e)
  } finally {
    set(titleBusy, false)
  }
}
function titleControls(s: Session) {
  return (
    <Stack gap="xs">
      {s.orcaTabTitle && s.orcaTabTitle !== s.title && s.orcaTabTitle !== s.originalTitle && (
        <Text muted size="xs">Orca tab · {s.orcaTabTitle}</Text>
      )}
      {s.originalTitle && (
        <Text muted size="xs">
          Original · {s.originalTitle}
        </Text>
      )}
      {read(editing) === s.id ? (
        <Stack>
          <Input
            label="Session title"
            value={read(draft)}
            maxLength={120}
            onChange={(v) => set(draft, v)}
          />
          <Row wrap>
            <Button
              size="sm"
              disabled={read(titleBusy) || !read(draft).trim()}
              onPress={() => titleAction(s, 'manual')}
            >
              Save title
            </Button>
            <Button size="sm" variant="ghost" onPress={() => set(editing, '')}>
              Cancel
            </Button>
          </Row>
          <Text muted size="xs">
            Saved in Trails and protected from automatic changes.
          </Text>
        </Stack>
      ) : (
        <Row wrap gap="xs">
          <Button
            size="sm"
            disabled={read(titleBusy)}
            onPress={() => {
              set(draft, s.title.slice(0, 120))
              set(editing, s.id)
            }}
          >
            Rename
          </Button>
          {s.titleSource !== 'manual' && (
            <Button size="sm" disabled={read(titleBusy)} onPress={() => titleAction(s, 'generate')}>
              Generate title
            </Button>
          )}
          {s.canRename && !s.archived && s.titleSource && (
            <Button
              size="sm"
              disabled={read(titleBusy)}
              tooltip="Apply the displayed title to the native chat in Orca and its history"
              onPress={() => titleAction(s, 'sync')}
            >
              Sync to Orca
            </Button>
          )}
        </Row>
      )}
      {read(synced) === s.id && <Text tone="success">Orca chat renamed.</Text>}
      {s.titleSource === 'manual' && (
        <Text muted size="xs">
          Manual title · protected
        </Text>
      )}
    </Stack>
  )
}
let revision = 0
// HTML hosts the interactive map beside the shared view tree. Navigation
// stays in this panel and never starts a second session discovery.
let focusRequest: string | undefined
function graph(id = '') {
  set(error, '')
  editModel(null)
  set(showTools, false)
  focusRequest = id || undefined
  navigate('Map')
}
export function graphState() {
  if (read(view) !== 'Map' || activeReply() || read(showTools)) return null
  const data = read(snapshot)
  if (!data || data.sessions.some((s) => s.id === read(selected))) return null
  const focus = focusRequest
  focusRequest = undefined
  return { data, focus }
}
export function screenKey() {
  return JSON.stringify([read(view), read(selected), activeReply(), read(showTools), read(origin)])
}
export const graphActions = {
  open,
  resume: resumeSession,
  edit,
  fail,
  navigate({ target, id, itemId }: Destination) {
    set(error, '')
    if (target === 'link') return linkFrom(id)
    if (itemId) return openReader(id, itemId)
    return choose(id)
  },
}
// Keep a single in-flight request and one trailing refresh per panel lifetime.
let refresh: (preferCache?: boolean) => Promise<void>
function refreshQueue(signal: AbortSignal) {
  let queued = false
  let preferCache = true
  let inFlight: Promise<void> | undefined
  async function drain() {
    set(busy, true)
    try {
      do {
        queued = false
        const useCache = preferCache
        preferCache = true
        const stale = await loadSnapshot(signal, useCache)
        if (stale) {
          queued = true
          preferCache = false
        }
      } while (queued && !signal.aborted)
    } finally {
      inFlight = undefined
      if (!signal.aborted) set(busy, false)
    }
  }
  return (cached = false) => {
    if (!cached) preferCache = false
    if (signal.aborted) return Promise.resolve()
    if (inFlight) queued = true
    else inFlight = drain()
    return inFlight
  }
}
async function loadSnapshot(signal: AbortSignal, preferCache: boolean) {
  const before = revision
  const focusBefore = focusRevision
  try {
    const next = await plugin.request('trails.list', { preferCache }, { signal, timeoutMs: 20000 })
    if (signal.aborted) return
    if (before === revision) {
      const id = read(selected)
      if (id) {
        const old = read(snapshot)?.sessions.find((s) => s.id === id)
        const current = next.sessions.find((s) => s.id === id)
        if (
          old?.updatedAt !== current?.updatedAt ||
          old?.last !== current?.last ||
          old?.title !== current?.title
        )
          clearSummary()
      }
      if (read(project) && !next.sessions.some((s) => s.project === read(project))) set(project, '')
      // Only live data can start a new five-minute window.
      if (!next.revalidate) orderWorking(next)
      if (focusBefore === focusRevision) set(activeId, next.activeId ?? null)
      const target = read(guide)
      if (target && !next.sessions.some((s) => s.id === target.id))
        clearGuide()
      set(snapshot, next)
      if (!next.revalidate) void pump()
      return next.revalidate
    } else return true
  } catch (e) {
    if (!signal.aborted) fail(e)
  }
}
export function setup(ctx: PanelContext) {
  clearGuide()
  ctx.signal.addEventListener('abort', clearGuide, { once: true })
  editModel(null)
  refresh = refreshQueue(ctx.signal)
  pump = titlePump(
    plugin,
    () => read(snapshot),
    (data) => set(snapshot, data),
    fail,
    ctx.signal,
  )
  ctx.subscriptions.push(
    plugin.on('trails.modelChanged', modelChanged),
    plugin.on('trails.focus', ({ id }) => {
      focusRevision++
      set(activeId, id)
      if (id && read(guide)?.id === id) clearGuide()
    }),
    plugin.on('trails.observed', ({ id, at }) => {
      const data = read(snapshot)
      if (data && data.sessions.some((s) => s.id === id) && at > (data.trail.visits[0]?.at ?? 0)) {
        const trail = applyVisit(data.trail, 'visit', id, '', at)
        revision++
        set(snapshot, { ...data, trail })
      }
    }),
    on('workspace.changed', ({ context }) => {
      if (!context) return
      const { workspaceId, displayName: name, branch } = context
      const id = workspaceId || JSON.stringify([name, branch])
      const previous = read(spaces)
      if (previous[0]?.id !== id)
        set(spaces, [{ id, name, branch, at: Date.now() }, ...previous.slice(0, 99)])
    }),
    on('agent.status.changed', () => {
      if (read(ctx.visible)) void refresh()
    }),
  )
  void refresh(true)
}
async function edit(change: Change, onError = fail) {
  try {
    set(error, '')
    if (change.action === 'star' || change.action === 'annotate' || change.action === 'pin')
      includeArchiveHit(change.id)
    const trail = await plugin.request('trails.edit', change)
    revision++
    set(snapshot, { ...read(snapshot)!, trail })
    return true
  } catch (e) {
    onError(e)
    return false
  }
}
function navigate(tab: string) {
  clearGuide()
  cancelClear()
  closeReader()
  resetSearch()
  set(notice, '')
  set(conversation, null)
  if (tab === 'Outline' && read(snapshot)) seedMap(read(snapshot)!)
  set(starredOnly, false)
  set(view, tab)
  set(selected, '')
  set(limit, 25)
}
function includeArchiveHit(id: string) {
  const hit = read(archive)?.sessions.find((s) => s.id === id)
  const data = read(snapshot)
  if (hit && data && !data.sessions.some((s) => s.id === id)) {
    const { searchSnippet, ...session } = hit
    set(snapshot, { ...data, sessions: [session, ...data.sessions] })
  }
}
async function choose(id: string) {
  clearGuide()
  cancelClear()
  closeReader()
  set(error, '')
  includeArchiveHit(id)
  const data = read(snapshot)
  reader++
  set(conversation, null)
  set(reading, false)
  set(notice, '')
  const parent = read(origin)
  if (parent) {
    if (
      await edit({
        action: 'merge',
        id,
        parent,
      })
    ) {
      set(origin, '')
      center(id, true)
      navigate('Outline')
    }
    return
  }
  clearSummary()
  set(editing, '')
  set(synced, '')
  set(selected, id)
  set(notes, null)
  await edit({ id, action: 'visit' })
  if (read(selected) === id) await loadBrief(id)
}
let lookup = 0
async function loadBrief(id: string) {
  const token = ++lookup
  set(notes, null)
  try {
    const result = await plugin.request('trails.brief', { id })
    if (read(selected) === id && token === lookup) set(notes, result.insights)
  } catch (e) {
    if (read(selected) === id && token === lookup)
      set(notes, e instanceof Error ? e.message : String(e))
  }
}
const guide = atom<(TabGuide & { id: string }) | null>(null)
let guideTimer: ReturnType<typeof setTimeout> | undefined
let navigation = 0
function clearGuide() {
  navigation++
  clearTimeout(guideTimer)
  if (read(guide)) set(guide, null)
}
const guideProps = { className: 'tab-guide', padding: 'md', gap: 'xs' } as const
function tabGuide(data: Snapshot) {
  const target = read(guide)
  if (
    !target ||
    !data.sessions.some(
      (s) => s.id === target.id && s.paneKey && !s.archived && s.state !== 'history',
    )
  )
    return null
  const { pane, position, total, title } = target
  return (
    <Stack {...guideProps}>
      <Row justify="between">
        <Text weight="semibold">
          {(pane ? pane + ' pane · ' : '') + 'Tab ' + position + ' of ' + total}
        </Text>
        <Button size="xs" variant="ghost" tooltip="Close tab guide" onPress={clearGuide}>
          ✕
        </Button>
      </Row>
      {total <= 40 && (
        <Row gap="xs">
          {Array.from({ length: total }, (_, i) => (
            <Box
              grow
              width={0}
              height={7}
              radius="sm"
              background={i + 1 === position ? 'accent' : 'muted'}
            />
          ))}
        </Row>
      )}
      {title && <Text size="sm">{title}</Text>}
    </Stack>
  )
}
async function requestOpen(id: string, resume = false) {
  clearGuide()
  const token = navigation
  const before = focusRevision
  const screen = screenKey()
  const result = await plugin.request('trails.open', { id, resume }, { timeoutMs: 20000 })
  // The worker checked the layout on click. A cached Active badge can lag behind it.
  if (result.opened && result.guide && token === navigation && screen === screenKey() &&
      (before === focusRevision || read(activeId) !== id)) {
    set(guide, { ...result.guide, id })
    guideTimer = setTimeout(clearGuide, 10000)
  }
  return result
}
async function open(id: string, resume = false) {
  set(notice, '')
  set(error, '')
  const pending = requestOpen(id, resume)
  const token = navigation
  try {
    const result = await pending
    if (token !== navigation) return
    if (!result.opened) set(error, 'Orca could not focus the requested workspace or terminal.')
    else if (result.message) {
      set(noticeSession, id)
      set(notice, result.message)
    } else {
      // A workspace switch alone does not establish that the chat was read.
      if (result.exact === false && read(snapshot)?.sessions.some((s) => s.id === id && (s.paneKey || s.remoteHost)))
        return
      includeArchiveHit(id)
      await edit({ id, action: 'visit' })
      if (resume) await refresh()
    }
  } catch (e) {
    if (token === navigation) fail(e)
  }
}
const resuming = atom(false)
async function resumeSession(id: string) {
  if (read(resuming)) return
  set(resuming, true)
  try {
    await open(id, true)
  } finally {
    set(resuming, false)
  }
}
function resumeButton(s: Session, compact = false) {
  if (!canResume(s)) return null
  return (
    <Button
      size="sm"
      disabled={read(resuming)}
      tooltip={'Resume in terminal · ' + sessionLabel(s).slice(0, 125)}
      onPress={() => resumeSession(s.id)}
    >
      {compact ? 'Resume' : 'Resume in terminal'}
    </Button>
  )
}
function brief(s: Session, data: Snapshot) {
  const custom = data.modelUrl && data.modelUrl !== defaultModelUrl
  const pinned = data.trail.pins.includes(s.id)
  const parents = data.trail.links.filter((l) => l.child === s.id)
  const insights = read(notes)
  return (
    <Stack gap="md">
      <Row justify="between">
        <Button size="sm" variant="ghost" onPress={() => set(selected, '')}>
          ← Back
        </Button>
        {starButton(s.id, !!data.trail.marks?.[s.id]?.star, edit)}
        <Button size="sm" onPress={() => edit({ action: 'pin', id: s.id })}>
          {pinned ? 'Unpin' : 'Pin'}
        </Button>
      </Row>
      {locationRow(s)}
      {s.branch && s.workspaceId && s.workspace !== s.branch && (
        <Text muted>Workspace · {s.workspace}</Text>
      )}
      <Heading>{sessionLabel(s)}</Heading>
      {annotations(s, data, edit, choose)}

      {responseTools(s, data)}
      {conversationView(s)}
      {titleControls(s)}
      <Row wrap>
        <Badge>{s.agent}</Badge>
        <Text muted>{s.archived ? 'Saved reference' : labels[s.state]}</Text>
        <Text muted>{stamp(s.updatedAt)}</Text>
      </Row>
      {stamp(s.updatedAt) !== stamp(s.updatedAt, Date.now(), true) && (
        <Text muted size="xs">
          {stamp(s.updatedAt, Date.now(), true)}
        </Text>
      )}
      {s.workspaceId && (
        <Row wrap>
          <Button size="sm" onPress={() => open(s.id)}>
            Open workspace
          </Button>
          {!s.archived && !s.remoteHost && ['codex', 'claude'].includes(s.agent) && (
            <Button
              icon="add"
              size="sm"
              disabled={read(starting)}
              tooltip="Blank conversation in this workspace, linked to this session"
              onPress={() => related(s.id)}
            >
              {read(starting) ? 'Opening…' : 'New related chat'}
            </Button>
          )}
          {resumeButton(s)}
        </Row>
      )}
      {gitPanel(s)}
      <Stack gap="xs">
        <Button
          icon="lightbulb"
          size="sm"
          disabled={read(generating)}
          onPress={() => generate(s.id)}
        >
          {read(generating)
            ? custom ? 'Summarizing…' : 'Summarizing locally…'
            : read(summary)
              ? 'Regenerate summary'
              : custom ? 'Summarize' : 'Summarize locally'}
        </Button>
        {read(generating) && (
          <Button size="sm" variant="ghost" onPress={clearSummary}>
            Stop review
          </Button>
        )}
        {read(summary) && (
          <Card title={read(generating) ? 'Review progress' : custom ? 'AI summary' : 'Local AI summary'}>
            <Text>{read(summary)}</Text>
          </Card>
        )}
        <Text muted size="xs">
          Uses available dialogue, replies and matching Insights. Coverage appears with the summary.
        </Text>
      </Stack>
      {s.last && <Card title="Last reply">{replyMarkdown(s.last)}</Card>}
      <Separator />
      <Heading level={3}>Connections</Heading>
      {parents.map((edge) => (
        <Stack gap="xs">
          <Text muted size="xs">
            Parent · {sessionLabel(data.sessions.find((p) => p.id === edge.parent)).slice(0, 70)}
          </Text>
          <Button
            size="sm"
            variant="ghost"
            onPress={() => edit({ action: 'unlink', id: s.id, parent: edge.parent })}
          >
            {edge.fork ? 'Hide fork' : 'Detach'}
          </Button>
        </Stack>
      ))}
      <Button icon="branch" size="sm" onPress={() => linkFrom(s.id)}>
        Link continuation
      </Button>
      <Button icon="branch" onPress={() => graph(s.id)}>
        Explore on map
      </Button>
      <Heading level={3}>Claude Insights</Heading>
      {typeof insights === 'string' ? (
        <Callout tone="warning" title="Insights unavailable">
          {insights}
        </Callout>
      ) : !insights ? (
        <Text muted>Looking up notes…</Text>
      ) : insights.length ? (
        insights.map((n) => (
          <Collapsible title={n.title} description={stamp(n.date)}>
            <Text weight="medium">{n.prompt}</Text>
            {replyMarkdown(n.summary)}
            <Text muted>{n.tags.join(' · ')}</Text>
          </Collapsible>
        ))
      ) : (
        <Text muted>
          {s.nativeId && s.workspaceId
            ? 'No matching notes.'
            : 'Requires a history entry with a provider ID and workspace.'}
        </Text>
      )}
    </Stack>
  )
}
const sessionRowProps = { gap: 'none', className: 'session-row' } as const
function liveNow(s: Session) {
  return read(view) === 'Now' && !s.archived && s.state !== 'history' && !!s.paneKey
}
function sessionRow(s: Session, slot: string, visitedAt?: number) {
  const picking = Boolean(read(origin))
  const trail = read(snapshot)?.trail
  const mark = trail?.marks?.[s.id]
  const pinned = trail?.pins.includes(s.id) ?? false
  const live = liveNow(s)
  const current = live && read(activeId) === s.id
  const description = [
    stamp(visitedAt ?? s.updatedAt),
    s.agent,
    s.archived ? 'Saved' : s.state === 'history' ? 'History' : live ? '' : 'Open',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <Stack {...sessionRowProps}>
      <Row justify="between" gap="xs">
        <Box grow>{locationRow(s)}</Box>
        {!picking && annotationButtons(s.id, mark, slot)}
        {!picking && (
          <Row gap="none">
            {starButton(s.id, !!mark?.star, edit, true)}
            <Button
              size="sm"
              variant="ghost"
              tone={pinned ? 'accent' : 'neutral'}
              tooltip={pinned ? 'Unpin session' : 'Pin session'}
              {...{ compactIcon: 'pin', pressed: pinned }}
              onPress={() => edit({ action: 'pin', id: s.id })}
            >
              {pinned ? 'Unpin' : 'Pin'}
            </Button>
          </Row>
        )}
      </Row>
      {picking ? tagLine(mark) : inlineAnnotations(s.id, trail?.marks, slot, edit)}
      {picking && mark?.note && (
        <Text {...noteIcon} size="xs" muted truncate>
          {mark.note.slice(0, 150)}
        </Text>
      )}
      {s.searchSnippet && (
        <Text size="xs" muted>
          {s.searchSnippet}
        </Text>
      )}
      <Row align="center" gap="xs">
        <Box grow>
          <List>
            <ListItem
              icon={
                picking
                  ? 'link'
                  : s.state === 'waiting'
                    ? 'bell'
                    : s.state === 'working'
                      ? 'activity'
                      : s.state === 'done'
                        ? 'check'
                        : 'file-text'
              }
              title={sessionLabel(s).slice(0, 125)}
              description={description}
              current={current || undefined}
              {...(live ? { sessionStatus: current ? 'Active' : 'Open' } : {})}
              onPress={() => (picking || !s.workspaceId ? choose(s.id) : open(s.id))}
            />
          </List>
          {!picking && !s.workspaceId && (
            <Text size="xs" muted>
              {s.remoteHost ? 'Remote workspace unavailable in this window' : 'Workspace unavailable'}
            </Text>
          )}
        </Box>
        {!picking && (
          <Box shrink={false} align="end" gap="none">
            <Row gap="none">
              {s.workspaceId && (
                <IconButton
                  size="sm"
                  variant="ghost"
                  label="Open workspace"
                  icon="folder"
                  onPress={() => open(s.id)}
                />
              )}
              <Button
                size="sm"
                variant="ghost"
                tooltip={'Session details · ' + sessionLabel(s).slice(0, 125)}
                onPress={() => choose(s.id)}
              >
                Details
              </Button>
            </Row>
            {resumeButton(s, true)}
          </Box>
        )}
      </Row>
    </Stack>
  )
}
const collapsedSections = atom<string[]>('collapsed-now-sections', [], { persist: 'plugin' })
const selectedTags = atom<string[]>('now-tag-groups', [], { persist: 'plugin' })

function tagGroupPicker(data: Snapshot) {
  const selected = read(selectedTags)
  const enabled = new Set(selected.map((tag) => tag.toLowerCase()))
  const saved = Object.values(data.trail.marks ?? {}).flatMap((mark) => mark.tags ?? [])
  // Keep an unused selection available so it can still be turned off.
  const choices = tagChoices(saved)
  const available = new Set(choices.map((tag) => tag.toLowerCase()))
  choices.push(...selected.filter((tag) => !available.has(tag.toLowerCase())))
  return (
    <Collapsible title="Tag groups" description={selected.length + ' selected'}>
      <Stack gap="sm">
        <Text size="xs" muted>
          Show groups in Now in the order you select them. Empty groups stay hidden.
        </Text>
        <Row wrap gap="sm">
          {choices.map((tag) => (
            <Checkbox
              label={'#' + tag}
              checked={enabled.has(tag.toLowerCase())}
              onChange={(checked) => {
                const others = read(selectedTags).filter((t) => t.toLowerCase() !== tag.toLowerCase())
                set(selectedTags, checked ? [...others, tag] : others)
              }}
            />
          ))}
        </Row>
      </Stack>
    </Collapsible>
  )
}

function tagGroups(data: Snapshot, matches: Session[]) {
  const selected = read(selectedTags)
  if (!selected.length) return null
  const groups = new Map(selected.map((tag) => [tag.toLowerCase(), [] as Session[]]))
  for (const s of matches) {
    // Merged history and live marks can contain different spellings of one tag.
    const tags = data.trail.marks?.[s.id]?.tags
    if (!tags?.length) continue
    for (const key of new Set(tags.map((tag) => tag.toLowerCase()))) groups.get(key)?.push(s)
  }
  return selected.map((tag) => rows('#' + tag, groups.get(tag.toLowerCase())!))
}

function rows(title: string, entries: Session[], working = false) {
  if (!entries.length) return null
  if (title.startsWith('#') || title === 'Starred' || title === 'Pinned' || title === 'Finished') {
    const open = !read(collapsedSections).includes(title)
    return (
      <Collapsible
        title={title}
        open={open}
        {...{ count: entries.length }}
        onChange={(expanded) => {
          const others = read(collapsedSections).filter((name) => name !== title)
          set(collapsedSections, expanded ? others : [...others, title])
        }}
      >
        {open && sessionGroups(title, entries)}
      </Collapsible>
    )
  }
  return (
    <Stack gap="xs">
      <Row justify="between">
        <Text weight="semibold" tone={title === 'Needs you' ? 'warning' : 'accent'}>
          {title}
        </Text>
        <Row gap="sm">
          {working && (
            <Checkbox
              label="Hold order"
              checked={read(held)}
              onChange={(value) => {
                set(held, value)
                if (!value && read(snapshot)) orderWorking(read(snapshot)!, true)
              }}
            />
          )}
          <Badge>{entries.length}</Badge>
        </Row>
      </Row>
      {sessionGroups(title, entries)}
    </Stack>
  )
}
function sessionGroups(title: string, entries: Session[]) {
  const groups =
    title === 'Starred'
      ? entries.map((s) => ({ label: s.title, sessions: [s] }))
      : groupRuns(entries)
  const count = title === 'Finished' && read(limit) === 25 ? 5 : read(limit)
  return (
    <Stack gap="xs">
      {groups.slice(0, count).map((group) =>
        group.sessions.length === 1 ? (
          sessionRow(group.sessions[0], title)
        ) : (
          <Stack
            gap="none"
            {...(group.sessions.some((s) => liveNow(s) && s.id === read(activeId))
              ? { className: 'active-runs' }
              : {})}
          >
            {locationRow(group.sessions[0])}
            <Collapsible
              title={group.sessions.length + ' runs · ' + group.label.slice(0, 95)}
              description={group.sessions[0].agent + ' · ' + stamp(group.sessions[0].updatedAt)}
            >
              <Stack gap="xs">
                {group.sessions.slice(0, read(limit)).map((s) => sessionRow(s, title))}
                {group.sessions.length > read(limit) && (
                  <Button variant="ghost" onPress={() => set(limit, read(limit) + 25)}>
                    More runs
                  </Button>
                )}
              </Stack>
            </Collapsible>
          </Stack>
        ),
      )}
      {groups.length > count && (
        <Button variant="ghost" onPress={() => set(limit, read(limit) + 25)}>
          Show more
        </Button>
      )}
    </Stack>
  )
}
function overview(data: Snapshot) {
  const tab = read(view)
  const all = data.sessions
  if (tab === 'Map')
    return data.warnings
      .filter((w) => !w.startsWith('Showing the latest'))
      .map((w) => (
        <Text tone="warning" size="xs">
          {w}
        </Text>
      ))
  const link = read(origin)
  const projects = [...new Set(all.map((s) => s.project))].sort()
  const q = read(query).toLowerCase().trim()
  const page = read(archive)
  const ranked = read(results)
  // Keep archive snippets and ordering, but use live session state after a resume.
  const refreshed = new Map<string, Session>()
  if (page) {
    for (const s of all) {
      if (s.archived) continue
      refreshed.set(s.id, s)
      if (s.mergedId) refreshed.set(s.mergedId, s)
    }
  }
  const found = page
    ? page.sessions
        .map((hit) => {
          const current = refreshed.get(hit.id)
          return current ? { ...current, searchSnippet: hit.searchSnippet } : hit
        })
        .filter((s) => s.id !== link)
    : tab === 'Find' && ranked
      ? ranked.map((id) => all.find((s) => s.id === id)!).filter((s) => s && s.id !== link)
      : all.filter(
          (s) =>
            s.id !== link &&
            (!read(project) || s.project === read(project)) &&
            [
              s.title,
              s.orcaTabTitle,
              s.originalTitle,
              s.project,
              s.workspace,
              s.branch,
              s.agent,
              s.remoteHost,
              s.last,
              markText(data.trail.marks?.[s.id]),
            ]
              .join(' ')
              .toLowerCase()
              .includes(q),
        )
  const matches = read(starredOnly) ? found.filter((s) => data.trail.marks?.[s.id]?.star) : found
  const active = matches.filter((s) => s.state !== 'history')
  return (
    <Stack gap="md">
      {link ? (
        <Callout title="Choose a continuation">
          <Text>{sessionLabel(all.find((s) => s.id === link))}</Text>
          <Text muted>Choosing a session adds this parent and keeps its existing connections.</Text>
          <Button
            size="sm"
            onPress={() => {
              const prev = read(returnTo)
              set(origin, '')
              navigate(prev.view)
              set(query, prev.query)
              set(project, prev.project)
              set(selected, prev.id)
              if (prev.id) {
                clearSummary()
                return loadBrief(prev.id)
              }
            }}
          >
            Cancel
          </Button>
        </Callout>
      ) : null}
      {tab === 'Outline' ? (
        sessionMap(data, choose, edit, linkFrom, resumeButton)
      ) : tab === 'Visits' ? (
        <Stack>
          <Text muted>
            {data.trail.visits.length
              ? 'Sessions opened here and observed pane changes, newest first.'
              : 'Open a session in Trails to start your visit history.'}
          </Text>
          <Heading level={3}>Session visits</Heading>
          {data.trail.visits.map((v) => {
            const s = all.find((s) => s.id === v.id)
            return s && sessionRow(s, 'visit-' + v.at, v.at)
          })}
          <Heading level={3}>Workspace activity</Heading>
          <Text muted size="xs">
            Workspace changes observed while Trails is loaded.
          </Text>
          <List label="Workspace activity">
            {read(spaces).map((w) => (
              <ListItem title={w.name} icon="folder" description={stamp(w.at) + ' · ' + w.branch} />
            ))}
          </List>
        </Stack>
      ) : (
        <Stack gap="md">
          <Input
            type="search"
            label="Search"
            labelHidden
            placeholder="Filter titles, branches, #tags, notes…"
            value={read(query)}
            onChange={(v) => {
              resetSearch()
              set(query, v)
              set(limit, 25)
            }}
          />
          <Select
            label="Project"
            labelHidden
            value={read(project) || '*'}
            options={[
              { value: '*', label: 'All projects' },
              ...projects.map((p) => ({ value: p, label: p })),
            ]}
            onChange={(v) => {
              resetSearch()
              set(project, v === '*' ? '' : v)
            }}
          />
          {tab === 'Find' ? (
            <Stack>
              <Checkbox
                label="Starred only"
                checked={read(starredOnly)}
                onChange={(v) => set(starredOnly, v)}
              />
              <Row wrap>
                <Button icon="search" disabled={read(searching) || !q} onPress={search}>
                  {read(searching) ? 'Searching…' : 'Search by meaning'}
                </Button>
                <Button disabled={read(searching) || !q} onPress={() => searchHistory(false)}>
                  Full history
                </Button>
                <Button disabled={read(searching) || !q} onPress={() => searchHistory(true)}>
                  Vector search
                </Button>
                {(ranked || page) && (
                  <Button variant="ghost" onPress={resetSearch}>
                    Exact filter
                  </Button>
                )}
              </Row>
              {page?.warnings.map((w) => (
                <Text size="xs" muted>
                  {w}
                </Text>
              ))}
              {page?.cursor && (
                <Button
                  disabled={read(searching)}
                  onPress={() => searchHistory(page.semantic, page.cursor)}
                >
                  Next page
                </Button>
              )}
              {!read(searching) &&
                rows(
                  page
                    ? page.semantic
                      ? 'Vector matches'
                      : 'Archive matches'
                    : ranked
                      ? 'Semantic matches'
                      : 'Sessions',
                  matches,
                )}
              {!read(searching) && !matches.length && (
                <Text muted>
                  {page ? 'No visible matches on this page.' : 'No matches in loaded sessions.'}
                </Text>
              )}
            </Stack>
          ) : (
            <Stack gap="md">
              {bookmarkList(data, matches)}
              {returnPoints(data, matches, choose, q ? '' : read(project), edit)}
              {!q && !read(project) && daily(data, choose)}
              {rows(
                'Starred',
                matches.filter(
                  (s) => data.trail.marks?.[s.id]?.star && !data.trail.marks?.[s.id]?.resume,
                ),
              )}
              {rows(
                'Pinned',
                matches.filter((s) => data.trail.pins.includes(s.id)),
              )}
              {tagGroups(data, matches)}
              {(['waiting', 'working', 'done'] as const).map((state) =>
                rows(
                  labels[state],
                  state === 'working'
                    ? orderedWorking(active)
                    : active.filter((s) => s.state === state),
                  state === 'working',
                ),
              )}
              {!active.length && (
                <Text muted>No open sessions match. Use Find for recent history.</Text>
              )}
            </Stack>
          )}
        </Stack>
      )}
      {data.warnings.map((w) => (
        <Text size="xs" muted>
          {w}
        </Text>
      ))}
    </Stack>
  )
}
export default function Panel() {
  const data = read(snapshot)
  const current = data?.sessions.find((s) => s.id === read(selected))
  return (
    <Stack gap="md">
      <Row gap="none">
        <Box width={header.titleWidth} justify="center">
          <Heading>{header.title}</Heading>
        </Box>
        <Box width={header.toolsWidth} align="center" justify="center">
          <Button
            disabled={!data || !!current || !!read(origin)}
            size="sm"
            variant="ghost"
            onPress={toggleTools}
          >
            {toolsLabel(data)}
          </Button>
        </Box>
        <Box
          width={header.size}
          height={header.size}
          shrink={false}
          align="center"
          justify="center"
        >
          {read(busy) ? (
            <Spinner label="Refreshing sessions" labelHidden />
          ) : (
            <IconButton
              variant="ghost"
              icon="refresh"
              size="sm"
              label="Refresh"
              onPress={async () => {
                set(error, '')
                clearSummary()
                await refresh()
                if (read(selected)) await loadBrief(read(selected))
              }}
            />
          )}
        </Box>
      </Row>
      {!current && !read(origin) && (
        <Row gap="none">
          {header.tabs.map(({ label, width }) => (
            <Box width={width} height={header.size} align="center" justify="center">
              <Button
                size="sm"
                variant={label === read(view) ? 'solid' : 'ghost'}
                onPress={() => (label === 'Map' ? graph() : navigate(label))}
              >
                {label}
              </Button>
            </Box>
          ))}
        </Row>
      )}
      {read(error) && <Callout tone="danger">{read(error)}</Callout>}
      {read(notice) && (
        <Callout tone="warning">
          <Text>{read(notice)}</Text>
          <Row wrap>
            {!current && read(noticeSession).startsWith('orca:') && (
              <Button
                size="sm"
                onPress={async () => {
                  const id = read(noticeSession)
                  await choose(id)
                  await viewConversation(id)
                }}
              >
                Read conversation
              </Button>
            )}
            <Button size="sm" variant="ghost" onPress={() => set(notice, '')}>
              Dismiss
            </Button>
          </Row>
        </Callout>
      )}
      {data?.modelUrl === '' && !read(showTools) && (
        <Callout tone="warning">Cannot read the model URL. Open Tools to set it again.</Callout>
      )}
      {data?.naming?.issue && !read(showTools) && (
        <Callout tone="warning" title="Title generation">
          {data.naming.issue} Open Tools to retry.
        </Callout>
      )}
      {data && !current && !read(origin) && read(showTools) && (
        <Card
          title="Visible tools"
          description="Uncheck a tool to hide its sessions throughout Trails. Saved links and visits are preserved."
        >
          <Row wrap>
            {data.tools?.map((agent) => (
              <Checkbox
                label={agent}
                checked={!data.hiddenTools?.includes(agent)}
                disabled={read(savingTool)}
                onChange={(shown) => changeTool(agent, shown)}
              />
            ))}
          </Row>
          {data.projects && (
            <Collapsible
              title="Visible projects"
              description={(data.hiddenProjects?.length ?? 0) + ' hidden'}
            >
              <Stack gap="xs">
                {data.projects.map((p) => (
                  <Checkbox
                    label={p}
                    checked={!data.hiddenProjects?.includes(p)}
                    disabled={read(savingTool)}
                    onChange={(shown) => changeTool(p, shown, 'project')}
                  />
                ))}
              </Stack>
            </Collapsible>
          )}
          {!!data.environments?.length && (
            <Collapsible title="Paired servers" description="Include sessions from additional Orca servers">
              <Stack gap="xs">
                {data.environments.map((host) => (
                  <Checkbox label={host.name} checked={host.enabled} disabled={read(savingTool)}
                    onChange={(shown) => changeTool(host.id, shown, 'environment')} />
                ))}
                <Text size="xs" muted>
                  Refresh reads open sessions and reply excerpts from selected servers.
                </Text>
              </Stack>
            </Collapsible>
          )}
          {tagGroupPicker(data)}
          {modelSettings(data)}
          {data.naming && (
            <Stack gap="xs">
              <Checkbox
                label={data.modelUrl && data.modelUrl !== defaultModelUrl ? 'Automatic titles' : 'Automatic local titles'}
                checked={data.naming.enabled}
                onChange={(enabled) => naming(enabled)}
              />
              <Text muted size="xs">
                Names new replies and backfills visible history with the configured model. Original
                titles stay searchable. Orca chat names only change when you sync.
              </Text>
              <Text muted size="xs">
                {data.naming.remaining} remaining · {data.naming.enabled ? 'Enabled' : 'Paused'}
              </Text>
              {data.naming.issue && <Callout tone="warning">{data.naming.issue}</Callout>}
              {(!data.naming.enabled || data.naming.issue) && (
                <Button size="sm" onPress={() => naming(true)}>
                  Resume backfill
                </Button>
              )}
            </Stack>
          )}
          <Button size="sm" variant="ghost" onPress={toggleTools}>
            Done
          </Button>
        </Card>
      )}
      {data &&
        (responseReader(data, edit, choose, requestOpen) ?? (current ? brief(current, data) : overview(data)))}
      {data && tabGuide(data)}
    </Stack>
  )
}
