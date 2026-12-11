// Turns Markdown into the blocks the pane draws, with marked's lexer doing the
// parsing. Inline markup becomes runs of styled text; the pane wraps them itself.
import { Lexer } from './vendor/marked.js'
import type { Token, Tokens } from './vendor/marked.js'

export type Style = {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  /** A theme key or color name for the run. */
  color?: string
  /** Drawn dim, as Text's dimColor. */
  dim?: boolean
  /** Where the run links to. */
  href?: string
}

/** A run of text in one style; `br` is a hard line break. */
export type Seg = Style & { text: string; br?: boolean }

export type Item = { level: number; ordered: boolean; number: number; task: boolean | null; text: Seg[] }
export type Align = 'left' | 'center' | 'right'
export type Callout = 'note' | 'tip' | 'important' | 'warning' | 'caution'

export type Block =
  | { kind: 'heading'; level: number; text: Seg[] }
  | { kind: 'paragraph'; text: Seg[] }
  | { kind: 'list'; items: Item[] }
  | { kind: 'quote'; paragraphs: Seg[][] }
  | { kind: 'callout'; type: Callout; paragraphs: Seg[][] }
  | { kind: 'table'; head: Seg[][]; align: Align[]; rows: Seg[][][] }
  | { kind: 'code'; lang: string; source: string }
  | { kind: 'rule' }
  /** An HTML comment on lines of its own: its first line is the title. */
  | { kind: 'comment'; title: string; lines: string[] }

export const CODE_COLOR = 'permission'
export const LINK_COLOR = 'blueBright'
export const COMMENT_COLOR = 'inactive'

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name: string) => ENTITIES[name] ?? _)

const CJK = /[⺀-鿿가-힣豈-﫿＀-￯　-〿]/

// A soft line break joins two lines: nothing between two CJK characters, else a space.
const softBreaks = (segs: Seg[]): Seg[] =>
  segs.map((seg, i) => {
    if (seg.br || !seg.text.includes('\n')) return seg
    const text = seg.text.replace(/[ \t]*\n[ \t]*/g, (_m, at: number, whole: string) => {
      const before = whole.slice(0, at).slice(-1) || (segs[i - 1]?.text.slice(-1) ?? '')
      const after = whole.slice(at + _m.length, at + _m.length + 1) || (segs[i + 1]?.text[0] ?? '')
      return CJK.test(before) && CJK.test(after) ? '' : ' '
    })
    return { ...seg, text }
  })

const isComment = (raw: string) => /^\s*<!--[\s\S]*-->\s*$/.test(raw)

const inlineTokens = (tokens: readonly Token[] | undefined, style: Style): Seg[] => {
  const out: Seg[] = []
  for (const token of tokens ?? []) {
    const t = token as Tokens.Generic
    switch (t.type) {
      case 'strong':
        out.push(...inlineTokens(t.tokens, { ...style, bold: true }))
        break
      case 'em':
        out.push(...inlineTokens(t.tokens, { ...style, italic: true }))
        break
      case 'del':
        out.push(...inlineTokens(t.tokens, { ...style, strike: true }))
        break
      case 'codespan':
        out.push({ ...style, color: CODE_COLOR, text: decode(String(t.text)) })
        break
      case 'link':
        out.push(...inlineTokens(t.tokens, { ...style, href: String(t.href), color: LINK_COLOR, underline: true }))
        break
      case 'image':
        out.push({ ...style, dim: true, text: `[image: ${String(t.text) || String(t.href)}]` })
        break
      case 'br':
        out.push({ text: '', br: true })
        break
      case 'html': {
        const raw = String(t.raw)
        if (/^<br\s*\/?>$/i.test(raw.trim())) out.push({ text: '', br: true })
        else if (isComment(raw)) out.push({ ...style, italic: true, dim: true, color: COMMENT_COLOR, text: raw.replace(/\s+/g, ' ') })
        else out.push({ ...style, dim: true, text: raw })
        break
      }
      case 'checkbox':
        break
      case 'text':
      case 'escape':
        if (t.tokens?.length) out.push(...inlineTokens(t.tokens, style))
        else out.push({ ...style, text: decode(String(t.text)) })
        break
      default:
        out.push({ ...style, text: decode(String(t.raw ?? '')) })
    }
  }
  return out
}

export const inline = (tokens: readonly Token[] | undefined, style: Style = {}): Seg[] => softBreaks(inlineTokens(tokens, style))

const CALLOUT = /^\s*\[!(note|tip|important|warning|caution)\]\s*/i

// The text of a list item: its paragraphs joined, its own sublists as deeper items.
const listItems = (list: Tokens.List, level: number): Item[] => {
  const out: Item[] = []
  const start = typeof list.start === 'number' ? list.start : 1
  list.items.forEach((item, i) => {
    const text: Seg[] = []
    const nested: Item[] = []
    for (const child of item.tokens) {
      const c = child as Tokens.Generic
      if (c.type === 'list') nested.push(...listItems(c as Tokens.List, level + 1))
      else if (c.type === 'text' || c.type === 'paragraph') {
        if (text.length) text.push({ text: ' ' })
        text.push(...inline(c.tokens ?? [{ type: 'text', raw: String(c.text), text: String(c.text) }]))
      } else if (c.type === 'code') {
        if (text.length) text.push({ text: ' ' })
        text.push({ color: CODE_COLOR, text: String(c.text).replace(/\s*\n\s*/g, ' ') })
      } else if (c.type !== 'space' && c.type !== 'checkbox') {
        if (text.length) text.push({ text: ' ' })
        text.push({ text: String(c.raw).trim() })
      }
    }
    out.push({ level, ordered: list.ordered, number: start + i, task: item.task ? Boolean(item.checked) : null, text })
    out.push(...nested)
  })
  return out
}

const comment = (raw: string): Block => {
  const body = raw.trim().replace(/^<!--/, '').replace(/-->$/, '').split('\n')
  const title = (body[0] ?? '').trim()
  const lines = body.slice(1).map(l => l.trimEnd())
  while (lines.length && !lines[0]?.trim()) lines.shift()
  while (lines.length && !lines[lines.length - 1]?.trim()) lines.pop()
  return { kind: 'comment', title, lines }
}

const quote = (q: Tokens.Blockquote): Block => {
  const paragraphs: Seg[][] = []
  let type: Callout | null = null
  q.tokens.forEach((child, i) => {
    const c = child as Tokens.Generic
    if (c.type === 'space') return
    if (i === 0 && c.type === 'paragraph') {
      const m = CALLOUT.exec(String(c.text))
      if (m) {
        type = (m[1] ?? 'note').toLowerCase() as Callout
        const rest = String(c.text).slice(m[0].length)
        if (rest.trim()) paragraphs.push(inline(Lexer.lexInline(rest)))
        return
      }
    }
    paragraphs.push(c.tokens ? inline(c.tokens) : [{ text: String(c.raw).trim() }])
  })
  return type ? { kind: 'callout', type, paragraphs } : { kind: 'quote', paragraphs }
}

export const blocks = (text: string): Block[] => {
  const out: Block[] = []
  for (const token of Lexer.lex(text.replace(/\r\n?/g, '\n'), { gfm: true })) {
    const t = token as Tokens.Generic
    switch (t.type) {
      case 'heading':
        out.push({ kind: 'heading', level: Number(t.depth), text: inline(t.tokens) })
        break
      case 'paragraph':
      case 'text':
        out.push({ kind: 'paragraph', text: inline(t.tokens ?? [t as Token]) })
        break
      case 'list':
        out.push({ kind: 'list', items: listItems(t as Tokens.List, 0) })
        break
      case 'blockquote':
        out.push(quote(t as Tokens.Blockquote))
        break
      case 'table': {
        const table = t as Tokens.Table
        out.push({
          kind: 'table',
          head: table.header.map(c => inline(c.tokens)),
          align: table.align.map(a => a ?? 'left'),
          rows: table.rows.map(r => r.map(c => inline(c.tokens))),
        })
        break
      }
      case 'code':
        out.push({ kind: 'code', lang: String(t.lang ?? '').split(/\s/)[0]?.toLowerCase() ?? '', source: String(t.text) })
        break
      case 'hr':
        out.push({ kind: 'rule' })
        break
      case 'html':
        if (isComment(String(t.raw))) out.push(comment(String(t.raw)))
        else out.push({ kind: 'paragraph', text: [{ dim: true, text: String(t.raw).trim() }] })
        break
      case 'space':
      case 'def':
        break
      default:
        out.push({ kind: 'paragraph', text: [{ text: String(t.raw).trim() }] })
    }
  }
  return out
}
