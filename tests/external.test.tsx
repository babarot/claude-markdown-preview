import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const FILE = '/tmp/draft/preview.md'
const TEXT = '# Title\n\nBody\n'
const OPTIONS = { externalCommand: ['md-browser', '--file', '{path}'], externalLabel: 'Browser' }

const pane = (bodyColumns: number) =>
  ({
    plugin: 'markdown-preview',
    component: 'Pane',
    requestId: 'markdown-preview',
    surface: 'terminal',
    props: { title: 'preview.md', isFocused: false, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  }) as const

// Nothing sits beneath the plugin: these hooks stand for the engine, a file on disk and
// the external command, which prints a URL and then runs until it is closed or exits.
const engine = (on: Parameters<TestBody>[1]) => {
  const run = { argv: [] as readonly string[], closed: 0, uiClosed: [] as string[], reads: 0, exit: () => {} }
  on('tool.register', (_, e) => ({ value: { tool: `mcp__markdown-preview__${e.name}` } }))
  on('command.register', () => ({ value: { command: 'markdown-preview' } }))
  on('session.cwd', () => ({ value: '/tmp/draft' }))
  on('fs.stat', (_, e) => ({ value: { kind: 'file', size: TEXT.length, mtimeMs: 1, isLink: false, realPath: e.path } }))
  on('fs.read', () => ({ value: TEXT }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('ui.close', (_, e) => {
    run.uiClosed.push(e.id)
    return { value: undefined }
  })
  on('clock.every', () => ({ value: undefined }))
  on('clock.sleep', () => ({ value: undefined }))
  on('process.open', (_, e) => {
    run.argv = e.argv
    run.reads = 0
    return { value: { pid: 42 } }
  })
  on('process.read', async () => {
    run.reads += 1
    if (run.reads === 1) return { value: { stream: 'stdout' as const, text: 'Serving http://localhost:3333/\n' } }
    // the child runs on until it is closed
    await new Promise<void>(resolve => {
      run.exit = resolve
    })
    return { value: { exit: { code: null, signal: 'SIGTERM' } } }
  })
  on('process.close', () => {
    run.closed += 1
    run.exit()
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return run
}

/** Lets a press left running get as far as it can on its own. */
const settle = async (until: () => boolean = () => false) => {
  for (let i = 0; i < 5000 && !until(); i++) await Promise.resolve()
}

const labels = async (ui: { findAll: (q: { type: 'Button' }) => Promise<readonly { key?: string | null; props?: unknown }[]> }) =>
  (await ui.findAll({ type: 'Button' })).map(b => (b.props as { label?: string }).label).filter(Boolean)

test('with no external command the pane has no button for one', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__markdown-preview__show', path: FILE } as never)
  const ui = await $.ui.mount(pane(100))
  expect((await labels(ui)).some(l => l?.includes('Browser'))).toBe(false)
  await ui.unmount()
})

test('the external button runs the command on the file, and its button comes back once it is stopped', { options: OPTIONS }, async ($, on) => {
  const run = engine(on)
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__markdown-preview__show', path: FILE } as never)

  const ui = await $.ui.mount(pane(100))
  expect(await labels(ui)).toContain('↗ Browser')
  // The press settles once the child it started ends, and the kit reads the drawing
  // only between presses, so the running state (■ Stop) is not read here.
  const started = ui.press({ key: 'external' })
  await settle()
  expect(run.argv).toEqual(['md-browser', '--file', FILE])

  await $.tool.call({ tool: 'mcp__markdown-preview__close' } as never)
  await started
  expect(run.closed).toBe(1)
  expect(await labels(ui)).toContain('↗ Browser')
  await ui.unmount()
})

test('the close tool closes the pane and stops the external command', { options: OPTIONS }, async ($, on) => {
  const run = engine(on)
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__markdown-preview__show', path: FILE } as never)
  const ui = await $.ui.mount(pane(100))
  const started = ui.press({ key: 'external' })
  await settle()

  const ran = await $.tool.call({ tool: 'mcp__markdown-preview__close' } as never)
  expect(JSON.stringify(ran)).toContain('stopped its external command')
  expect(run.closed).toBe(1)
  expect(run.uiClosed).toEqual(['markdown-preview'])
  await started
  await ui.unmount()
})

test('the close tool with nothing running only closes the pane', { options: OPTIONS }, async ($, on) => {
  const run = engine(on)
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })
  const ran = await $.tool.call({ tool: 'mcp__markdown-preview__close' } as never)
  expect(JSON.stringify(ran)).toContain('Closed the preview pane.')
  expect(run.closed).toBe(0)
})

test('a narrow pane keeps each button to its glyph', { options: OPTIONS }, async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__markdown-preview__show', path: FILE } as never)
  let ui = await $.ui.mount(pane(34))
  expect(await labels(ui)).toEqual(['↑', '↻', '↗'])
  await ui.unmount()
  ui = await $.ui.mount(pane(100))
  expect(await labels(ui)).toEqual(['↑ Top', '↻ Reload', '↗ Browser'])
  await ui.unmount()
})

test('the show tool with external runs the command too and gives its URL', { options: OPTIONS }, async ($, on) => {
  const run = engine(on)
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })

  // The call settles once the child it started ends, so it is not awaited here.
  let text = ''
  const shown = $.tool.call({ tool: 'mcp__markdown-preview__show', path: 'preview.md', external: true } as never).then(r => {
    text = JSON.stringify(r)
  })
  await settle(() => run.reads > 1)
  expect(run.argv).toEqual(['md-browser', '--file', FILE])

  await $.tool.call({ tool: 'mcp__markdown-preview__close' } as never)
  await shown
  expect(text).toContain('Browser is running at http://localhost:3333/')
  expect(text).toContain(`(${FILE})`)
  expect(run.closed).toBe(1)
})

test('the show tool with external and no command set refuses', async ($, on) => {
  const run = engine(on)
  await $.session.start({ cwd: '/tmp/draft', surface: 'terminal', isInteractive: true })
  const ran = await $.tool.call({ tool: 'mcp__markdown-preview__show', path: 'preview.md', external: true } as never)
  expect(JSON.stringify(ran)).toContain('No external viewer is set')
  expect(run.argv).toEqual([])
})
