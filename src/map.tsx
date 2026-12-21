import {
  atom,
  read,
  set,
  Box,
  Grid,
  Button,
  Row,
  Badge,
  Text,
  Heading,
  Stack,
  Collapsible,
  Select,
  Tree,
  type TreeItem,
} from 'orca'
import type { Snapshot, Change, Session } from './protocol'
import { selectedAnnotations } from './continuity'
import { marker } from './marks'
import { locationRow } from './location'
import { infer, stamp, refLabel, sessionLabel } from './context'
import { groupRuns } from './groups'
import { tree } from './trails'

const page = atom(0)
const globalScope = atom(false)
const path = atom<string[]>([])
export function center(id: string, reset = false) {
  set(page, 0)
  const prior = read(path)
  if (reset || prior.at(-1) !== id) set(path, reset ? [id] : [...prior.slice(-49), id])
}

function directory(data: Snapshot, focus: string) {
  const groups = new Map<string, { label: string; children: TreeItem[] }>()
  for (const s of data.sessions) {
    const key = JSON.stringify([s.project, s.workspaceId, s.workspace, s.branch])
    const name = s.branch && s.workspaceId && s.workspace !== s.branch ? ' · ' + s.workspace : ''
    const group = groups.get(key) ?? { label: s.project + ' · ' + refLabel(s) + name, children: [] }
    group.children.push({
      key: s.id,
      label: marker(data.trail.marks?.[s.id]) + sessionLabel(s),
      description: stamp(s.updatedAt) + ' · ' + s.agent + (s.archived ? ' · Saved' : ''),
      icon: s.state === 'history' ? 'file-text' : 'bot',
    })
    groups.set(key, group)
  }
  const items = [...groups].map(([key, { label, children }]) => ({
    label,
    key: 'group:' + key,
    description: String(children.length),
    children,
    icon: 'folder' as const,
  }))
  return (
    <Tree
      label="Project sessions"
      selected={focus}
      items={items}
      onSelect={({ key }) => {
        if (!key.startsWith('group:')) center(key)
      }}
    />
  )
}

function outline(data: Snapshot, focus: string) {
  const items: TreeItem[] = []
  const levels = [items]
  const expanded: string[] = []
  for (const { session: s, depth } of tree(data.sessions, data.trail, '')) {
    const children: TreeItem[] = []
    levels[depth].push({
      key: s.id,
      label: marker(data.trail.marks?.[s.id]) + sessionLabel(s),
      description: s.project + ' · ' + refLabel(s) + ' · ' + stamp(s.updatedAt),
      children,
    })
    levels[depth + 1] = children
    expanded.push(s.id)
  }
  if (!items.length) return null
  return (
    <Tree
      label="Conversation branches"
      items={items}
      defaultExpanded={expanded}
      selected={focus}
      onSelect={({ key }) => center(key)}
    />
  )
}
function endpoint(s: Session, role: string, current: string) {
  return (
    <Box gap="xs" padding="xs" radius="sm" background="card">
      <Row justify="between" wrap>
        <Row gap="xs">
          <Box
            width={9}
            height={9}
            radius="full"
            background={role === 'Parent' ? 'warning' : 'success'}
          />
          <Text weight="medium" size="xs">
            {role} · {s.agent} · {s.state}
          </Text>
        </Row>
        <Text muted size="xs">
          {stamp(s.updatedAt)}
        </Text>
      </Row>
      <Text weight="medium" size="sm">
        {sessionLabel(s).slice(0, 105)}
      </Text>
      <Row justify="between" wrap>
        {locationRow(s)}
        {current === s.id ? (
          <Badge>In focus</Badge>
        ) : (
          <Button size="xs" variant="ghost" onPress={() => center(s.id)}>
            Explore {role.toLowerCase()}
          </Button>
        )}
      </Row>
    </Box>
  )
}
function connector() {
  return (
    <Row justify="center">
      <Box width={2} height={14} background="accent" />
    </Row>
  )
}
function node(s: Session, role: string) {
  return (
    <Box radius="md" border padding="sm" gap="xs">
      <Row justify="between">
        <Text tone="accent" size="xs" weight="semibold">
          {role}
        </Text>
        <Text muted size="xs">
          {stamp(s.updatedAt)}
        </Text>
      </Row>
      <Text weight="medium">{sessionLabel(s).slice(0, 100)}</Text>
      {locationRow(s)}
      <Button size="sm" icon="branch" onPress={() => center(s.id)}>
        Explore
      </Button>
    </Box>
  )
}
export function seedMap(data: Snapshot) {
  if (!data.sessions.some((s) => s.id === read(path).at(-1))) {
    const initial =
      data.sessions.find((s) => s.id === data.trail.visits[0]?.id) ??
      data.sessions.find((s) => s.state === 'working') ??
      data.sessions[0]
    if (initial) center(initial.id, true)
  }
}
// Panel snapshots are replaced on edits, naming updates and refreshes.
// Re-centering a node or paging through suggestions only changes UI state.
const analyses = new WeakMap<Snapshot, ReturnType<typeof infer>>()
const recentDate = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
})
function optionLabel(session: Session, title: string, now: number) {
  const when = stamp(session.updatedAt, now)
  const exact = stamp(session.updatedAt, now, true)
  return when === exact
    ? exact + ' · ' + title
    : recentDate.format(session.updatedAt) + ' · ' + title + ' · ' + when
}
export function sessionMap(
  data: Snapshot,
  choose: (id: string) => unknown,
  edit: (c: Change) => Promise<boolean>,
  link: (id: string) => void,
  resumeButton: (s: Session) => ReturnType<typeof Button> | null,
) {
  const { sessions, trail } = data
  if (!sessions.length) return <Text>No sessions loaded.</Text>
  const byId = new Map(sessions.map((s) => [s.id, s]))
  let suggestions = analyses.get(data)
  if (!suggestions) {
    suggestions = infer(sessions, trail)
    analyses.set(data, suggestions)
  }
  const route = read(path)
  const focus =
    byId.get(route.at(-1) ?? '') ??
    byId.get(trail.visits[0]?.id) ??
    sessions.find((s) => s.state === 'working') ??
    sessions[0]
  const parents = trail.links.filter((l) => l.child === focus.id && byId.has(l.parent))
  const children = trail.links
    .filter((l) => l.parent === focus.id)
    .map((l) => byId.get(l.child)!)
    .filter(Boolean)
  const near = suggestions.filter((l) => l.child === focus.id || l.parent === focus.id)
  const scoped = near.length && !read(globalScope) ? near : suggestions
  const start = Math.min(read(page), Math.max(0, Math.floor((scoped.length - 1) / 3) * 3))
  const now = Date.now()
  const grouped = groupRuns(sessions)
  const current = grouped.find((g) => g.sessions.some((s) => s.id === focus.id))!
  const options = grouped.slice(0, 480).map((group) => {
    const first = group.sessions[0]
    const count = group.sessions.length
    return {
      value: group === current ? focus.id : first.id,
      label:
        optionLabel(
          group === current ? focus : first,
          marker(trail.marks?.[group === current ? focus.id : first.id]) +
            (count > 1 ? count + ' runs · ' + group.label.slice(0, 65) : sessionLabel(first).slice(0, 85)),
          now,
        ) +
        ' · ' +
        first.project +
        ' · ' +
        refLabel(first) +
        ' · ' +
        first.agent,
    }
  })
  if (!options.some((o) => o.value === focus.id))
    options.unshift({ value: focus.id, label: optionLabel(focus, sessionLabel(focus), now) })
  const runs = current.sessions.slice(0, 480)
  if (!runs.includes(focus)) runs.unshift(focus)
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading level={3}>Session map</Heading>
        <Row gap="xs">
          <Badge tone="accent">{trail.links.length} linked</Badge>
          <Badge>{suggestions.length} suggested</Badge>
        </Row>
      </Row>
      <Select
        label="Center on a session"
        labelHidden
        value={focus.id}
        options={options}
        onChange={(id) => center(id)}
      />
      {current.sessions.length > 1 && (
        <Select
          label={'Choose run · ' + current.sessions.length + ' sessions'}
          value={focus.id}
          options={runs.map((s, i) => ({
            value: s.id,
            label:
              i +
              1 +
              ' · ' +
              optionLabel(s, marker(trail.marks?.[s.id]) + sessionLabel(s).slice(0, 65), now) +
              ' · ' +
              s.state,
          }))}
          onChange={(id) => center(id)}
        />
      )}
      {route.length > 1 && (
        <Button variant="ghost" size="sm" onPress={() => set(path, route.slice(0, -1))}>
          ← Previous node
        </Button>
      )}
      <Stack gap="none">
        {parents.map((edge) => (
          <Stack gap="xs">
            {node(byId.get(edge.parent)!, edge.fork ? '↑ Native fork' : '↑ Parent')}
            <Button
              size="sm"
              variant="ghost"
              onPress={() => edit({ action: 'unlink', id: focus.id, parent: edge.parent })}
            >
              {edge.fork ? 'Hide fork' : 'Detach'}
            </Button>
          </Stack>
        ))}
        {parents.length > 0 && connector()}
        <Box border="accent" background="card" radius="lg" padding="md" gap="sm">
          <Row justify="between">
            <Badge tone="accent">● Focus</Badge>
            <Text size="xs" muted>
              {stamp(focus.updatedAt)}
            </Text>
          </Row>
          <Text size="md" weight="semibold">
            {marker(trail.marks?.[focus.id])}
            {sessionLabel(focus).slice(0, 155)}
          </Text>
          {locationRow(focus)}
          {selectedAnnotations(focus.id, trail.marks, 'outline', edit)}
          <Text muted size="sm">
            {focus.agent} · {focus.archived ? 'Saved' : focus.state}
          </Text>
          <Row wrap gap="xs">
            <Button size="sm" onPress={() => choose(focus.id)}>
              Open brief
            </Button>
            {resumeButton(focus)}
            <Button size="sm" variant="ghost" icon="branch" onPress={() => link(focus.id)}>
              Link continuation
            </Button>
          </Row>
        </Box>
        {children.length > 0 && connector()}
        {children.length > 0 && (
          <Grid minItemWidth="sm" gap="sm">
            {children.map((s) => node(s, '↳ Continuation'))}
          </Grid>
        )}
      </Stack>
      {!children.length && !parents.length && (
        <Text muted size="sm">
          No confirmed links here. Use Link continuation to connect another session.
        </Text>
      )}
      {suggestions.length > 0 && (
        <Stack gap="sm">
          <Row justify="between" wrap>
            <Heading level={3}>
              {near.length && !read(globalScope) ? 'Suggested for this session' : 'All suggestions'}
            </Heading>
            {near.length > 0 && near.length < suggestions.length && (
              <Button
                size="sm"
                variant="ghost"
                onPress={() => {
                  set(globalScope, !read(globalScope))
                  set(page, 0)
                }}
              >
                {read(globalScope) ? 'This session' : 'See all'}
              </Button>
            )}
          </Row>
          {scoped.slice(start, start + 3).map((edge) => {
            const a = byId.get(edge.parent)!,
              b = byId.get(edge.child)!
            return (
              <Box background="muted" radius="md" padding="sm" gap="xs">
                <Text tone="warning" size="xs">
                  {edge.reason}
                </Text>
                <Stack gap="none">
                  {endpoint(a, 'Parent', focus.id)}
                  <Box paddingX="sm">
                    <Box width={2} height={13} background="warning" />
                  </Box>
                  {endpoint(b, 'Child', focus.id)}
                </Stack>
                <Row gap="xs" wrap>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="check"
                    onPress={async () => {
                      if (await edit({ action: 'merge', id: b.id, parent: a.id })) center(b.id)
                    }}
                  >
                    Accept
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onPress={() => edit({ action: 'dismiss', id: b.id, parent: a.id })}
                  >
                    Dismiss
                  </Button>
                </Row>
              </Box>
            )
          })}
          {scoped.length > 3 && (
            <Row justify="between">
              <Button size="sm" disabled={!start} onPress={() => set(page, start - 3)}>
                Previous
              </Button>
              <Text muted size="xs">
                {start + 1}–{Math.min(scoped.length, start + 3)} of {scoped.length}
              </Text>
              <Button
                size="sm"
                disabled={start + 3 >= scoped.length}
                onPress={() => set(page, start + 3)}
              >
                Next
              </Button>
            </Row>
          )}
        </Stack>
      )}
      {trail.links.length > 0 && (
        <Collapsible title="All linked branches" defaultOpen>
          {outline(data, focus.id)}
        </Collapsible>
      )}
      <Collapsible title="Browse by project and workspace">{directory(data, focus.id)}</Collapsible>
    </Stack>
  )
}
