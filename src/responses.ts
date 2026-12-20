import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Reply, ResponseRef, Session } from './protocol'

const pageSize = 15
const textLimit = 120000
type Row = { itemId: string; ordinal: number; at: number | null; text: string }

// Bind item lookups to the current chat epoch. An item ID on its own is not
// authority to read a message in a different thread or a hidden branch.
async function read<T>(
  s: Session,
  root: string | undefined,
  query: (db: DatabaseSync, id: string, epoch: string) => T,
) {
  if (!root) throw Error('Orca profile unavailable.')
  const direct = s.id.startsWith('orca:')
  const id = direct ? s.id.slice(5) : s.orcaId
  if (!id || (!direct && !s.nativeId)) throw Error('No verified Orca chat for this session.')
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(join(root, 'agent-session-domain.db'), { readOnly: true })
  try {
    db.exec('BEGIN')
    const record = db
      .prepare(
        `
 SELECT c.epoch,r.adopted_native_id AS native
 FROM agent_session_records r JOIN journal_chat_state c ON c.session_id=r.session_id
 WHERE r.session_id=? AND json_extract(r.record_json,'$.provider')=?
 AND json_extract(r.record_json,'$.location.executionHostId')='local'
 `,
      )
      .get(id, s.agent)
    if (!record || typeof record.epoch !== 'string' || (s.nativeId && s.nativeId !== record.native))
      throw Error('Cannot verify this chat in Orca’s local history.')
    return query(db, id, record.epoch)
  } finally {
    db.close()
  }
}

// Extract only text blocks. Never surface tool calls, reasoning or subagent rows.
const visible = `
 SELECT i.item_id AS itemId,i.ordinal,json_extract(i.payload_json,'$.observedAt') AS at,
 (SELECT group_concat(json_extract(b.value,'$.text'),char(10))
 FROM json_each(i.payload_json,'$.body.blocks') b
 WHERE b.type='object' AND json_extract(b.value,'$.type')='text'
 AND json_type(b.value,'$.text')='text') AS text
 FROM journal_items i
 WHERE i.session_id=? AND i.epoch=? AND i.hidden=0 AND i.root=1 AND i.subagent_row=0
 AND i.kind='message' AND i.message_role='assistant'
 AND json_valid(i.payload_json)
 AND json_extract(i.payload_json,'$.itemId')=i.item_id
 AND json_extract(i.payload_json,'$.body.kind')='message'
 AND json_extract(i.payload_json,'$.body.role')='assistant'
 `
function timestamp(row: Row) {
  return typeof row.at === 'number' && row.at > 0 ? { at: row.at } : {}
}

export async function responses(
  s: Session,
  before?: number,
  root = process.env.ORCA_USER_DATA_PATH,
): Promise<{ items: ResponseRef[]; before?: number }> {
  if (before !== undefined && (!Number.isSafeInteger(before) || before < 0))
    throw Error('Invalid reply cursor.')
  return read(s, root, (db, id, epoch) => {
    const rows = db
      .prepare(
        `SELECT itemId,ordinal,at,substr(text,1,220) AS text
 FROM (${visible} AND i.ordinal<?) WHERE length(trim(text,char(9,10,13,32)))>0
 ORDER BY ordinal DESC LIMIT ?`,
      )
      .all(id, epoch, before ?? Number.MAX_SAFE_INTEGER, pageSize + 1) as Row[]
    const items = rows.slice(0, pageSize).map((r) => ({
      itemId: r.itemId,
      preview: r.text.replace(/\s+/g, ' ').trim(),
      ...timestamp(r),
    }))
    return { items, ...(rows.length > pageSize ? { before: rows[pageSize - 1].ordinal } : {}) }
  })
}

// A native Find shortcut needs a literal passage that survives Markdown rendering.
export function findPhrase(text: string, unique: (candidate: string) => boolean) {
  const lower = text.toLowerCase()
  let attempts = 0
  for (const line of text.slice(0, 12000).split('\n')) {
    if (/password|secret|api[_ -]?key|token|passphrase|https?:/i.test(line)) continue
    for (const [phrase] of line.matchAll(/[\p{L}\p{M} ]+/gu)) {
      const candidate = phrase.trim().slice(0, 76).trim()
      if (candidate.length < 22 || candidate.split(/ +/).length < 4 || candidate.includes('  '))
        continue
      const needle = candidate.toLowerCase()
      if (lower.indexOf(needle) !== lower.lastIndexOf(needle)) continue
      if (unique(candidate)) return candidate
      if (++attempts >= 4) return
    }
  }
}
export async function response(
  s: Session,
  itemId: string,
  root = process.env.ORCA_USER_DATA_PATH,
): Promise<Reply> {
  if (!itemId) throw Error('Choose a reply.')
  return read(s, root, (db, id, epoch) => {
    const row = db
      .prepare(
        `SELECT itemId,ordinal,at,substr(text,1,?) AS text FROM (${visible} AND i.item_id=?)`,
      )
      .get(textLimit + 1, id, epoch, itemId) as Row | undefined
    if (!row?.text?.trim()) throw Error('This reply is unavailable in the current Orca history.')
    const text = row.text.slice(0, textLimit).replace(/[\uD800-\uDBFF]$/, '')
    const ordinal = row.ordinal
    function neighbor(older: boolean) {
      const hit = db
        .prepare(
          `SELECT itemId FROM (${visible} AND i.ordinal ${older ? '<' : '>'} ?) WHERE length(trim(text,char(9,10,13,32)))>0 ORDER BY ordinal ${older ? 'DESC' : 'ASC'} LIMIT 1`,
        )
        .get(id, epoch, ordinal)
      return typeof hit?.itemId === 'string' ? hit.itemId : undefined
    }
    const previous = neighbor(true),
      next = neighbor(false)
    const duplicate =
      db.prepare(`SELECT 1 FROM journal_items WHERE session_id=? AND epoch=? AND item_id<>?
 AND hidden=0 AND root=1 AND subagent_row=0 AND kind='message' AND message_role IN ('user','assistant')
 AND instr(lower(payload_json),lower(?))>0 LIMIT 1`)
    const findText = findPhrase(row.text, (p) => !duplicate.get(id, epoch, itemId, p))
    return {
      text,
      ...(findText ? { findText } : {}),
      limited: text.length < row.text.length,
      ...timestamp(row),
      ...(previous ? { previous } : {}),
      ...(next ? { next } : {}),
    }
  })
}
