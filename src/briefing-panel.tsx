import {
  atom,
  read,
  set,
  plugin,
  Stack,
  Box,
  Row,
  Badge,
  Separator,
  IconButton,
  Collapsible,
  Text,
  Heading,
  Button,
  Callout,
  List,
  ListItem,
} from 'orca'
import { priorities, day, sections, type DailyBriefing, type DailyItem } from './briefing'
import { projectPill } from './location'
import { stamp, refLabel } from './context'
import { defaultModelUrl } from './model-url'
import type { Session, Snapshot } from './protocol'

type Result = {
  key: string
  loading: boolean
  text?: string
  briefing?: DailyBriefing
  at?: number
  error?: string
}
const review = atom<Result | null>(null)
const git = atom<Result | null>(null)
const showAll = atom(false)
const expanded = atom(false)
let reviewVersion = 0
let gitVersion = 0
async function inspect(key: string, id?: string) {
  const state = id ? git : review
  const version = id ? ++gitVersion : ++reviewVersion
  set(state, { key, loading: true })
  try {
    const result = id
      ? await plugin.request('trails.git', { id })
      : await plugin.request('trails.daily', undefined, { timeoutMs: 60000 })
    if (version === (id ? gitVersion : reviewVersion))
      set(state, {
        key,
        loading: false,
        ...('items' in result ? { briefing: result } : { text: result.text }),
        at: Date.now(),
      })
  } catch (e) {
    if (version === (id ? gitVersion : reviewVersion))
      set(state, { key, loading: false, error: e instanceof Error ? e.message : String(e) })
  }
}
type Source = { data: Snapshot; choose: (id: string) => unknown }
function formattedBriefing(brief: DailyBriefing, source: Source) {
  if (!brief.total)
    return <Text muted>No recent activity or pending reviews in visible sessions.</Text>
  const sessions = new Map(source.data.sessions.map((s) => [s.id, s]))
  const kinds = Object.keys(sections) as DailyItem['kind'][]
  return (
    <Stack gap="md">
      <Text size="xs" muted>
        {brief.selected} of {brief.total} relevant sessions · {brief.unverified.length} without
        reply text
      </Text>
      {kinds.map((kind) => {
        const items = brief.items.filter((i) => i.kind === kind)
        if (!items.length) return null
        const tone =
          kind === 'blocker'
            ? 'danger'
            : kind === 'decision'
              ? 'warning'
              : kind === 'progress'
                ? 'success'
                : 'accent'
        return (
          <Stack gap="xs">
            <Row gap="xs">
              <Heading level={3}>{sections[kind]}</Heading>
              <Badge tone={tone}>{items.length}</Badge>
            </Row>
            {items.map((item) => {
              const s = sessions.get(item.id)
              return (
                <Box border radius="md" padding="sm" gap="xs">
                  <Row justify="between" gap="xs">
                    <Box grow minWidth={0}>
                      <Row wrap gap="xs">
                        {projectPill(item.project)}
                        {item.branch && (
                          <Text size="xs" muted>
                            {item.branch === 'HEAD' ? 'Detached HEAD' : '⎇ ' + item.branch}
                          </Text>
                        )}
                      </Row>
                    </Box>
                    {s && (
                      <IconButton
                        size="sm"
                        variant="ghost"
                        icon="file-text"
                        label="Open session"
                        tooltip={'Open session · ' + s.title.slice(0, 160)}
                        onPress={() => source.choose(item.id)}
                      />
                    )}
                  </Row>
                  <Text size="sm">{item.text}</Text>
                  {!s && (
                    <Text muted size="xs">
                      Source no longer in the loaded sessions
                    </Text>
                  )}
                </Box>
              )
            })}
          </Stack>
        )
      })}
      {!!brief.unverified.length && (
        <Collapsible
          title={'No reply text · ' + brief.unverified.length}
          description="Excluded from the summary"
        >
          <List label="Unverified sessions">
            {brief.unverified.map((s) => (
              <ListItem
                title={s.title}
                description={s.project}
                disabled={!sessions.has(s.id)}
                onPress={() => source.choose(s.id)}
              />
            ))}
          </List>
        </Collapsible>
      )}
      <Separator />
    </Stack>
  )
}
export function generatedTime(at: number, now = Date.now()) {
  const when = stamp(at, now)
  const exact = stamp(at, now, true)
  return when === exact ? exact : when.toLowerCase() + ' · ' + exact
}

function report(key: string, id?: string, source?: Source) {
  const custom = source?.data.modelUrl && source.data.modelUrl !== defaultModelUrl
  const value = read(id ? git : review)
  const entry = value?.key === key ? value : null
  return (
    <Stack gap="xs">
      <Button
        icon={id ? 'branch' : 'lightbulb'}
        size="sm"
        variant="ghost"
        disabled={!!entry?.loading}
        onPress={() => inspect(key, id)}
      >
        {id ? 'Check Git changes' : custom ? 'Generate briefing' : 'Generate local briefing'}
      </Button>
      {entry?.loading && (
        <Text muted size="xs">
          {id ? 'Reading worktree…' : 'Reviewing recent sessions…'}
        </Text>
      )}
      {entry?.error && <Callout tone="warning">{entry.error}</Callout>}
      {entry?.briefing && source && (
        <Stack gap="xs">
          <Text size="xs" muted>
            Generated {generatedTime(entry.at!)}
          </Text>
          {formattedBriefing(entry.briefing, source)}
        </Stack>
      )}
      {entry?.text && (
        <Stack gap="xs">
          <Text size="xs" muted>
            Checked {stamp(entry.at!)}
          </Text>
          <Text size="sm">{entry.text}</Text>
        </Stack>
      )}
    </Stack>
  )
}
export function gitPanel(s: Session) {
  if (!s.workspaceId || s.remoteHost) return null
  return report(JSON.stringify([s.workspaceId, s.branch, s.updatedAt]), s.id)
}
export function daily(data: Snapshot, choose: (id: string) => unknown) {
  const now = Date.now()
  const queue = priorities(data.sessions, data.trail, now)
  const unread = queue.filter((q) => q.unread).length
  const working = data.sessions.filter((s) => s.state === 'working').length
  const recent = data.sessions.filter(
    (s) =>
      !s.archived && (now - s.updatedAt < day || s.state === 'working' || s.state === 'waiting'),
  )
  const projects = new Set(recent.map((s) => s.project))
  // A briefing is a point-in-time report. Live status updates and visits
  // change the queue, while a new day or a different visibility scope must
  // never show an earlier report.
  const key = JSON.stringify([new Date(now).toDateString(), data.hiddenTools, data.hiddenProjects])
  const resumed = data.trail.visits
    .map((v) => data.sessions.find((s) => s.id === v.id))
    .find((s) => s && !s.archived)
  const workspaces = new Map<string, Session>()
  for (const s of recent)
    if (!s.remoteHost && s.workspaceId && !workspaces.has(s.workspaceId)) workspaces.set(s.workspaceId, s)
  return (
    <Collapsible
      open={read(expanded)}
      onChange={(value) => set(expanded, value)}
      title={'Daily briefing · ' + queue.length + ' to review'}
      description={
        unread + ' unread · ' + working + ' working · ' + projects.size + ' active projects'
      }
    >
      <Stack gap="sm">
        <Text muted size="xs">
          Last 24 hours plus outstanding work. Unread means a completion you haven’t opened in
          Trails since its latest update.
        </Text>
        {report(key, undefined, { data, choose })}
        <Heading level={3}>Attention queue</Heading>
        {queue.length === 0 ? (
          <Text muted>No pending reviews detected in visible sessions.</Text>
        ) : (
          <List label="Priority sessions">
            {queue
              .slice(0, read(showAll) ? queue.length : 5)
              .map(({ session: s, reason, excerpt }) => (
                <ListItem
                  icon="bell"
                  title={reason + ' · ' + s.project}
                  description={stamp(s.updatedAt) + ' · ' + s.title}
                  onPress={() => choose(s.id)}
                >
                  {excerpt && <Text size="sm">{excerpt}</Text>}
                </ListItem>
              ))}
          </List>
        )}
        {queue.length > 5 && (
          <Button variant="ghost" size="sm" onPress={() => set(showAll, !read(showAll))}>
            {read(showAll) ? 'Show top five' : 'Show all reviews'}
          </Button>
        )}
        {resumed && (
          <Stack gap="xs">
            <Heading level={3}>Last visited</Heading>
            <Button variant="ghost" size="sm" onPress={() => choose(resumed.id)}>
              {resumed.project + ' · ' + resumed.title.slice(0, 85)}
            </Button>
          </Stack>
        )}
        {workspaces.size > 0 && (
          <Collapsible title="Recent worktrees" description="Check current Git changes on demand">
            {[...workspaces.values()].map((s) => (
              <Stack gap="xs">
                <Text weight="medium">{s.project + ' · ' + refLabel(s)}</Text>
                {gitPanel(s)}
              </Stack>
            ))}
          </Collapsible>
        )}
      </Stack>
    </Collapsible>
  )
}
