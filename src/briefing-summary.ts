import { constants, open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { readConversation } from './focus'
import { dialogueMessage, locate, excerpts, scrub } from './title-source'
import { local, type Model } from './ai'
import { dailySchema, readDailyItems } from './briefing-schema'
import { priorities, diverse, day, type DailyBriefing } from './briefing'
import type { Session, Insight, Trail } from './protocol'

type Coverage = { count: number; partial: Set<string> }
const MiB = 1024 * 1024
// Stream bytes, limiting a single JSONL record before decoding it. Tool calls
// can include multi-megabyte binary attachments in one line.
async function* records(file: string, coverage: Coverage) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw Error('Expected a regular transcript file.')
    const large = stat.size > 64 * MiB
    const ranges = large
      ? [
          [0, 32 * MiB],
          [stat.size - 32 * MiB, stat.size],
        ]
      : [[0, stat.size]]
    if (large) coverage.partial.add('first and last 32 MiB only')
    const block = Buffer.alloc(65536)
    for (const [start, end] of ranges) {
      let line: Buffer[] = []
      let size = 0,
        skip = start > 0
      for (let offset = start; offset < end;) {
        const { bytesRead } = await handle.read(
          block,
          0,
          Math.min(end - offset, block.length),
          offset,
        )
        if (!bytesRead) {
          coverage.partial.add('file shortened')
          break
        }
        offset += bytesRead
        let from = 0
        const chunk = block.subarray(0, bytesRead)
        while (from < bytesRead) {
          const newline = chunk.indexOf(10, from)
          const to = newline < 0 ? bytesRead : newline
          size += to - from
          if (!skip && size > 2 * MiB) {
            coverage.partial.add('records above 2 MiB skipped')
            line = []
            skip = true
          }
          if (!skip) line.push(Buffer.from(chunk.subarray(from, to)))
          if (newline >= 0) {
            if (!skip && size) yield Buffer.concat(line, size).toString('utf8')
            line = []
            size = 0
            skip = false
          }
          from = to + 1
        }
      }
      if (!skip && size && end === stat.size) yield Buffer.concat(line, size).toString('utf8')
    }
  } finally {
    await handle.close()
  }
}

async function* dialogue(s: Session, home: string, coverage: Coverage) {
  const file = await locate(s, home)
  if (!file) {
    if (/^orca:[a-zA-Z0-9_-]+$/.test(s.id)) {
      try {
        const response = await readConversation(s)
        if (response.limited) coverage.partial.add('Orca returned limited history')
        yield* response.messages
      } catch {
        coverage.partial.add('Orca conversation unavailable')
      }
    }
    return
  }
  for await (const line of records(file, coverage)) {
    try {
      const item = dialogueMessage(s.agent, JSON.parse(line))
      if (item) yield item
    } catch {
      coverage.partial.add('unreadable records skipped')
    }
  }
}
async function* chunks(s: Session, home: string, coverage: Coverage) {
  let part = '',
    previous = ''
  for await (const message of dialogue(s, home, coverage)) {
    const text = scrub(message.text)
    if (text !== message.text.trim()) coverage.partial.add('sensitive lines omitted')
    if (!text) continue
    const value = message.role + ' · ' + text
    if (value === previous) continue
    previous = value
    coverage.count++
    part += value + '\n'
    while (part.length > 12000) {
      let cut = part.lastIndexOf('\n', 11999) + 1
      if (cut < 8000) cut = part.lastIndexOf(' ', 11999) + 1
      if (cut < 8000) cut = 12000
      yield part.slice(0, cut)
      part = part.slice(cut)
    }
  }
  if (part) yield part
}
async function synthesize(model: Model, instruction: string, data: object) {
  const { summary } = await model(
    'Return {"summary":"..."} as plain text under 170 words. Use only evidence in this input. Never assume completion or decisions. ' +
      instruction,
    data,
  )
  if (typeof summary !== 'string' || !summary.trim() || summary.length > 3000)
    throw Error('No usable summary from local model.')
  return summary.trim().replace(/\*\*([^*]+)\*\*/g, '$1')
}
export async function* createSummary(
  s: Session,
  notes: Insight[],
  model: Model = local,
  home = homedir(),
): AsyncGenerator<string, string> {
  const coverage: Coverage = { count: 0, partial: new Set() }
  const last = scrub(s.last)
  const usable = notes
    .slice(0, 5)
    .map((n) => ({ prompt: scrub(n.prompt).slice(0, 300), answer: scrub(n.summary).slice(0, 500) }))
  const segments = chunks(s, home, coverage)
  let evidence: string[] = []
  let count = 0
  const instruction =
    'Extract goals, decisions, progress, blockers and unresolved actions in this segment, preserving chronology.'
  try {
    let part = await segments.next()
    while (!part.done) {
      const next = await segments.next()
      if (!count && next.done) {
        evidence.push(part.value)
        break
      }
      evidence.push(await synthesize(model, instruction, { part: part.value }))
      count++
      yield 'Reviewed segment ' + count + ' · ' + coverage.count + ' messages read'
      part = next
    }
  } finally {
    await segments.return(undefined)
  }
  const detail = [...coverage.partial].join(', ')
  if (!evidence.length && !last && !usable.length)
    return (
      'No dialogue or matching Insights available. Progress is unknown.' +
      (detail ? ' ' + detail : '')
    )
  let round = 0
  while (evidence.length > 4) {
    const merged: string[] = []
    round++
    for (let i = 0; i < evidence.length; i += 4) {
      const group = evidence.slice(i, i + 4)
      if (group.length === 1) {
        merged.push(group[0])
        continue
      }
      merged.push(
        await synthesize(
          model,
          'Combine these chronological notes. Keep decisions and unresolved questions, reconciling later answers.',
          { group },
        ),
      )
      yield (
        'Combining notes · round ' +
        round +
        ' · ' +
        merged.length +
        ' of ' +
        Math.ceil(evidence.length / 4)
      )
    }
    evidence = merged
  }
  const result = await synthesize(
    model,
    'Use four short sections: Goal, Decisions, Progress, Open actions. Resolve earlier questions against later evidence. Distinguish unconfirmed work. Say “None recorded” for empty sections.',
    { title: scrub(s.title), dialogue: evidence, latest: last, notes: usable },
  )
  const label = coverage.count
    ? (detail ? 'Partial transcript' : 'Dialogue') + ' · ' + coverage.count + ' messages'
    : 'No transcript · excerpts only'
  return (
    label + ' · ' + usable.length + ' Insights' + (detail ? ' · ' + detail : '') + '\n\n' + result
  )
}
export async function conversationSummary(
  s: Session,
  notes: Insight[],
  model: Model = local,
  home = homedir(),
) {
  const job = createSummary(s, notes, model, home)
  for (;;) {
    const step = await job.next()
    if (step.done) return step.value
  }
}

export async function dailyReview(
  rows: Session[],
  trail: Trail,
  model: Model = local,
  now = Date.now(),
  home = homedir(),
): Promise<DailyBriefing> {
  const queue = priorities(rows, trail, now)
  const recent = rows
    .filter((s) => !s.archived && (s.state === 'working' || now - s.updatedAt < day))
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const candidates = [...new Set([...queue.map((q) => q.session), ...recent])]
  const selected = diverse(candidates, 16)
  const reports = []
  const unverified: DailyBriefing['unverified'] = []
  const sources: Session[] = []
  for (const s of selected) {
    let evidence = scrub(s.last)
    if (!evidence) {
      try {
        const path = await locate(s, home)
        if (path) evidence = (await excerpts(path, s.agent)).result
      } catch {
        /* Count unavailable sources in the coverage line below. */
      }
    }
    if (!evidence) {
      unverified.push({
        id: s.id,
        project: s.project,
        title: scrub(s.title).slice(0, 110) || s.agent,
      })
      continue
    }
    sources.push(s)
    reports.push({
      source: sources.length,
      project: s.project,
      branch: s.branch,
      state: s.state,
      when: new Date(s.updatedAt).toISOString(),
      title: scrub(s.title).slice(0, 140),
      review: queue.find((q) => q.session.id === s.id)?.reason,
      reply: evidence.slice(-650),
    })
  }
  const coverage = { selected: selected.length, total: candidates.length, unverified }
  if (!reports.length) return { ...coverage, items: [] }
  const output = await model(
    'Produce a daily briefing as JSON with an items array. Each item contains source (the exact report number), kind (decision, blocker, next or progress), and text (one concise plain sentence under 160 characters, no markdown or headings). Use the language of the reports. Classify a choice needing the user as decision, a concrete obstacle as blocker, an explicit outstanding action as next (start with a verb), and completed or ongoing work as progress. Prioritize decisions and blockers. Cover distinct projects where possible. Use 1 to 10 items, no repeated points. Base each point only on that source’s reply. Never infer completion from state or title. Do not include project labels in text; the UI adds them.',
    { now: new Date(now).toISOString(), reports },
    dailySchema(reports.length),
  )
  return { ...coverage, items: readDailyItems(output, sources) }
}
