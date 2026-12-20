import { constants, open, opendir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { local, type Model } from './ai.ts'
import type { Session } from './protocol'

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const sensitive =
  /-----BEGIN .*PRIVATE KEY|\b(?:bearer|basic)\s+\S+|(?:password|passwd|secret|token|api[_ -]?key|authorization|cookie)["']?\s*[:=]|sk-[\w-]{12,}|gh[pousr]_\w+|github_pat_|AKIA[A-Z0-9]{16}|https?:\/\/\S+@|[\w-]{40,}/i
const status =
  /^(?:you.ve hit your|rate limit|usage limit|quota exceeded|too many requests|(?:http |\[)?429\b|api error|error:|no response|untitled|new (?:claude |codex )?(?:chat|session)|no title|n\/a\b|unknown\b)/i
export function scrub(raw: string) {
  if (/-----BEGIN .*PRIVATE KEY/.test(raw)) return ''
  return raw
    .split('\n')
    .filter((line) => !sensitive.test(line))
    .join('\n')
    .trim()
}
function clean(raw: string) {
  if (/-----BEGIN .*PRIVATE KEY/.test(raw)) return ''
  return raw
    .split(/\r?\n/)
    .filter((line) => !sensitive.test(line) && !status.test(line.trim()))
    .join(' ')
    .trim()
    .slice(0, 800)
}
async function safe(path: string) {
  try {
    if ((await realpath(path)) !== path) throw Error('Refusing symlinked transcript path.')
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw e
  }
}
export async function locate(s: Session, home: string) {
  const id = s.nativeId
  if (!id || !uuid.test(id)) return
  let scanned = 0
  if (s.agent === 'claude') {
    const projects = join(home, '.claude', 'projects')
    if (!(await safe(projects))) return
    for await (const dir of await opendir(projects)) {
      if (++scanned > 1000) break
      if (!dir.isDirectory()) continue
      const file = join(projects, dir.name, id + '.jsonl')
      if (await safe(file)) return file
    }
  }
  if (s.agent === 'codex') {
    // Codex UUIDv7 contains UTC creation milliseconds. Rollouts are bucketed by local day.
    const at =
      id[14] === '7'
        ? parseInt(id.replaceAll('-', '').slice(0, 12), 16)
        : s.createdAt || s.updatedAt
    if (!Number.isFinite(at)) return
    for (const offset of [0, -1, 1]) {
      const dir = join(
        home,
        '.codex',
        'sessions',
        ...new Date(at + offset * 86400000).toISOString().slice(0, 10).split('-'),
      )
      if (!(await safe(dir))) continue
      for await (const entry of await opendir(dir)) {
        if (++scanned > 5000) return
        if (
          entry.isFile() &&
          entry.name.startsWith('rollout-') &&
          entry.name.endsWith('-' + id + '.jsonl')
        )
          return join(dir, entry.name)
      }
    }
  }
}
function plain(value: unknown) {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  return value
    .filter(
      (part) =>
        ['input_text', 'output_text', 'text'].includes(part?.type) && typeof part.text === 'string',
    )
    .map((part) => part.text)
    .join('\n')
}
export function dialogueMessage(
  agent: string,
  row: any,
): { role: 'user' | 'assistant'; text: string } | undefined {
  let role, content
  if (agent === 'claude' && ['user', 'assistant'].includes(row?.type) && !row.isMeta) {
    role = row.type
    content = row.message?.content
  } else if (agent === 'codex') {
    const p = row?.payload
    if (row?.type === 'response_item' && p?.type === 'message') {
      role = p.role
      content = p.content
    } else if (row?.type === 'event_msg' && p?.type === 'task_complete') {
      role = 'assistant'
      content = p.last_agent_message
    } else if (
      row?.type === 'event_msg' &&
      p?.type === 'item_completed' &&
      p.item?.type === 'UserMessage'
    ) {
      role = 'user'
      content = p.item.content
    }
  }
  if (role !== 'user' && role !== 'assistant') return
  const text = plain(content).trim()
  if (
    !text ||
    /^(?:<environment_context>|<permissions instructions>|# AGENTS.md instructions|<local-command|<command-name>)/i.test(
      text,
    )
  )
    return
  return { role, text }
}
export async function excerpts(file: string, agent: string) {
  let limited = false
  let goal = '',
    result = ''
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw Error('Invalid transcript file.')
    const length = 192 * 1024
    for (const position of stat.size > length ? [0, stat.size - length] : [0]) {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, position)
      for (const line of buffer
        .toString('utf8', 0, bytesRead)
        .split('\n')
        .slice(position ? 1 : 0)) {
        let row
        try {
          row = JSON.parse(line)
        } catch {
          continue
        }
        const message = dialogueMessage(agent, row)
        if (!message) continue
        const { role, text } = message
        if (role === 'user' && !goal) goal = clean(text)
        if (role === 'assistant') {
          limited = /^you.ve hit your weekly limit/i.test(text)
          result = clean(text) || result
        }
      }
    }
  } finally {
    await handle.close()
  }
  return { goal, result, limited }
}
export async function generateTitle(
  session: Session,
  model: Model = local,
  home = homedir(),
): Promise<string> {
  const original = clean(session.originalTitle ?? session.title)
  const live = clean(session.last)
  const file = live ? undefined : await locate(session, home)
  const { goal, result, limited } = file
    ? await excerpts(file, session.agent)
    : { goal: '', result: live, limited: false }
  if (limited || /^you.ve hit your weekly limit/i.test(session.last.trim()))
    return /sweep session/i.test(original)
      ? 'Sweep — Weekly limit reached'
      : 'Session — Weekly limit reached'
  if (!goal && !result && (!original || original.toLowerCase() === session.agent.toLowerCase()))
    throw Error('No meaningful session text available.')
  const { title } = await model(
    'Write one distinctive session title in the language of the task. Return only {"title":"..."}. For repeated automated tasks, lead with the concrete issue or result from the final response. Name the specific goal or supported outcome, preserve useful feature names. Use 3–9 words, at most 80 characters. No punctuation at the end, quotes, credentials, personal details, status messages or invented results.',
    { original, goal, result },
  )
  if (
    typeof title !== 'string' ||
    title.trim().length < 3 ||
    title.length > 100 ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(title) ||
    !/[\p{L}]/u.test(title) ||
    sensitive.test(title) ||
    status.test(title.trim())
  )
    throw Error('No usable session title returned by the local model.')
  return title.trim()
}
