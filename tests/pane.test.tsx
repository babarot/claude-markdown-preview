import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const FILE = '/tmp/draft/preview.md'
const TEXT = '# Title\n\n## WHAT\n\n- one\n  - two\n\n<!-- Notes for agents: details\n- detail\n-->\n'

const PANE = {
  plugin: 'markdown-preview',
  component: 'Pane',
  requestId: 'markdown-preview',
  surface: 'terminal',
  props: {
    title: 'preview.md',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

// Nothing sits beneath the plugin: these hooks stand for the engine and a file on disk.
const engine = (
  on: Parameters<TestBody>[1],
  file: { text: string; mtimeMs: number; unreadable?: boolean },
  { isPlaced = true, clock = true } = {},
) => {
  const opened: string[] = []
  on('tool.register', (_, e) => ({ value: { tool: `mcp__markdown-preview__${e.name}` } }))
  on('command.register', () => ({ value: { command: 'markdown-preview' } }))
  on('session.cwd', () => ({ value: '/tmp/draft' }))
  on('fs.stat', (_, e) => ({ value: { kind: 'file', size: file.text.length, mtimeMs: file.mtimeMs, isLink: false, realPath: e.path } }))
  // a hook that throws is skipped, so an unreadable file reads as nothing answering
  on('fs.read', () => {
    if (file.unreadable) throw new Error('unreadable')
    return { value: file.text }
  })
  on('ui.open', (_, e) => {
    opened.push(e.id)
    return { value: isPlaced ? { isPlaced: true as const } : { isPlaced: false as const, reason: 'too narrow' } }
  })
  if (clock) on('clock.every', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return opened
}

test('the show tool opens the pane with the file rendered', async ($, on) => {
  const opened = engine(on, { text: TEXT, mtimeMs: 1 })
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })

  const ran = await $.tool.call({ tool: 'mcp__markdown-preview__show', path: 'preview.md' } as never)
  expect(JSON.stringify(ran)).toContain(`(${FILE})`)
  expect(opened).toEqual(['markdown-preview'])

  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /^Title$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /• one/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /◦ two/ })).toBeDefined()
  await ui.unmount()
})

test('a comment folds to one line and opens on a press', async ($, on) => {
  engine(on, { text: TEXT, mtimeMs: 1 })
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__markdown-preview__show', path: FILE } as never)

  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /- detail/ })).toBeUndefined()
  const fold = await ui.findAll({ type: 'Button' })
  const key = fold.map(b => b.key).find(k => k?.startsWith('fold:'))
  expect(key).toBeDefined()
  await ui.press({ key: key ?? '' })
  expect(await ui.find({ type: 'Text', text: /- detail/ })).toBeDefined()
  await ui.unmount()
})

test('the pane says so when no file is open', async $ => {
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /No file open/ })).toBeDefined()
  await ui.unmount()
})

test('the show tool row keeps a button that opens the file again', async ($, on) => {
  const opened = engine(on, { text: TEXT, mtimeMs: 1 })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine row</Text>
  })
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({
    plugin: 'markdown-preview',
    component: 'ToolResult',
    surface: 'terminal',
    requestId: 'call-1',
    props: { tool_use_id: 'call-1', tool: 'mcp__markdown-preview__show', output: `preview.md is open in the preview pane. (${FILE})`, isErrored: false },
  } as never)
  const button = (await ui.findAll({ type: 'Button' })).find(b => b.key === 'open-call-1')
  expect(button).toBeDefined()
  await ui.press({ key: 'open-call-1' })
  expect(opened).toEqual(['markdown-preview'])
  await ui.unmount()
})

test('a prompt naming a Markdown file opens it', async ($, on) => {
  const opened = engine(on, { text: TEXT, mtimeMs: 1 })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })

  // Japanese on purpose: the name is found with multibyte text right after it, no space between
  await $.prompt.submit({ text: 'preview.mdをひらいて' } as never)
  expect(opened).toEqual(['markdown-preview'])
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /^Title$/ })).toBeDefined()
  await ui.unmount()
})

test('a prompt with no Markdown file opens nothing', async ($, on) => {
  const opened = engine(on, { text: TEXT, mtimeMs: 1 })
  on('prompt.submit', (_, e) => ({ text: e.text }))
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })

  await $.prompt.submit({ text: 'fix the README' } as never)
  expect(opened).toEqual([])
})

test('an inline pane offers the whole window', async ($, on) => {
  const opened = engine(on, { text: TEXT, mtimeMs: 1 })
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__markdown-preview__show', path: FILE } as never)

  const docked = await $.ui.mount(PANE)
  expect(await docked.find({ key: 'full' })).toBeUndefined()
  await docked.unmount()

  const inline = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'inline' } })
  await inline.press({ key: 'full' })
  expect(opened).toEqual(['markdown-preview', 'markdown-preview'])
  await inline.unmount()
})

test('a pane filling the window offers the way back', async ($, on) => {
  const opened = engine(on, { text: TEXT, mtimeMs: 1 })
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__markdown-preview__show', path: FILE } as never)

  const full = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'full' } })
  expect(await full.find({ key: 'full' })).toBeUndefined()
  await full.press({ key: 'back' })
  expect(opened).toEqual(['markdown-preview', 'markdown-preview'])
  await full.unmount()
})

// The poll's periods, each one answered by the test.
const periods = (on: Parameters<TestBody>[1]) => {
  const waiting: (() => void)[] = []
  on('clock.every', () => new Promise(done => waiting.push(() => done({ value: undefined }))))
  return {
    pending: () => waiting.length,
    tick: async () => {
      waiting.shift()?.()
      for (let i = 0; i < 20; i++) await Promise.resolve()
    },
  }
}

test('the show tool refuses a call without a path, or a file it cannot read', async ($, on) => {
  const opened = engine(on, { text: TEXT, mtimeMs: 1, unreadable: true })
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })

  const none = await $.tool.call({ tool: 'mcp__markdown-preview__show', path: '' } as never)
  expect(JSON.stringify(none)).toContain('path must name a file')
  expect(opened).toEqual([])

  const unreadable = await $.tool.call({ tool: 'mcp__markdown-preview__show', path: 'preview.md' } as never)
  expect(JSON.stringify(unreadable)).toContain('preview.md could not be read')

  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /fs\.read/ })).toBeDefined()
  await ui.unmount()
})

test('the show tool points at the Open button when the pane waits unplaced', async ($, on) => {
  engine(on, { text: TEXT, mtimeMs: 1 }, { isPlaced: false })
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })

  const ran = await $.tool.call({ tool: 'mcp__markdown-preview__show', path: 'preview.md' } as never)
  expect(JSON.stringify(ran)).toContain('press the Open button')
})

test('/markdown-preview opens a file, reopens the last one, and says how to use it', async ($, on) => {
  const opened = engine(on, { text: TEXT, mtimeMs: 1 })
  on('command.run', () => ({ text: 'beneath' }))
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })

  expect(await $.command.run({ command: 'markdown-preview', args: '' } as never)).toMatchObject({ text: 'Usage: /markdown-preview <file.md>' })
  expect(opened).toEqual([])

  expect(await $.command.run({ command: 'markdown-preview', args: ' preview.md ' } as never)).toMatchObject({ text: `Showing ${FILE}` })
  expect(await $.command.run({ command: 'markdown-preview', args: '' } as never)).toMatchObject({ text: `Showing ${FILE}` })
  expect(opened).toEqual(['markdown-preview', 'markdown-preview'])
})

test('a Write or Edit to the shown file redraws the pane at once', async ($, on) => {
  const file = { text: TEXT, mtimeMs: 1 }
  engine(on, file)
  on('tool.call', () => ({ result: {} as never }))
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__markdown-preview__show', path: FILE } as never)

  file.text = '# Written\n'
  await $.tool.call({ tool: 'Write', file_path: FILE, content: file.text } as never)
  let ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /^Written$/ })).toBeDefined()
  await ui.unmount()

  file.text = '# Edited\n'
  await $.tool.call({ tool: 'Edit', file_path: 'preview.md', old_string: 'Written', new_string: 'Edited' } as never)
  ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /^Edited$/ })).toBeDefined()
  await ui.unmount()

  file.text = '# Elsewhere\n'
  await $.tool.call({ tool: 'Write', file_path: '/tmp/draft/other.md', content: 'x' } as never)
  ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /^Edited$/ })).toBeDefined()
  await ui.unmount()
})

test('the pane follows a change on disk', async ($, on) => {
  const file = { text: TEXT, mtimeMs: 1 }
  engine(on, file, { clock: false })
  const clock = periods(on)
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__markdown-preview__show', path: FILE } as never)

  file.text = '# Changed\n'
  file.mtimeMs = 2
  await clock.tick()
  const ui = await $.ui.mount(PANE)
  expect(await ui.find({ type: 'Text', text: /^Changed$/ })).toBeDefined()
  await ui.unmount()
  expect(clock.pending()).toBe(1)
})
