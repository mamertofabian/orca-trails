import { h, type ComponentChild } from 'preact'
import { lexer, type MarkedToken, type Token, type Tokens } from 'marked'

function tableRow(cells: Tokens.TableCell[]) {
  return h(
    'tr',
    null,
    cells.map((cell) =>
      h(
        cell.header ? 'th' : 'td',
        { style: { textAlign: cell.align ?? 'left' } },
        cell.tokens.map(node),
      ),
    ),
  )
}

// Only built-in lexer tokens are enabled. Keep HTML, destinations and images
// inert even when they come from a local conversation or an agent response.
function node(input: Token): ComponentChild {
  const token = input as MarkedToken
  switch (token.type) {
    case 'space':
    case 'def':
      return null
    case 'text':
      return token.tokens?.map(node) ?? token.text
    case 'escape':
    case 'html':
      return token.text
    case 'paragraph':
      return h('p', null, token.tokens.map(node))
    case 'heading':
      return h('h' + token.depth, null, token.tokens.map(node))
    case 'blockquote':
    case 'strong':
    case 'em':
    case 'del':
      return h(token.type, null, token.tokens.map(node))
    case 'br':
    case 'hr':
      return h(token.type, null)
    case 'code':
      return h('pre', null, h('code', null, token.text))
    case 'codespan':
      return h('code', null, token.text)
    case 'checkbox':
      return token.checked ? '☑ ' : '☐ '
    case 'list':
      return token.ordered
        ? h('ol', { start: Number(token.start) }, token.items.map(node))
        : h('ul', null, token.items.map(node))
    case 'list_item':
      return h('li', null, token.tokens.map(node))
    case 'link':
    case 'image':
      if (!token.text || token.text === token.href) return token.href
      return h('span', null, token.tokens.map(node), ' (', token.href, ')')
    case 'table':
      return h(
        'div',
        { class: 'markdown-table' },
        h(
          'table',
          null,
          h('thead', null, tableRow(token.header)),
          h('tbody', null, token.rows.map(tableRow)),
        ),
      )
    default:
      return input.raw
  }
}

export function Markdown({ content }: { content: string }) {
  try {
    return h('div', { class: 'markdown' }, lexer(content, { gfm: true }).map(node))
  } catch {
    return h(
      'div',
      { class: 'markdown' },
      h('p', { role: 'status' }, 'Markdown unavailable. Showing plain text.'),
      h('pre', null, content),
    )
  }
}
