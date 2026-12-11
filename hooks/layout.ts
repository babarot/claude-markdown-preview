// Lays the blocks out in terminal cells: wraps text at a width counted with
// East Asian wide characters as two cells, never starts a line with a closing
// mark (行頭禁則), and fits table columns to the pane.
//
// Table fitting follows abonckus/claude-code-file-preview (MIT), counting
// display width in place of string length.
import type { Align, Block, Callout, Item, Seg } from './markdown'

export type Line = Seg[]

/** What the pane draws, one entry a block. */
export type Node =
  | { kind: 'lines'; lines: Line[] }
  /** Lines in a rounded frame; `width` is the frame's inner width. */
  | { kind: 'frame'; color?: string; lines: Line[] }
  | { kind: 'code'; lang: string; source: string }
  /** A comment folded to one line; `lines` show under it while open. */
  | { kind: 'fold'; id: number; head: Line; lines: Line[]; isOpen: boolean }

export const MUTED = { dim: true } as const
export const FAINT = { dim: true, color: 'inactive' } as const
export const HEAD = 'cyan'
export const FRAME = 4 // a frame's border and padding, both sides
export const GAP = 2 // between table columns
const MIN = 4 // narrowest table column

export const cellWidth = (ch: string): number => {
  const cp = ch.codePointAt(0) ?? 0
  if (cp < 0x1100) return 1
  return cp <= 0x115f ||
    (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
    ? 2
    : 1
}
export const width = (s: string): number => {
  let n = 0
  for (const ch of s) n += cellWidth(ch)
  return n
}
export const lineWidth = (line: Line): number => line.reduce((n, s) => n + width(s.text), 0)
const pad = (n: number): Seg => ({ text: ' '.repeat(Math.max(0, n)) })

// 行頭禁則: these never start a line; the character before moves down with them.
const NO_START = /^[、。，．,.)）」』】〉》〕］｝ー・：；？！ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ々]$/u

type Unit = Seg & { isSpace: boolean }
// Words of ASCII stay whole; every other character is a place to break.
const units = (line: Line): Unit[] => {
  const out: Unit[] = []
  for (const seg of line) {
    if (seg.br) {
      out.push({ ...seg, isSpace: false })
      continue
    }
    for (const m of seg.text.matchAll(/ +|[\x21-\x7e]+|./gu)) out.push({ ...seg, text: m[0], isSpace: m[0][0] === ' ' })
  }
  return out
}

/** Wraps a line of runs at `w` cells. */
export const wrap = (line: Line, w: number): Line[] => {
  const lines: Line[] = []
  let cur: Unit[] = []
  let used = 0
  const push = () => {
    while (cur.length && cur[cur.length - 1]?.isSpace) cur.pop()
    lines.push(cur.map(({ isSpace: _, ...seg }) => seg))
    cur = []
    used = 0
  }
  for (const u of units(line)) {
    if (u.br) {
      push()
      continue
    }
    const n = width(u.text)
    if (u.isSpace) {
      if (used === 0) continue
      if (used + n > w) push()
      else {
        cur.push(u)
        used += n
      }
      continue
    }
    if (used + n <= w) {
      cur.push(u)
      used += n
      continue
    }
    const prev = cur[cur.length - 1]
    if (NO_START.test(u.text) && cur.length > 1 && prev && !prev.isSpace) {
      cur.pop()
      push()
      cur.push(prev, u)
      used = width(prev.text) + n
      continue
    }
    if (n > w || used === 0) {
      for (const ch of u.text) {
        const c = cellWidth(ch)
        if (used + c > w) push()
        cur.push({ ...u, text: ch })
        used += c
      }
      continue
    }
    push()
    cur.push(u)
    used = n
  }
  if (cur.length || lines.length === 0) push()
  return lines
}

/** Wraps after a first-line prefix, hanging the rest under `rest`. */
export const wrapAfter = (line: Line, w: number, first: Line, rest: Line): Line[] =>
  // the wider prefix sets the width, so no line runs past `w`
  wrap(line, Math.max(4, w - Math.max(lineWidth(first), lineWidth(rest)))).map((l, i) => [...(i === 0 ? first : rest), ...l])

const rule = (w: number, ch = '─'): Line => [{ ...MUTED, text: ch.repeat(Math.max(1, w)) }]

const heading = (level: number, text: Seg[], w: number): Line[] => {
  const title = text.map(s => ({ ...s, bold: true, color: level === 1 ? (s.color ?? 'text') : s.color }))
  if (level >= 3) return wrap(title, w)
  return [...(level === 2 ? [[]] : []), ...wrap(title, w), rule(w)]
}

const BULLETS = ['•', '◦', '▪'] as const
export const INDENT = 2

const list = (items: Item[], w: number): Line[] =>
  items.flatMap(item => {
    const indent = pad(item.level * INDENT)
    let text = item.text
    const marks: Seg[] = [indent]
    if (item.ordered) marks.push({ ...MUTED, text: `${item.number}. ` })
    if (item.task === true) {
      marks.push({ color: 'success', text: '☑ ' })
      text = text.map(s => ({ ...s, dim: true }))
    } else if (item.task === false) marks.push({ ...MUTED, text: '☐ ' })
    else if (!item.ordered) marks.push({ ...MUTED, text: `${BULLETS[Math.min(item.level, BULLETS.length - 1)]} ` })
    return wrapAfter(text, w, marks, [pad(lineWidth(marks))])
  })

const CALLOUTS: Record<Callout, { color: string; icon: string; label: string }> = {
  note: { color: 'blue', icon: 'ℹ', label: 'Note' },
  tip: { color: 'green', icon: '✓', label: 'Tip' },
  important: { color: 'magenta', icon: '★', label: 'Important' },
  warning: { color: 'yellow', icon: '▲', label: 'Warning' },
  caution: { color: 'red', icon: '✖', label: 'Caution' },
}

const plain = (segs: Seg[]) => segs.map(s => s.text).join('')

/** Column widths that fit `w`, each at least MIN. */
export const fitColumns = (head: Seg[][], rows: Seg[][][], w: number): number[] => {
  const natural = head.map((h, j) => Math.max(width(plain(h)), ...rows.map(r => width(plain(r[j] ?? []))), 1))
  let room = w - FRAME - GAP * (natural.length - 1)
  if (natural.reduce((a, b) => a + b, 0) <= room) return natural
  // narrow columns keep their width and the rest share what is left
  const widths = [...natural]
  const order = natural.map((n, j) => [n, j] as const).sort((a, b) => a[0] - b[0])
  order.forEach(([n, j], k) => {
    const share = Math.floor(room / (order.length - k))
    widths[j] = Math.max(MIN, Math.min(n, share))
    room -= widths[j] ?? 0
  })
  return widths
}

const table = (head: Seg[][], align: Align[], rows: Seg[][][], w: number): Line[] => {
  const widths = fitColumns(head, rows, w)
  const row = (cells: Seg[][], isHead: boolean): Line[] => {
    const cols = widths.map((cw, j) => {
      const cell = cells[j] ?? []
      return wrap(isHead ? cell.map(s => ({ ...s, bold: true, color: HEAD })) : cell, cw)
    })
    const height = Math.max(...cols.map(c => c.length))
    return Array.from({ length: height }, (_, r) =>
      cols.flatMap((c, j) => {
        const cell = c[r] ?? []
        const free = Math.max(0, (widths[j] ?? 0) - lineWidth(cell))
        const a = align[j] ?? 'left'
        const left = a === 'right' ? free : a === 'center' ? Math.floor(free / 2) : 0
        return [pad(left), ...cell, pad(free - left), ...(j < cols.length - 1 ? [pad(GAP)] : [])]
      }),
    )
  }
  const total = widths.reduce((a, b) => a + b, 0) + GAP * (widths.length - 1)
  return [
    ...row(head, true),
    rule(total),
    ...rows.flatMap((r, i) => [...(i ? [rule(total, '┈')] : []), ...row(r, false)]),
  ]
}

const comment = (id: number, title: string, lines: string[], w: number, isOpen: boolean): Node => {
  const label = title || 'comment'
  const count = isOpen || lines.length === 0 ? '' : `  ${lines.length} lines`
  const room = w - 3 - width(count) // the button keeps one column at its left
  let shown = label
  if (width(label) > room) {
    shown = ''
    for (const ch of label) {
      if (width(shown + ch) > room - 1) break
      shown += ch
    }
    shown += '…'
  }
  const head: Line = [{ ...FAINT, text: isOpen ? '▾ ' : '▸ ' }, { ...FAINT, italic: true, text: shown }, { ...FAINT, text: count }]
  const gutter: Seg = { ...FAINT, text: '┆ ' }
  const body = lines.flatMap(l => wrapAfter([{ ...MUTED, text: l }], w, [gutter], [gutter, pad(2)]))
  return { kind: 'fold', id, head, lines: body, isOpen }
}

/** The pane's nodes for `blocks` at `w` cells; `open` holds the comments shown open. */
export const layout = (all: Block[], w: number, open: ReadonlySet<number>): Node[] =>
  all.map((b, id): Node => {
    switch (b.kind) {
      case 'heading':
        return { kind: 'lines', lines: heading(b.level, b.text, w) }
      case 'paragraph':
        return { kind: 'lines', lines: wrap(b.text, w) }
      case 'list':
        return { kind: 'lines', lines: list(b.items, w) }
      case 'quote': {
        const bar: Seg = { ...MUTED, text: '▎ ' }
        return { kind: 'lines', lines: b.paragraphs.flatMap(p => wrapAfter(p.map(s => ({ ...s, italic: true })), w, [bar], [bar])) }
      }
      case 'callout': {
        const { color, icon, label } = CALLOUTS[b.type]
        return { kind: 'frame', color, lines: [[{ color, bold: true, text: `${icon} ${label}` }], ...b.paragraphs.flatMap(p => wrap(p, w - FRAME))] }
      }
      case 'table':
        return { kind: 'frame', lines: table(b.head, b.align, b.rows, w) }
      case 'code':
        return { kind: 'code', lang: b.lang, source: b.source }
      case 'rule':
        return { kind: 'lines', lines: [rule(w)] }
      case 'comment':
        return comment(id, b.title, b.lines, w, open.has(id))
    }
  })
