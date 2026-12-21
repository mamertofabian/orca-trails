import { canResume } from './resume'
import { marker, markText } from './marks'
import { graphRuns } from './groups'
import { layout, nodeHeight } from './layout'
import { stamp, refLabel, sessionLabel } from './context'
import { css } from './graph-style'
import { fit, zoomAt, type Camera } from './camera'
import type { Snapshot, Destination, Change } from './protocol'

// Keep this instance mounted as tabs change so the filters, zoom and pan survive.
export function createGraph(
  root: HTMLElement,
  navigate: (destination: Destination) => unknown,
  edit: (change: Change) => Promise<boolean>,
  report: (err: unknown) => void,
  resume: (id: string) => Promise<void>,
  renderAnnotations: (root: HTMLElement, id: string, data: Snapshot) => void,
) {
  root.classList.add('trails-graph')
  // Only static controls are HTML. Workspace and chat data use textContent.
  root.innerHTML = `
<div class="graph-filters">
<div class="row"><input id="search" type="search" aria-label="Locate session" placeholder="Locate a session…" /><button id="next">Go</button><label><input type="checkbox" style="width:auto" checked id="suggestions"> Suggested</label></div>
<div class="row"><select id="project" aria-label="Project"><option value="">All projects</option></select><label><input type="checkbox" id="linked"> Linked only</label></div>
<div id="legend"><span>Linked</span><span>Suggested</span><span>Native fork</span><small id="count"></small></div>
</div>
<div id="map-message" role="status"></div>
<main id="view" tabindex="0" aria-label="Session graph. Drag to pan. Use the wheel or plus and minus keys to zoom.">
<div id="world"></div>
<div id="tools"><button aria-label="Zoom out" id="out">−</button><button id="zoom" title="Reset to 100%"></button><button aria-label="Zoom in" id="in">+</button><button id="fit">Fit</button><button id="home">Center</button></div>
</main>
<footer><div id="summary"></div><div id="annotations"></div><div id="info"></div></footer>`
  const style = document.createElement('style')
  style.textContent = css
  root.prepend(style)
  const el = (id: string) => root.querySelector<HTMLElement>('#' + id)!
  const view = el('view'),
    world = el('world'),
    info = el('info'),
    summary = el('summary'),
    annotations = el('annotations'),
    message = el('map-message')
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
      message.textContent = ''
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
  function select(id: string, recenter = false) {
    selected = id
    for (const b of Array.from(world.querySelectorAll<HTMLButtonElement>('button.node')))
      b.setAttribute('aria-pressed', String(b.dataset.id === id))
    const s = data.sessions.find((s) => s.id === id)
    info.replaceChildren()
    summary.replaceChildren()
    annotations.hidden = !s
    renderAnnotations(annotations, id, data)
    if (!s) {
      text(
        'small',
        linked.checked
          ? 'No connections in this view. Clear Linked only to browse sessions.'
          : 'No sessions in this view.',
      )
      return
    }

    const location = text('div', '', summary)
    location.className = 'row'
    text('span', s.project, location).className = 'project'
    text('span', refLabel(s), location).className = 'ref'
    text('small', [s.agent, s.archived ? 'Saved' : s.state, stamp(s.updatedAt)].join(' · '), summary)
    const mark = data.trail.marks?.[id]
    text('strong', marker(mark) + sessionLabel(s), summary)
    for (const saved of mark?.bookmarks ?? []) {
      button(
        '◆ ' + saved.name,
        () => navigate({ target: 'details', id, itemId: saved.itemId }),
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
        option.textContent = index + 1 + ' · ' + stamp(run.updatedAt) + ' · ' + sessionLabel(run)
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
          await edit({ action: 'visit', id })
        },
        row,
        true,
      )
    if (canResume(s)) button('Resume in terminal', () => resume(id), row)
    button('Details', () => navigate({ target: 'details', id }), row)
    button(mark?.star ? '★ Unstar' : '☆ Star', () => edit({ id, action: 'star' }), row)
    button(data.trail.pins.includes(id) ? 'Unpin' : 'Pin', () => edit({ id, action: 'pin' }), row)
    if (s.project !== 'No project' || mark?.resume)
      button(
        mark?.resume ? 'Clear return point' : 'Resume here',
        () => edit({ id, action: 'resume' }),
        row,
      )
    button('Link continuation', () => navigate({ target: 'link', id }), row)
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
          () => navigate({ target: 'details', id: parent, itemId: point }),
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
        text('small', sessionLabel(data.sessions.find((s) => s.id === parent)) || parent, controls)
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
          label.onclick = async (e) => {
            if (moved && e.detail) return
            try {
              await navigate({ target: 'details', id: edge.parent, itemId: point })
            } catch (e) {
              report(e)
            }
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
      b.style.setProperty('--hue', String(hue))
      const group = runs.groups.get(s.id)
      b.title = [...new Set([s.orcaTabTitle, s.title, s.originalTitle].filter(Boolean))].join(' · ')
      b.title = s.project + ' · ' + refLabel(s) + '\n' + b.title
      text('span', marker(data.trail.marks?.[s.id]) + s.project, b)
      text('span', refLabel(s), b).className = 'ref'
      text('strong', sessionLabel(s), b)
      text(
        'small',
        stamp(s.updatedAt) + ' · ' + (group ? group.sessions.length + ' runs · ' : '') + s.agent,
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
  function resetCamera() {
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
  let drag: { x: number; y: number; cam: Camera; id: number } | undefined
  let moved = false
  view.onpointerdown = (e) => {
    if (e.button !== 0 || (e.target as Element).closest('#tools')) return
    moved = false
    drag = { x: e.clientX, y: e.clientY, cam: camera, id: e.pointerId }
  }
  view.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.id || !e.buttons) return
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    if (!moved && Math.hypot(dx, dy) < 4) return
    moved = true
    view.setPointerCapture(e.pointerId)
    view.classList.add('drag')
    camera = { x: drag.cam.x + dx, y: drag.cam.y + dy, k: drag.cam.k }
    paint()
  }
  view.onpointerup =
    view.onpointercancel =
    view.onlostpointercapture =
      () => {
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
          s.orcaTabTitle ?? '',
          s.originalTitle ?? '',
          s.project,
          s.workspace,
          s.branch ?? '',
          s.agent,
          markText(data.trail.marks?.[s.id]),
        ].some((v) => v.toLowerCase().includes(q)),
      )
    if (!hits.length) {
      message.textContent = 'No matching sessions.'
      return
    }
    message.textContent = ''
    reveal(hits[(hits.findIndex((s) => s.id === selected) + 1) % hits.length].id)
  }
  input.onkeydown = (e) => {
    if (e.key === 'Enter') locate()
  }
  el('next').onclick = locate
  project.onchange = linked.onchange = () => {
    message.textContent = ''
    selected = ''
    draw()
    resetCamera()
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

  return function update(next: Snapshot, focus?: string) {
    if (next === data && !focus) {
      renderAnnotations(annotations, selected, data)
      return
    }
    const previous = project.value
    const projects = new Set(next.sessions.map((s) => s.project))
    const initial = !selected
    if (next.sessions !== data.sessions) {
      project.replaceChildren(
        new Option('All projects', ''),
        ...[...projects].sort().map((name) => new Option(name, name)),
      )
      if (projects.has(previous)) project.value = previous
    }
    data = next
    if (focus) {
      selected = focus
      project.value = ''
      linked.checked = false
      message.textContent = ''
    }
    draw()
    if (focus) center()
    else if (initial || previous !== project.value) resetCamera()
  }
}
