import { describe, expect, test } from 'claude-code/testing'

import { fitColumns, layout, lineWidth, width, wrap } from '../hooks/layout'
import type { Line, Node } from '../hooks/layout'
import { blocks } from '../hooks/markdown'

const text = (line: Line) => line.map(s => s.text).join('')
const rows = (node: Node | undefined): string[] => {
  if (!node) return []
  if (node.kind === 'fold') return [text(node.head), ...(node.isOpen ? node.lines.map(text) : [])]
  if (node.kind === 'code') return node.source.split('\n')
  return node.lines.map(text)
}
const draw = (md: string, w = 40, open: number[] = []) => layout(blocks(md), w, new Set(open))

// Japanese text in these tests is on purpose: it checks what multibyte (wide)
// characters do, which ASCII cannot show: two columns a character, no space to
// break at, kinsoku, and Japanese lines joined without a space.

describe('wrap', () => {
  test('counts a wide character as two cells', () => {
    expect(width('設定a')).toBe(5)
    expect(wrap([{ text: 'あいうえお' }], 6).map(text)).toEqual(['あいう', 'えお'])
  })

  test('never starts a line with a closing mark', () => {
    expect(wrap([{ text: 'あいう。' }], 6).map(text)).toEqual(['あい', 'う。'])
  })

  test('keeps an ASCII word whole and drops the space it breaks at', () => {
    expect(wrap([{ text: 'move the config file' }], 12).map(text)).toEqual(['move the', 'config file'])
  })

  test('cuts a word longer than the line', () => {
    expect(wrap([{ text: 'abcdefghij' }], 4).map(text)).toEqual(['abcd', 'efgh', 'ij'])
  })

  test('breaks at a hard line break', () => {
    expect(wrap([{ text: 'one' }, { text: '', br: true }, { text: 'two' }], 20).map(text)).toEqual(['one', 'two'])
  })
})

describe('markdown', () => {
  test('joins a soft break between Japanese lines with nothing, else a space', () => {
    expect(rows(draw('設定が\n埋め込まれていた\n\nset\nit')[0])).toEqual(['設定が埋め込まれていた'])
    expect(rows(draw('set\nit')[0])).toEqual(['set it'])
  })

  test('draws inline markup as styles', () => {
    const [node] = draw('**bold** `code` ~~gone~~ [link](https://example.com)')
    const segs = node?.kind === 'lines' ? (node.lines[0] ?? []) : []
    expect(segs.find(s => s.text === 'bold')?.bold).toBe(true)
    expect(segs.find(s => s.text === 'code')?.color).toBe('permission')
    expect(segs.find(s => s.text === 'gone')?.strike).toBe(true)
    expect(segs.find(s => s.text === 'link')?.href).toBe('https://example.com')
  })

  test('draws emphasis, images, line breaks and inline HTML', () => {
    const [node] = draw('*em* ![a cat](cat.png)<br>after <kbd>K</kbd> a&amp;b')
    const lines = node?.kind === 'lines' ? node.lines : []
    const segs = lines.flat()
    expect(segs.find(s => s.text === 'em')?.italic).toBe(true)
    expect(segs.find(s => s.text === 'cat]')?.dim).toBe(true)
    expect(lines.map(text)).toEqual(['em [image: a cat]', 'after <kbd>K</kbd> a&b'])
    expect(segs.find(s => s.text === '<kbd>')?.dim).toBe(true)
  })

  test('keeps a code block as source and draws a rule and block HTML', () => {
    const [code, rule, html] = draw('```Go extra\nfmt.Println()\n```\n\n---\n\n<div>raw</div>\n', 16)
    expect(code).toEqual({ kind: 'code', lang: 'go', source: 'fmt.Println()' })
    expect(rows(rule)).toEqual(['─'.repeat(16)])
    expect(rows(html)).toEqual(['<div>raw</div>'])
  })

  test('puts a rule under h1 and h2 only', () => {
    expect(rows(draw('# Title', 10)[0])).toEqual(['Title', '──────────'])
    expect(rows(draw('### Sub', 10)[0])).toEqual(['Sub'])
  })
})

describe('lists', () => {
  test('marks each level with its own bullet, two columns deeper', () => {
    expect(rows(draw('- one\n  - two\n    - three\n')[0])).toEqual(['• one', '  ◦ two', '    ▪ three'])
  })

  test('numbers ordered items from their start, and boxes tasks', () => {
    expect(rows(draw('3. a\n4. b\n')[0])).toEqual(['3. a', '4. b'])
    expect(rows(draw('- [x] done\n- [ ] todo\n')[0])).toEqual(['☑ done', '☐ todo'])
  })

  test('folds the code block of an item into its text', () => {
    expect(rows(draw('- run\n\n  ```\n  make\n  test\n  ```\n')[0])).toEqual(['• run make test'])
  })

  test('hangs a wrapped item under its text', () => {
    // wide characters, so the item wraps with no space to break at
    expect(rows(draw('- あいうえおかきくけこ', 12)[0])).toEqual(['• あいうえお', '  かきくけこ'])
  })
})

describe('comments', () => {
  const md = 'Paragraph\n\n<!-- Notes for agents: details\n- one\n- two\n-->\n'

  test('fold to their first line, with a count', () => {
    expect(rows(draw(md)[1])).toEqual(['▸ Notes for agents: details  2 lines'])
  })

  test('show their lines under a gutter when open', () => {
    expect(rows(draw(md, 40, [1])[1])).toEqual(['▾ Notes for agents: details', '┆ - one', '┆ - two'])
  })

  test('keep an open line inside the pane when it wraps under a list mark', () => {
    const md = '<!-- notes\n- config.Load parses retry.yaml into a map keyed by job name; duplicate keys are an error\n-->'
    const [node] = draw(md, 40, [0])
    for (const line of node?.kind === 'fold' ? node.lines : []) expect(lineWidth(line)).toBeLessThanOrEqual(40)
    expect(rows(node).join(' ')).toContain('error')
  })

  test('cut a long title to one line', () => {
    // wide characters, so the cut falls on a two-column boundary
    const [node] = draw(`<!-- ${'あ'.repeat(40)} -->`, 30)
    expect(node?.kind === "fold" && lineWidth(node.head)).toBeLessThanOrEqual(29) // the button keeps one column
    expect(rows(node)[0]?.endsWith('…')).toBe(true)
  })

  test('inside a paragraph stay where they are, dim', () => {
    const [node] = draw('before<!-- memo -->after')
    const segs = node?.kind === 'lines' ? (node.lines[0] ?? []) : []
    expect(text(segs)).toBe('before<!-- memo -->after')
    expect(segs.find(s => s.text.includes('memo'))?.dim).toBe(true)
  })
})

describe('tables', () => {
  // wide characters, so a column is as wide as its text shows, not as its length,
  // and a long cell wraps with no space to break at
  test('size columns by display width', () => {
    expect(fitColumns([[{ text: '設定の置き場所' }], [{ text: 'x' }]], [], 80)).toEqual([14, 1])
  })

  test('keep every row inside the frame', () => {
    const md = '| 項目 | 説明 |\n| --- | ---: |\n| 長いセルの折り返し | ここはわざと長い文章にして折り返しを確かめる |\n'
    const [node] = draw(md, 40)
    expect(node?.kind).toBe('frame')
    for (const line of node?.kind === 'frame' ? node.lines : []) expect(lineWidth(line)).toBeLessThanOrEqual(36)
  })
})

describe('callouts and quotes', () => {
  test('draw a callout in a frame with its label', () => {
    const [node] = draw('> [!NOTE]\n> Body')
    expect(node?.kind === 'frame' && node.color).toBe('blue')
    expect(rows(node)).toEqual(['ℹ Note', 'Body'])
  })

  test('draw a quote behind a bar', () => {
    expect(rows(draw('> Quoted')[0])).toEqual(['▎ Quoted'])
  })
})
