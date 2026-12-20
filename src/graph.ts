import { marker, markText } from './marks'
import { titlePump } from './backfill'
import { graphRuns } from './groups'
import { layout, nodeHeight } from './layout'
import { stamp, refLabel } from './context'
import { header, toolsLabel } from './header'
import { css } from './graph-style'
import { fit, zoomAt, type Camera } from './camera'
import type { Snapshot, Destination, Change } from './protocol'

const style = document.createElement('style')
style.textContent = css
document.head.append(style)
// All workspace and chat data is inserted through textContent.
document.body.innerHTML = `
<header>
<div id="bar"><h1>${header.title}</h1><button id="tools-link" class="ghost">${toolsLabel(null)}</button>
<button class="ghost" id="reload" aria-label="Refresh" title="Refresh"><svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15-6.7L21 8m0-5v5h-5M21 12a9 9 0 0 1-15 6.7L3 16m0 5v-5h5"/></svg></button></div>
<nav>${header.tabs.map(({ label, target, width }) => `<button style="width:${width}px" data-tab="${target}" ${target === 'graph' ? 'aria-current="page"' : ''}>${label}</button>`).join('')}</nav>
<div class="row"><input id="search" type="search" aria-label="Locate session" placeholder="Locate a session…" /><button id="next">Go</button><label><input type="checkbox" style="width:auto" checked id="suggestions"> Suggested</label></div>
<div class="row"><select id="project" aria-label="Project"><option value="">All projects</option></select><label><input type="checkbox" id="linked"> Linked only</label></div>
<div id="legend"><span>Linked</span><span>Suggested</span><span>Native fork</span><small id="count"></small></div>
</header>
<div id="error" role="alert"></div>
<main id="view" tabindex="0" aria-label="Session graph. Drag to pan. Use the wheel or plus and minus keys to zoom.">
<div id="world"></div>
<div id="tools"><button aria-label="Zoom out" id="out">−</button><button id="zoom" title="Reset to 100%"></button><button aria-label="Zoom in" id="in">+</button><button id="fit">Fit</button><button id="home">Center</button></div>
</main>
<footer id="info"></footer>`
const el = (id: string) => document.getElementById(id)!
const view = el('view'),
  world = el('world'),
  info = el('info'),
  error = el('error')
const input = el('search') as HTMLInputElement
const project = el('project') as HTMLSelectElement
const linked = el('linked') as HTMLInputElement
function scope() {
  const sessions = data.sessions.filter((s) => !project.value || s.project === project.value)
  return { ...data, sessions }
}
const guesses = el('suggestions') as HTMLInputElement
let data: Snapshot = { sessions: [], warnings: [], trail: { links: [], visits: [], pins: [] } }
let chart = layout(data, true)
let selected = ''
const expanded = new Set<string>()
let runs = graphRuns([], [], expanded)
let camera: Camera = { x: 0, y: 0, k: 1 }
const reloadButton = el('reload') as HTMLButtonElement
function report(e: unknown) {
  error.textContent = e instanceof Error ? e.message : String(e)
}
function paint() {
  const { x, y, k } = camera
  world.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + k + ')'
  view.style.backgroundPosition = x + 'px ' + y + 'px'
  el('zoom').textContent = (k * 100).toFixed(k < 0.1 ? 1 : 0) + '%'
}
function zoom(factor: number, x = view.clientWidth / 2, y = view.clientHeight / 2) {
  camera = zoomAt(camera, factor, x, y)
  paint()
}
function center() {
  const node = chart.nodes.find((n) => n.session.id === selected)
  if (!node) return
  const k = Math.max(0.85, Math.min(camera.k, 1.4, view.clientWidth / 218))
  camera = {
    k,
    x: view.clientWidth / 2 - (node.x + 98) * k,
    y: (view.clientHeight - 48) / 2 - (node.y + nodeHeight / 2) * k,
  }
  paint()
}
function fitAll() {
  camera = fit(view.clientWidth, view.clientHeight - 48, chart.width, chart.height)
  paint()
}
function text(tag: string, value: string, container: HTMLElement = info) {
  const element = document.createElement(tag)
  element.textContent = value
  container.append(element)
  return element
}
function button(name: string, action: () => unknown, row: HTMLElement, primary = false) {
  const b = text('button', name, row)
  if (primary) b.className = 'primary'
  b.onclick = async () => {
    error.textContent = ''
    b.setAttribute('disabled', '')
    try {
      await action()
    } catch (e) {
      report(e)
    } finally {
      b.removeAttribute('disabled')
    }
  }
}
function navigate(target: Destination['target'], id = '') {
  return orca.plugin.request('trails.navigate', { target, id })
}
async function edit(change: Change) {
  data.trail = await orca.plugin.request('trails.edit', change)
  draw()
  center()
}
function select(id: string, recenter = false) {
  selected = id
  for (const b of Array.from(world.querySelectorAll<HTMLButtonElement>('button.node')))
    b.setAttribute('aria-pressed', String(b.dataset.id === id))
  const s = data.sessions.find((s) => s.id === id)
  info.replaceChildren()
  if (!s) {
    text(
      'small',
      linked.checked
        ? 'No connections in this view. Clear Linked only to browse sessions.'
        : 'No sessions in this view.',
    )
    return
  }

  const location = text('div', '')
  location.className = 'row'
  text('span', s.project, location).className = 'project'
  text('span', refLabel(s), location).className = 'ref'
  text('small', [s.agent, s.archived ? 'Saved' : s.state, stamp(s.updatedAt)].join(' · '))
  const mark = data.trail.marks?.[id]
  text('strong', marker(mark) + s.title)
  if (mark?.tags?.length) text('small', mark.tags.map((t) => '#' + t).join('  '))
  if (mark?.note) text('div', mark.note.slice(0, 220) + (mark.note.length > 220 ? '…' : ''))
  for (const saved of mark?.bookmarks ?? []) {
    button(
      '◆ ' + saved.name,
      () => orca.plugin.request('trails.navigate', { target: 'details', id, itemId: saved.itemId }),
      info,
    )
  }
  const group = runs.groups.get(id)
  if (group) {
    const controls = text('div', '')
    controls.className = 'row'
    const isOpen = expanded.has(group.key)
    button(
      (isOpen ? 'Collapse ' : 'Expand ') + group.sessions.length + ' runs',
      () => {
        if (isOpen) expanded.delete(group.key)
        else expanded.add(group.key)
        draw()
        center()
      },
      controls,
    )
    const picker = document.createElement('select')
    picker.setAttribute('aria-label', 'Choose another run')
    picker.className = 'runs'
    for (const [index, run] of group.sessions.entries()) {
      const option = document.createElement('option')
      option.value = run.id
      option.textContent = index + 1 + ' · ' + stamp(run.updatedAt) + ' · ' + run.title
      option.selected = run.id === id
      picker.append(option)
    }
    picker.onchange = () => reveal(picker.value)
    controls.append(picker)
  }
  const row = text('div', '')
  row.className = 'row'
  if (s.workspaceId)
    button(
      'Open workspace',
      async () => {
        const result = await orca.plugin.request('trails.open', { id })
        if (!result.opened) throw Error('Workspace could not be opened.')
        if (result.message) {
          report(result.message)
          return
        }
        if (result.exact === false && s.paneKey) return
        data.trail = await orca.plugin.request('trails.edit', { action: 'visit', id })
      },
      row,
      true,
    )
  button('Details', () => navigate('details', id), row)
  button(mark?.star ? '★ Unstar' : '☆ Star', () => edit({ id, action: 'star' }), row)
  if (s.project !== 'No project' || mark?.resume)
    button(
      mark?.resume ? 'Clear return point' : 'Resume here',
      () => edit({ id, action: 'resume' }),
      row,
    )
  button('Link continuation', () => navigate('link', id), row)
  const parents = chart.edges.filter((e) => e.child === id)
  for (const [index, edge] of parents.entries()) {
    const parent = edge.parent
    const controls = text('div', '')
    controls.className = 'row'
    button(
      edge.fork ? '↑ Native fork' : parents.length === 1 ? '↑ Parent' : '↑ Parent ' + (index + 1),
      () => select(parent, true),
      controls,
    )
    if (edge.fork && s.forkItemId) {
      const point = s.forkItemId
      button(
        'Read fork point',
        () =>
          orca.plugin.request('trails.navigate', { target: 'details', id: parent, itemId: point }),
        controls,
      )
    }
    if (edge.reason) {
      button('Accept', () => edit({ action: 'merge', id, parent }), controls)
      button('Dismiss', () => edit({ action: 'dismiss', id, parent }), controls)
      text('div', edge.reason).className = 'hint'
    } else
      button(
        edge.fork ? 'Hide fork' : 'Detach',
        () => edit({ action: 'unlink', id, parent }),
        controls,
      )
    if (parents.length > 1)
      text('small', data.sessions.find((s) => s.id === parent)?.title ?? parent, controls)
  }
  text('small', 'Drag to pan · Scroll to zoom · Double-click a node to center')
  if (recenter) center()
}
function draw() {
  // Infer on all sessions first, so expanding a group never changes the proposed edges.
  const scoped = scope()
  const complete = layout(scoped, guesses.checked)
  const connected = new Set(complete.edges.flatMap((e) => [e.parent, e.child]))
  const candidates = scoped.sessions.filter((s) => !linked.checked || connected.has(s.id))
  runs = graphRuns(
    candidates,
    [
      selected,
      ...Object.keys(data.trail.marks ?? {}),
      ...data.trail.pins,
      ...complete.edges.flatMap((e) => [e.parent, e.child]),
    ],
    expanded,
  )
  chart =
    runs.visible.length === scoped.sessions.length
      ? complete
      : layout(
          { ...data, sessions: runs.visible, trail: { ...data.trail, links: complete.edges } },
          false,
        )
  const { nodes, edges } = chart
  const positions = new Map(nodes.map((n) => [n.session.id, n]))
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('width', String(chart.width))
  svg.setAttribute('height', String(chart.height))
  world.replaceChildren()
  for (const region of chart.regions) {
    const band = text('div', region.label, world)
    band.className = 'region'
    Object.assign(band.style, {
      top: region.y + 'px',
      width: region.width + 'px',
      height: region.height + 'px',
    })
  }
  world.append(svg)
  for (const edge of edges) {
    const a = positions.get(edge.parent)!,
      b = positions.get(edge.child)!
    const x = a.x + 98,
      y = a.y + nodeHeight,
      u = b.x + 98,
      v = b.y
    const path = document.createElementNS(svg.namespaceURI, 'path')
    path.setAttribute(
      'd',
      `M${x},${y} C${x},${y + 33} ${u},${v - 33} ${u},${v - 3} M${u - 4},${v - 9} l4,6 4,-6`,
    )
    if (edge.reason) path.setAttribute('class', 'guess')
    if (edge.fork) {
      path.setAttribute('class', 'fork')
      const point = b.session.forkItemId
      if (point) {
        const mark = data.trail.marks?.[edge.parent]?.bookmarks?.find((x) => x.itemId === point)
        const label = text('button', mark?.name ?? 'Fork point', world)
        label.className = 'fork-point'
        label.title = mark?.name ?? 'Read the exact response where this chat forked'
        label.style.left = (x + 3 * u) / 4 + 'px'
        label.style.top = v - 24 + 'px'
        label.onclick = (e) => {
          if (!moved || !e.detail)
            void orca.plugin
              .request('trails.navigate', { target: 'details', id: edge.parent, itemId: point })
              .catch(report)
        }
      }
    }
    svg.append(path)
  }
  for (const { session: s, x, y } of nodes) {
    const b = document.createElement('button')
    b.className = 'node'
    b.dataset.id = s.id
    b.style.left = x + 'px'
    b.style.top = y + 'px'
    const hue = Array.from(s.project).reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)
    b.style.setProperty(
      '--color',
      'hsl(' +
        hue +
        ' 68% ' +
        (document.documentElement.classList.contains('light') ? '33%' : '73%') +
        ')',
    )
    const group = runs.groups.get(s.id)
    b.title =
      s.originalTitle && s.originalTitle !== s.title ? s.title + ' · ' + s.originalTitle : s.title
    b.title = s.project + ' · ' + refLabel(s) + '\n' + b.title
    text('span', marker(data.trail.marks?.[s.id]) + s.project, b)
    text('span', refLabel(s), b).className = 'ref'
    text('strong', s.title, b)
    text(
      'small',
      (group ? group.sessions.length + ' runs · ' : '') + s.agent + ' · ' + stamp(s.updatedAt),
      b,
    )
    b.onclick = (e) => {
      if (!moved || !e.detail) select(s.id, !e.detail)
    }
    b.ondblclick = () => select(s.id, true)
    b.onfocus = () => {
      if (b.matches(':focus-visible')) select(s.id, true)
    }
    world.append(b)
  }
  el('count').textContent =
    nodes.length + ' of ' + data.sessions.length + ' sessions · ' + edges.length + ' edges'
  select(positions.has(selected) ? selected : (nodes[0]?.session.id ?? ''))
}
const pump = titlePump(
  orca.plugin,
  () => data,
  (next) => {
    data = next
    if (!next.naming?.remaining || next.naming.remaining % 10 === 0) draw()
    if (next.naming?.issue) report(next.naming.issue)
  },
  report,
)
let queuedNavigation = false
async function reload(preferCache = false) {
  if (reloadButton.disabled) {
    queuedNavigation ||= preferCache
    return
  }
  reloadButton.disabled = true
  reloadButton.setAttribute('aria-busy', 'true')
  error.textContent = ''
  try {
    do {
      queuedNavigation = false
      const cached = preferCache
      preferCache = true
      const initial = !selected
      data = await orca.plugin.request('trails.list', { preferCache: cached })
      const previous = project.value
      project.replaceChildren(
        new Option('All projects', ''),
        ...[...new Set(data.sessions.map((s) => s.project))]
          .sort()
          .map((name) => new Option(name, name)),
      )
      if (data.destination?.id) {
        selected = data.destination.id
        linked.checked = false
      } else if ([...data.sessions].some((s) => s.project === previous)) project.value = previous
      if (data.revalidate) preferCache = false
      else void pump()
      el('tools-link').textContent = toolsLabel(data)
      draw()
      if (data.destination?.id) center()
      else if (initial) {
        const k = Math.max(0.1, Math.min(1.15, view.clientWidth / 440))
        const first = chart.nodes[0]
        camera = {
          x:
            first && first.x + 196 > 440
              ? view.clientWidth / 2 - (first.x + 98) * k
              : (view.clientWidth - Math.min(440, chart.width) * k) / 2,
          y: 8,
          k,
        }
        paint()
      }
      error.textContent = data.warnings.filter((w) => !w.startsWith('Showing the latest')).join(' ')
    } while (!preferCache || queuedNavigation)
  } catch (e) {
    report(e)
    if (!data.sessions.length) info.textContent = 'Unable to refresh the graph.'
  } finally {
    reloadButton.disabled = false
    reloadButton.removeAttribute('aria-busy')
  }
}
let drag: { x: number; y: number; cam: Camera; id: number } | undefined
let moved = false
view.onpointerdown = (e) => {
  if (e.button !== 0 || (e.target as Element).closest('#tools')) return
  moved = false
  drag = { x: e.clientX, y: e.clientY, cam: camera, id: e.pointerId }
}
view.onpointermove = (e) => {
  if (!drag || e.pointerId !== drag.id) return
  const dx = e.clientX - drag.x,
    dy = e.clientY - drag.y
  if (!moved && Math.hypot(dx, dy) < 4) return
  moved = true
  view.setPointerCapture(e.pointerId)
  view.classList.add('drag')
  camera = { x: drag.cam.x + dx, y: drag.cam.y + dy, k: drag.cam.k }
  paint()
}
window.onpointerup = window.onpointercancel = () => {
  drag = undefined
  view.classList.remove('drag')
}
view.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    const rect = view.getBoundingClientRect()
    zoom(
      Math.exp(-Math.max(-400, Math.min(400, e.deltaY * (e.deltaMode ? 16 : 1))) * 0.002),
      e.clientX - rect.left,
      e.clientY - rect.top,
    )
  },
  { passive: false },
)
view.onkeydown = (e) => {
  const pan: Record<string, [number, number]> = {
    ArrowUp: [0, 50],
    ArrowDown: [0, -50],
    ArrowLeft: [50, 0],
    ArrowRight: [-50, 0],
  }
  if (pan[e.key]) {
    camera.x += pan[e.key][0]
    camera.y += pan[e.key][1]
    paint()
  } else if (e.key === '+' || e.key === '=') zoom(1.25)
  else if (e.key === '-') zoom(0.8)
  else if (e.key === 'Home') center()
  else return
  e.preventDefault()
}
function reveal(id: string) {
  if (!chart.nodes.some((n) => n.session.id === id)) {
    selected = id
    draw()
  }
  select(id, true)
}
function locate() {
  const q = input.value.trim().toLowerCase()
  const hits = scope()
    .sessions.filter((s) => !linked.checked || chart.nodes.some((n) => n.session.id === s.id))
    .filter((s) =>
      [
        s.title,
        s.originalTitle ?? '',
        s.project,
        s.workspace,
        s.branch ?? '',
        s.agent,
        markText(data.trail.marks?.[s.id]),
      ].some((v) => v.toLowerCase().includes(q)),
    )
  if (!hits.length) {
    report('No matching sessions.')
    return
  }
  error.textContent = ''
  reveal(hits[(hits.findIndex((s) => s.id === selected) + 1) % hits.length].id)
}
input.onkeydown = (e) => {
  if (e.key === 'Enter') locate()
}
el('next').onclick = locate
project.onchange = linked.onchange = () => {
  selected = ''
  draw()
  const k = Math.max(0.1, Math.min(1.15, view.clientWidth / 440))
  camera = { x: (view.clientWidth - Math.min(440, chart.width) * k) / 2, y: 8, k }
  paint()
}
guesses.onchange = () => {
  draw()
  center()
}
el('in').onclick = () => zoom(1.25)
el('out').onclick = () => zoom(0.8)
el('zoom').onclick = () => zoom(1 / camera.k)
el('fit').onclick = fitAll
el('home').onclick = center
el('tools-link').onclick = () => navigate('tools').catch(report)
el('reload').onclick = () => reload()
document.querySelectorAll<HTMLButtonElement>('nav button:not([aria-current])').forEach((b) => {
  b.onclick = () => navigate(b.dataset.tab as Destination['target']).catch(report)
})
orca.on('theme', draw)
orca.plugin.on('trails.destination', ({ panel }) => {
  if (panel === 'graph') void reload(true)
})
void reload(true)
