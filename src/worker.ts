import { canResume } from './resume'
import type { OrcaWorkerApi } from 'orca/worker'
import { searchArchive, restoreArchive } from './archive'
import { focusSession, focusChat, observedFocus, readConversation } from './focus'
import { response, responses } from './responses'
import { discover } from './sessions'
import { lookupInsights } from './insights'
import { identities, resolveTrail, IdentityConflict } from './identity'
import { titles, type Services } from './titles'
import { edit, withForks, createsCycle } from './trails'
import { randomUUID } from 'node:crypto'
import { createSummary, dailyReview } from './briefing-summary'
import { gitSummary } from './briefing-git'
import { semantic, modelAt } from './ai'
import { modelSettings } from './model-settings'
import { generateTitle } from './title-source'
import { renameChat } from './rename'
import { markSession } from './marks'
import { launchRelated } from './related'
import type { Change, Session, Trail, PairedEnvironment } from './protocol'

type Saved = { trail: Trail; records: Session[] }
const cacheLifetimeMs = 30_000
const key = 'trail-v1'
const toolKey = 'excluded-tools'
function provider(s: Session) {
  return s.agent.trim().toLowerCase()
}
export function register(
  orca: OrcaWorkerApi,
  load: typeof discover,
  launch = launchRelated,
  services?: Services,
  now: () => number = Date.now,
  summarizeSession = createSummary,
  makeModel = modelAt,
) {
  // The session map and its corresponding trail are scoped to this worker.
  // Reproject names and filters on every read.
  type Discovery = { at: number; warnings: string[]; trail: Trail; environments?: PairedEnvironment[] }
  let cache: Discovery | undefined
  let inFlight: Promise<Discovery> | undefined
  let sessions = new Map<string, Session>()
  const history = new Map<string, Session>()
  let pending = Promise.resolve()
  let excluded = new Set<string>()
  let hiddenProjects = new Set<string>()
  let enabledServers = new Set<string>()
  let aliases = new Map<string, string>()
  const { configuredModel, current: currentModel } = modelSettings(orca, makeModel)
  const names = titles(
    orca,
    () => [...sessions.values()].filter(visible),
    find,
    services ?? { generate: (session) => generateTitle(session, configuredModel()), sync: renameChat },
    ensureLoaded,
  )
  async function exclusions(key = toolKey) {
    const value = await orca.storage.get(key)
    if (value == null) return new Set<string>()
    if (!Array.isArray(value) || !value.every((v) => typeof v === 'string'))
      throw Error('Unreadable tool exclusions')
    return new Set<string>(value)
  }
  function serverVisible(s: Session) {
    return !s.pairedEnvironment || enabledServers.has(s.pairedEnvironment)
  }
  function visible(s: Session) {
    return serverVisible(s) && !excluded.has(provider(s)) && !hiddenProjects.has(s.project)
  }
  function visibleTrail(raw: Trail): Trail {
    const trail = withForks(raw, [...sessions.values()].filter(visible))
    if (!excluded.size && !hiddenProjects.size && [...sessions.values()].every(serverVisible)) return trail
    const ids = new Set(
      [...sessions.values(), ...history.values()].filter(visible).map((s) => s.id),
    )
    const readAt = Object.fromEntries(
      Object.entries(trail.readAt ?? {}).filter(([id]) => ids.has(id)),
    )
    const both = (link: { parent: string; child: string }) =>
      ids.has(link.child) && ids.has(link.parent)
    return {
      ...(Object.keys(readAt).length ? { readAt } : {}),
      hiddenParentChildren: trail.links
        .filter((l) => ids.has(l.child) && !ids.has(l.parent))
        .map((l) => l.child),
      links: trail.links.filter(both),
      ...(trail.marks
        ? { marks: Object.fromEntries(Object.entries(trail.marks).filter(([id]) => ids.has(id))) }
        : {}),
      pins: trail.pins.filter((id) => ids.has(id)),
      visits: trail.visits.filter((v) => ids.has(v.id)),
      ...(trail.dismissed ? { dismissed: trail.dismissed.filter(both) } : {}),
    }
  }
  orca.panels.handle('trails.tool', ({ agent, hidden }) =>
    preference(toolKey, agent.trim().toLowerCase(), hidden),
  )
  orca.panels.handle('trails.project', ({ project, hidden }) =>
    preference('excluded-projects', project, hidden),
  )
  orca.panels.handle('trails.environment', async ({ id, enabled }) => {
    await ensureLoaded()
    if (!cache?.environments?.some((item) => item.id === id))
      throw Error('Unknown paired server. Refresh Trails.')
    const result = await preference('paired-environments', id, enabled)
    // A discovery that started before the toggle may still be reading old settings.
    await inFlight
    if (cache) cache.at = -Infinity
    return result
  })
  function preference(key: string, name: string, included: boolean) {
    const write = pending.then(async () => {
      if (!name || name.length > 500 || typeof included !== 'boolean')
        throw Error('Invalid filter preference')
      const next = await exclusions(key)
      if (included) next.add(name)
      else next.delete(name)
      await orca.storage.set(key, [...next].sort())
      if (key === toolKey) excluded = next
      else if (key === 'excluded-projects') hiddenProjects = next
      else enabledServers = next
      reconcileFocus()
      return { saved: true }
    })
    pending = write.then(
      () => {},
      () => {},
    )
    return write
  }
  async function saved(): Promise<Saved> {
    const value = await orca.storage.get(key)
    if (value == null) return { trail: { links: [], pins: [], visits: [] }, records: [] }
    const data = value as Saved
    if (
      ![data.trail?.pins, data.trail?.links, data.trail?.visits, data.records].every(Array.isArray)
    )
      throw new Error('Unreadable trail storage')
    return data
  }
  function find(id: string, includeHidden = false) {
    const session = sessions.get(id) ?? history.get(id)
    if (!session || (!includeHidden && !visible(session)))
      throw new Error('Session unavailable. Refresh Trails.')
    return session
  }
  async function discoverOnce() {
    const result = await load(orca)
    // Publish a new map atomically with respect to edits and preference writes.
    const commit = pending.then(async () => {
      const { records, trail } = await saved()
      excluded = await exclusions()
      hiddenProjects = await exclusions('excluded-projects')
      // A slow remote request may have started before a paired server was disabled.
      const savedServers = result.environments?.length
        ? await exclusions('paired-environments').catch(() => {
            result.warnings.push('Could not verify paired server preferences. Remote selection paused.')
            return new Set<string>()
          })
        : new Set<string>()
      enabledServers = new Set(result.environments?.filter(e => savedServers.has(e.id)).map(e => e.id))
      await names.load()
      const liveIds = new Set(result.sessions.flatMap((s) => [s.id, s.mergedId]))
      const older = records.filter(
        (s) => s.id.startsWith('["local",') && !liveIds.has(s.id) && visible(s),
      )
      if (older.length) {
        try {
          const { workspaces } = await orca.host.call('workspace.list')
          const restored = await restoreArchive(
            older.map((s) => s.id),
            workspaces,
            [...excluded],
            [...hiddenProjects],
          )
          result.sessions.push(...restored)
        } catch {
          result.warnings.push(
            'Some saved sessions could not be verified in the archive. Repeat the history search to resume them.',
          )
        }
      }
      const merged = identities(result.sessions, records)
      sessions = merged.sessions
      aliases = merged.aliases
      let resolved = trail
      try {
        resolved = resolveTrail(trail, aliases)
      } catch (e) {
        if (!(e instanceof IdentityConflict)) throw e
        // Preserve both saved endpoints until the user can detach the conflicting edge.
        aliases.clear()
        for (const record of records) if (!sessions.has(record.id)) sessions.set(record.id, record)
        result.warnings.push(
          'Some sessions are shown separately. Resolve conflicting links, notes or tags to merge them.',
        )
      }
      reconcileFocus()
      await names.reconcile()
      cache = { at: now(), warnings: result.warnings, trail: resolved, environments: result.environments }
      return cache
    })
    pending = commit.then(
      () => {},
      () => {},
    )
    return commit
  }
  function fresh() {
    return (inFlight ??= discoverOnce()
      .catch((e) => {
        cache = undefined
        publishFocus()
        throw e
      })
      .finally(() => {
        inFlight = undefined
      }))
  }
  // A mounted tab can outlive Orca's idle worker. Rehydrate before resolving
  // IDs from that tab, without retrying the action itself.
  async function ensureLoaded(id?: string) {
    if (!cache) await fresh()
    if (id?.startsWith('["local",') && !sessions.has(id) && !history.has(id)) {
      const { workspaces } = await orca.host.call('workspace.list')
      const [hit] = await restoreArchive([id], workspaces, [...excluded], [...hiddenProjects])
      if (!hit) throw Error('This session could not be verified. Repeat the history search.')
      history.set(id, hit)
    }
  }
  orca.panels.handle('trails.archive', async ({ query, project, semantic, cursor }) => {
    await ensureLoaded()
    const page = await searchArchive(
      orca,
      query,
      project,
      [...excluded],
      [...hiddenProjects],
      semantic,
      cursor,
    )
    const matches = new Map<string, Session>()
    for (const hit of page.sessions) {
      const id = aliases.get(hit.id) ?? hit.id
      const known = sessions.get(id)
      const { searchSnippet, ...row } = hit
      const selected = known && !known.archived ? known : row
      if (!visible(selected) || !visible(row) || (project && selected.project !== project)) continue
      if (!known || known.archived) {
        history.delete(id)
        history.set(id, row)
        if (known?.archived) sessions.set(id, row)
      }
      matches.set(id, { ...names.display(selected), ...(searchSnippet ? { searchSnippet } : {}) })
    }
    while (history.size > 500) history.delete(history.keys().next().value!)
    return { ...page, sessions: [...matches.values()] }
  })
  orca.panels.handle('trails.responses', async ({ id, before }) => {
    await ensureLoaded(id)
    return responses(find(id), before)
  })
  orca.panels.handle('trails.response', async ({ id, itemId }) => {
    await ensureLoaded(id)
    return response(find(id), itemId)
  })
  orca.panels.handle('trails.conversation', async ({ id }) => {
    await ensureLoaded()
    return readConversation(find(id))
  })
  orca.panels.handle('trails.list', async (input) => {
    if (!input?.preferCache || !cache) await fresh()
    // Keep non-AI features and the repair field available if the setting is corrupt.
    const server = await currentModel().catch(() => null)
    await pending
    const current = cache ?? (await fresh())
    const all = [...sessions.values()].filter(serverVisible)
    for (const id of [
      ...Object.keys(current.trail.marks ?? {}),
      ...current.trail.pins,
      ...current.trail.visits.map((v) => v.id),
      ...current.trail.links.flatMap((l) => [l.child, l.parent]),
    ]) {
      const hit = history.get(id)
      if (hit && !sessions.has(id)) {
        sessions.set(id, hit)
        all.push(hit)
      }
    }
    const tools = [...new Set([...excluded, ...all.map(provider)])].sort()
    return {
      ...(current.environments ? {
        environments: current.environments.map(e => ({ ...e, enabled: enabledServers.has(e.id) })),
      } : {}),
      activeId: active?.id ?? null,
      modelUrl: server?.url ?? '',
      modelName: server?.modelName ?? '',
      hasKey: !!server?.hasKey,
      warnings: observationIssue ? [...current.warnings, observationIssue] : current.warnings,
      ...(input?.preferCache && now() - current.at >= cacheLifetimeMs ? { revalidate: true } : {}),
      tools,
      hiddenTools: [...excluded],
      projects: [...new Set([...hiddenProjects, ...all.map((s) => s.project)])].sort(),
      hiddenProjects: [...hiddenProjects],
      naming: names.status(),
      sessions: all.filter(visible).map(names.display),
      trail: visibleTrail(current.trail),
    }
  })
  function apply(change: Change, created?: { parent: Session; child: Session }) {
    const write = pending.then(async () => {
      const { action, id, parent = '' } = change
      if (created) {
        if (!sessions.has(parent)) sessions.set(parent, created.parent)
        if (!sessions.has(id)) sessions.set(id, created.child)
      }
      find(id)
      if (
        action === 'link' ||
        action === 'merge' ||
        action === 'dismiss' ||
        (action === 'unlink' && parent)
      )
        find(parent)
      const full = resolveTrail((await saved()).trail, aliases)
      const displayed = withForks(full, [...sessions.values()])
      if (action === 'link' || action === 'merge' || action === 'unlink') {
        const hidden = displayed.links.some((l) => l.child === id && !visible(find(l.parent, true)))
        if (hidden && (action === 'link' || !parent))
          throw Error(
            'This session has a hidden parent. Show its tool and project before changing the link.',
          )
        if (action !== 'unlink' && createsCycle(displayed.links, parent, id))
          throw Error('This link would create a cycle.')
      }
      // A native fork is provider evidence. Removing it hides the edge locally.
      const fork = displayed.links.find(
        (l) => l.child === id && l.fork && (!parent || l.parent === parent),
      )
      const trail = ['star', 'resume', 'annotate', 'bookmark', 'forget'].includes(action)
        ? markSession(full, change, (key) => find(key, true), visible)
        : action === 'unlink' && fork
          ? edit(full, 'dismiss', id, fork.parent, now())
          : edit(full, action, id, parent, now())
      if (history.has(id) && !sessions.has(id)) sessions.set(id, history.get(id)!)
      const keep = new Set([
        ...Object.keys(trail.marks ?? {}),
        ...trail.pins,
        ...trail.visits.map((v) => v.id),
        ...trail.links.flatMap((l) => [l.parent, l.child]),
      ])
      // Keep labels for linked sessions that age out of Orca's history window.
      // Never retain last replies or replay stale terminal handles.
      const records = [...keep].map((k) => {
        const { terminalId, last, state, running, searchSnippet, paneKey, canRename, orcaTabTitle, ...s } =
          find(k, true)
        return { ...s, archived: true, last: '', state: 'history' as const }
      })
      await orca.storage.set(key, { trail, records })
      if (cache) cache.trail = trail
      return visibleTrail(trail)
    })
    pending = write.then(
      () => {},
      () => {},
    )
    return write
  }
  orca.panels.handle('trails.edit', async (change) => {
    await ensureLoaded(change.id)
    return apply(change)
  })
  let launching = false
  orca.panels.handle('trails.related', async ({ id }) => {
    await ensureLoaded()
    if (launching) throw Error('A chat is already opening.')
    const parent = find(id)
    launching = true
    try {
      const child = await launch(orca, parent)
      if (cache) cache.at = -Infinity
      try {
        const trail = await apply({ action: 'link', parent: id, id: child.id }, { parent, child })
        return { child, trail }
      } catch {
        throw Error('Chat opened but saving its link failed. Refresh and link it manually.')
      }
    } finally {
      launching = false
    }
  })
  async function brief(id: string) {
    const s = find(id)
    if (!s.nativeId || !s.workspaceId) return { insights: [] }
    const { workspaces } = await orca.host.call('workspace.list')
    const ws = workspaces.find((w) => w.id === s.workspaceId)
    if (!ws || (ws.hostId && ws.hostId !== 'local'))
      throw new Error('Insights require a local workspace.')
    return { insights: (await lookupInsights(ws.path, s.nativeId)).slice(0, 8) }
  }
  orca.panels.handle('trails.brief', async ({ id }) => {
    await ensureLoaded(id)
    return brief(id)
  })
  // Keep at most one paused summary per panel. A cursor is single-use and
  // bound to its panel and session, and expiry closes the transcript stream.
  type Review = {
    id: string
    cursor: string
    job: AsyncGenerator<string, string>
    timer: ReturnType<typeof setTimeout>
    warning: string
  }
  const reviews = new Map<string, Review>()
  const owners = new Map<string, symbol>()
  function closeReview(panel: string) {
    const old = reviews.get(panel)
    if (!old) return
    clearTimeout(old.timer)
    reviews.delete(panel)
    void old.job.return('').catch(() => orca.log('Could not close the transcript stream.'))
  }
  orca.panels.handle('trails.summary', async ({ id, cursor }, { panel, signal }) => {
    await ensureLoaded()
    const session = find(id)
    const prior = reviews.get(panel.id)
    if (cursor && (prior?.id !== id || prior.cursor !== cursor))
      throw Error('Review expired. Start the summary again.')
    const owner = Symbol()
    owners.set(panel.id, owner)
    if (prior && cursor) {
      clearTimeout(prior.timer)
      reviews.delete(panel.id)
    } else closeReview(panel.id)
    const source = cursor ? null : await brief(id).catch(() => null)
    const warning = prior && cursor ? prior.warning : source ? '' : 'Insights unavailable. '
    const job = prior && cursor ? prior.job : summarizeSession(session, source?.insights ?? [], configuredModel())
    if (owners.get(panel.id) !== owner) throw Error('Review superseded.')
    let part
    try {
      part = await job.next()
    } catch (e) {
      if (owners.get(panel.id) === owner) owners.delete(panel.id)
      throw e
    }
    if (signal.aborted || owners.get(panel.id) !== owner) {
      if (owners.get(panel.id) === owner) owners.delete(panel.id)
      await job.return('')
      throw Error('Review closed.')
    }
    owners.delete(panel.id)
    if (part.done) return { text: warning + part.value }
    const next = randomUUID()
    closeReview(panel.id)
    const timer = setTimeout(() => closeReview(panel.id), 30000)
    timer.unref()
    reviews.set(panel.id, { id, cursor: next, job, timer, warning })
    return { text: part.value, cursor: next }
  })
  orca.panels.handle('trails.daily', async () => {
    await ensureLoaded()
    return dailyReview(
      [...sessions.values()].filter(visible).map(names.display),
      visibleTrail(cache!.trail),
      configuredModel(),
    )
  })
  orca.panels.handle('trails.git', async ({ id }) => {
    await ensureLoaded()
    return { text: await gitSummary(orca, find(id)) }
  })
  orca.panels.handle('trails.semantic', async ({ query, project }) => {
    await ensureLoaded()
    const rows = [...sessions.values()].filter(
      (s) => visible(s) && (!project || s.project === project),
    )
    return { ids: await semantic(query, rows.map(names.display), configuredModel()) }
  })
  let switching: AbortController | undefined
  orca.panels.handle('trails.open', async ({ id, resume }, { signal }) => {
    switching?.abort()
    const controller = new AbortController()
    switching = controller
    const request = AbortSignal.any([signal, controller.signal])

    await ensureLoaded(id)
    const s = find(id)
    if (!s.workspaceId) throw new Error('Workspace unavailable')
    if (resume) {
      if (!canResume(s)) throw new Error('Cannot resume this session')
      if (cache) cache.at = -Infinity
      const result = await orca.host.call('agent.resume', {
        workspaceId: s.workspaceId,
        sessionId: s.nativeId,
        agent: s.agent,
      })
      return {
        opened: (await orca.host.call('terminal.focus', { terminalId: result.terminalId })).focused,
      }
    }
    request.throwIfAborted()
    const result = await focusSession(orca, s)
    if (result.opened && !s.archived && s.state !== 'history' &&
        s.paneKey?.startsWith('structured-agent-session-')) {
      try {
        const selection = await focusChat(s, request)
        if (request.aborted || !visible(s)) return { opened: false, exact: false }
        if (selection.exact) publishFocus(s)
        else if (active?.id === id) publishFocus()
        return selection
      } catch {
        orca.log('Chat tab position unavailable. Refresh Trails to update open sessions.')
      }
    }
    return result
  })
  // Focus is transient. The initial pane and losing focus aren't visits.
  let active: Pick<Session, 'id' | 'paneKey'> | null = null
  function publishFocus(row?: Session) {
    const next = row?.paneKey && !row.archived && row.state !== 'history'
      ? { id: row.id, paneKey: row.paneKey }
      : null
    if (next?.id !== active?.id) orca.panels.post('trails.focus', { id: next?.id ?? null })
    active = next
  }
  function reconcileFocus() {
    if (!active) return
    const row = sessions.get(active.id)
    if (!row || !visible(row) || row.paneKey !== active.paneKey || row.archived || row.state === 'history')
      publishFocus()
  }
  let previous: string | null | undefined
  let observing = false
  let observationIssue = ''
  return async function observe(readFocus: typeof observedFocus = observedFocus) {
    if (!cache || observing) return
    observing = true
    try {
      const rows = [...sessions.values()].filter(visible)
      const id = await readFocus(rows)
      if (!cache) return
      // A refresh or exclusion may have invalidated the match during the read.
      const match = id ? sessions.get(id) : undefined
      if (id && (!match || !rows.includes(match) || !visible(match))) return
      publishFocus(match)
      observationIssue = ''
      if (previous !== undefined && id && id !== previous && cache.trail.visits[0]?.id !== id) {
        const trail = await apply({ action: 'visit', id })
        if (trail.visits[0]?.id === id) orca.panels.post('trails.observed', trail.visits[0])
      }
      previous = id
    } catch {
      publishFocus()
      observationIssue =
        'Automatic session visits unavailable. Trails will still record sessions opened here.'
    } finally {
      observing = false
    }
  }
}
let timer: ReturnType<typeof setInterval> | undefined
export default function activate(orca: OrcaWorkerApi) {
  const observe = register(orca, discover)
  if (process.env.ORCA_USER_DATA_PATH) timer = setInterval(() => void observe(), 2500)
}
export function deactivate() {
  if (timer) clearInterval(timer)
}
