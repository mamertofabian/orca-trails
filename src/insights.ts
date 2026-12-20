import { constants, open, opendir, realpath } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import type { Insight } from './protocol'

function extract(text: string, id: string): Insight | undefined {
  const separator = /^---[ \t]*$/m.exec(text)
  if (!separator) return
  const header = text.slice(0, separator.index)
  const prompt = /^\*\*User prompt:\*\*([\s\S]*)/m.exec(header)
  const meta = header.slice(0, prompt?.index)
  if (/^\*\*Session ID:\*\* *`([^`\n]+)` *$/m.exec(meta)?.[1] !== id) return
  return {
    title: /^# (.+)$/m.exec(meta)?.[1].trim().slice(0, 200) || 'Untitled insight',
    date: /^\*\*Captured:\*\*(.*)$/m.exec(meta)?.[1].trim().slice(0, 32) || '',
    tags: (/^\*\*Tags:\*\*(.*)$/m.exec(meta)?.[1] || '')
      .slice(0, 300)
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean),
    prompt: prompt?.[1].trim().slice(0, 600) || '',
    summary: text
      .slice(separator.index + separator[0].length)
      .trim()
      .slice(0, 1000),
  }
}

// Insights can include long code listings. Only inspect the header and first response excerpt.
async function readNote(file: string, id: string): Promise<Insight | undefined> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    if (!(await handle.stat()).isFile()) return
    const { buffer, bytesRead } = await handle.read({ length: 16384 })
    return extract(buffer.toString('utf8', 0, bytesRead).replaceAll('\r\n', '\n'), id)
  } finally {
    await handle.close()
  }
}

export async function lookupInsights(root: string, nativeId: string): Promise<Insight[]> {
  if (!isAbsolute(root) || !nativeId.trim())
    throw new Error('Expected a workspace path and a session ID')
  const folder = join(resolve(root), '.claude', 'insights')
  try {
    for (const dir of [resolve(root), join(resolve(root), '.claude'), folder]) {
      if ((await realpath(dir)) !== dir) throw new Error('Refusing symlink in Insights path')
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }

  const dirs = [folder]
  const files: string[] = []
  let count = 0
  while (dirs.length) {
    const dir = dirs.pop()!
    for await (const item of await opendir(dir)) {
      if (++count > 10000) throw new Error('Insights scan exceeds 10,000 entries')
      const path = join(dir, item.name)
      if (item.isDirectory()) dirs.push(path)
      if (item.isFile() && item.name.endsWith('.md')) files.push(path)
    }
  }
  const hits: Insight[] = []
  for (let i = 0; i < files.length; i += 12) {
    const batch = await Promise.all(files.slice(i, i + 12).map((file) => readNote(file, nativeId)))
    for (const hit of batch) if (hit) hits.push(hit)
  }
  return hits.sort((a, b) => b.date.localeCompare(a.date))
}
