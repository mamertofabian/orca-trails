import { Markdown, Stack } from 'orca'

// The native panel caps each text value at 16 KiB. Preserve intact Markdown
// blocks when possible, including complete tables and fenced examples.
function cutAt(text: string, budget: number) {
  let end = 0
  for (const char of text) {
    const cp = char.codePointAt(0)!
    budget -= cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4
    if (budget < 0) break
    end += char.length
  }
  return end
}
export function markdownParts(content: string) {
  const parts: string[] = []
  let text = content
  let fence = ''
  while (text) {
    const prefix = fence ? fence + '\n' : ''
    const end = cutAt(text, 16384)
    if (!prefix && end === text.length) {
      parts.push(text)
      break
    }
    if (prefix && cutAt(prefix + text, 16384) === prefix.length + text.length) {
      parts.push(prefix + text)
      break
    }
    let cut = cutAt(text, 15000)
    const paragraph = text.lastIndexOf('\n\n', cut - 2) + 2
    const line = text.lastIndexOf('\n', cut - 1) + 1
    if (!fence && paragraph > cut / 3) cut = paragraph
    else if (line > cut / 3) cut = line
    const section = text.slice(0, cut)
    for (const match of section.matchAll(/^ {0,3}(`{3,}|~{3,})([^\n]*)/gm)) {
      const [, marker, language] = match
      if (!fence) fence = marker.slice(0, 60) + language.slice(0, 80)
      else if (
        marker[0] === fence[0] &&
        marker.length >= fence.match(/^`+|^~+/)![0].length &&
        !language.trim()
      )
        fence = ''
    }
    const suffix = fence ? '\n' + fence.match(/^`+|^~+/)![0] : ''
    parts.push(prefix + section + suffix)
    text = text.slice(cut)
  }
  return parts
}
export function replyMarkdown(content: string) {
  return (
    <Stack gap="none">
      {markdownParts(content).map((part) => (
        <Markdown content={part} />
      ))}
    </Stack>
  )
}
