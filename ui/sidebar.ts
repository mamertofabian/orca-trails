import { render, type ComponentChild } from 'preact'
import Panel, { setup, graphState, graphActions, screenKey } from '../src/panel'
import { createGraph } from '../src/graph'
import { start, report } from './state'
const panel = document.getElementById('panel')!
const graph = document.getElementById('graph')!
const update = createGraph(graph, graphActions.navigate, graphActions.edit, graphActions.fail)
let lastScreen = ''
function draw() {
  const screen = screenKey()
  // The bundle uses Preact's JSX runtime for the shared Orca view functions.
  render(Panel() as unknown as ComponentChild, panel)
  if (screen !== lastScreen) panel.scrollTop = 0
  lastScreen = screen
  const state = graphState()
  graph.hidden = !state
  if (state) update(state.data, state.focus)
}
window.addEventListener('unhandledrejection', (event) => report(event.reason))
start(draw, setup).catch(report)
