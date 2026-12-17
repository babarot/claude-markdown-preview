// A pane beside the chat that renders a Markdown file and follows its edits.
//
// The show tool and its Open button follow JorgeRomero123/claude-markdown-pane
// (MIT); the look follows abonckus/claude-code-file-preview (MIT).
import { atom, read, update } from 'claude-code'
import type { Child, EngineInterface, Register } from 'claude-code'

import type { External, PreviewDoc } from '../types'
import { layout } from './layout'
import type { Line, Node } from './layout'
import { blocks } from './markdown'

const PANE = 'markdown-preview'
const TOOL = 'mcp__markdown-preview__show'
const COMMAND = 'markdown-preview'
const PAD = 2 // the pane's side gutter
const READ_MAX = 110 // reading width cap, columns
const TEXT_MAX = 60_000 // characters drawn; the drawing has a bound of its own
const CODE_MAX = 10_000 // characters of one code block
const POLL_MS = 1500
const URL_WAIT = 5000 // how long the show tool waits for the external command's URL
const ACCENT = '#4e9af1'
const LIT = '#9cc8ff'
const WASH = '#1f3a5f'

const doc = atom({ plugin: 'markdown-preview', key: 'doc' } as const, null as PreviewDoc | null, { shape: 'doc-1' })
const open = atom({ plugin: 'markdown-preview', key: 'open' } as const, [] as number[], { shape: 'open-1' })
const ext = atom({ plugin: 'markdown-preview', key: 'ext' } as const, null as External | null, { shape: 'ext-1' })

// The external command's child: the module's own, so a reload drops it, and the
// engine ends the child's tree on a reload, an unload and the session's exit.
let child: Child | undefined

/** Ends the external command, if one runs, and its whole tree. */
const stopExternal = async ($: EngineInterface) => {
  const token = child
  child = undefined
  if (token) await $.process.close({ token }).catch(() => {})
  await update($, ext, () => null)
}

/** The first URL the external command printed, waiting a few seconds for it; undefined if none came. */
const firstUrl = async ($: EngineInterface) => {
  for (let i = 0; i < URL_WAIT / 250; i++) {
    const now = await read($, ext)
    if (!now) return undefined
    if (now.url) return now.url
    await $.clock.sleep(250)
  }
  return undefined
}

/** Starts the configured command for `path`, replacing one already running. */
const startExternal = async ($: EngineInterface, argv: readonly string[], path: string) => {
  await stopExternal($)
  const { token } = await $.process.open({ argv: argv.map(a => a.replaceAll('{path}', path)) })
  child = token
  await update($, ext, () => ({ path }))
  // Drain what it writes, so a full pipe never stalls it, and keep the first URL.
  void (async () => {
    let seen = ''
    for (;;) {
      const piece = await $.process.read({ token })
      if ('exit' in piece) break
      if (!('text' in piece)) continue
      seen = (seen + piece.text).slice(-4096)
      const url = /https?:\/\/[^\s"'<>]+/.exec(seen)?.[0]
      if (url) await update($, ext, now => (now && !now.url ? { ...now, url } : now))
    }
  })()
    .catch(() => {})
    .finally(() => {
      if (child === token) {
        child = undefined
        void update($, ext, () => null).catch(() => {})
      }
    })
}

const DESCRIPTION = [
  'Shows a Markdown file rendered in a pane beside the chat, for the person to read.',
  'Use it when they ask to see, show, open or preview a .md file, or to review a draft (an issue or pull request body) you wrote to a file.',
  'The pane follows later changes to the file by itself, whoever makes them.',
].join(' ')

const nameOf = (path: string) => path.split('/').pop() || path
const isAbsolute = (path: string) => path.startsWith('/')

const resolve = async ($: EngineInterface, asked: string) => {
  const path = isAbsolute(asked) ? asked : `${await $.session.cwd()}/${asked}`
  return (await $.fs.stat(path, { resolve: true }).catch(() => null))?.realPath ?? path
}

/** Reads the file into the pane's state; a file that cannot be read is shown as that, not thrown. */
const load = async ($: EngineInterface, path: string): Promise<PreviewDoc> => {
  let next: PreviewDoc
  try {
    const { mtimeMs } = await $.fs.stat(path)
    next = { path, text: await $.fs.read(path), mtime: mtimeMs }
  } catch (error) {
    next = { path, text: '', mtime: 0, error: error instanceof Error ? error.message : String(error) }
  }
  const before = await read($, doc)
  if (before?.path !== path) await update($, open, () => [])
  await update($, doc, () => next)
  return next
}

// The module's own timer: lost on a reload, set again by session.start.
let poll: { cancel: () => void } | undefined
const watch = ($: EngineInterface) => {
  poll?.cancel()
  poll = $.clock.every(POLL_MS, () => {
    void (async () => {
      const now = await read($, doc)
      if (!now) return
      const mtime = await $.fs.stat(now.path).then(s => s.mtimeMs, () => 0)
      if (mtime !== now.mtime) await load($, now.path)
    })().catch(() => {})
  })
}

const show = async ($: EngineInterface, asked: string) => {
  const file = await load($, await resolve($, asked))
  const opened = await $.ui.open({ id: PANE, title: nameOf(file.path) })
  watch($)
  return { file, isPlaced: opened.isPlaced }
}

// A path in a prompt: no spaces, quotes or brackets, ending in .md or .markdown.
const MD_IN_PROMPT = /(?:^|[^A-Za-z0-9_./~+@-])([A-Za-z0-9_./~+@-]+\.(?:md|markdown))(?![A-Za-z0-9_])/gi

/** The first Markdown file the prompt names that exists, as a full path. */
const named = async ($: EngineInterface, text: string) => {
  for (const [, asked] of text.matchAll(MD_IN_PROMPT)) {
    if (!asked || asked.startsWith('~')) continue
    const path = await resolve($, asked)
    const stat = await $.fs.stat(path).catch(() => null)
    if (stat?.kind === 'file') return path
  }
  return undefined
}

/** Reloads the pane when `filePath` is the file it shows. */
const follow = async ($: EngineInterface, filePath: string) => {
  try {
    const now = await read($, doc)
    if (now && (await resolve($, filePath)) === now.path) await load($, now.path)
  } catch {}
}

export const register: Register = (on, options) => {
  const config = (options ?? {}) as { externalCommand?: unknown; externalLabel?: unknown }
  const argv = Array.isArray(config.externalCommand) ? config.externalCommand.filter((a): a is string => typeof a === 'string' && a !== '') : []
  const label = typeof config.externalLabel === 'string' && config.externalLabel ? config.externalLabel : 'External'

  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'show',
      description: DESCRIPTION,
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'The Markdown file, absolute or relative to the working directory.' },
          external: {
            type: 'boolean',
            description: 'Also run the external viewer set for the pane (a browser preview, say) on the file, as its button does. Only when the person asks for that viewer. The close tool stops it.',
          },
        },
        required: ['path'],
      },
    })
    await $.tool.register({
      name: 'close',
      description: 'Closes the Markdown preview pane, and stops the external command it started, if any. Use it once a draft shown with the show tool is approved or dropped.',
      inputSchema: { type: 'object', properties: {} },
    })
    await $.command.register({ name: COMMAND, description: 'Render a Markdown file in a pane beside the chat: /markdown-preview <path>' })
    // A reload ended the child the last module held; say so to the pane.
    await update($, ext, () => null)
    if (await read($, doc)) watch($)
    return next(e)
  })

  on('tool.call', { tool: 'mcp__markdown-preview__close' }, async $ => {
    const running = child !== undefined
    await stopExternal($)
    await $.ui.close({ id: PANE }).catch(() => {})
    return { result: running ? 'Closed the preview pane and stopped its external command.' : 'Closed the preview pane.' }
  })

  on('tool.call', { tool: TOOL }, async ($, e) => {
    const { path, external } = e as unknown as { path?: unknown; external?: unknown }
    if (typeof path !== 'string' || path === '') return { deny: 'path must name a file.' }
    if (external === true && !argv.length) return { deny: 'No external viewer is set: the externalCommand option is empty.' }
    const { file, isPlaced } = await show($, path)
    if (file.error !== undefined) return { deny: `${path} could not be read: ${file.error}` }
    let started = ''
    if (external === true) {
      await startExternal($, argv, file.path)
      const url = await firstUrl($)
      started = url ? ` ${label} is running at ${url}.` : ` ${label} is running.`
    }
    // The row's Open button reads the path back from the parentheses at the end.
    return {
      result: isPlaced
        ? `${nameOf(file.path)} is open in the preview pane.${started} (${file.path})`
        : `${nameOf(file.path)} is ready, but the terminal is too narrow for the pane to open by itself; the person can press the Open button under this row.${started} (${file.path})`,
    }
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const asked = e.args.trim()
    if (!asked) {
      const now = await read($, doc)
      if (!now) return { text: `Usage: /${COMMAND} <file.md>` }
      await $.ui.open({ id: PANE, title: nameOf(now.path) })
      return { text: `Showing ${now.path}` }
    }
    const { file } = await show($, asked)
    return { text: file.error === undefined ? `Showing ${file.path}` : `${asked} could not be read: ${file.error}` }
  })

  // An edit by Claude shows at once, without waiting for the poll.
  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const ran = await next(e)
    if (!ran.isError) await follow($, e.file_path)
    return ran
  })
  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const ran = await next(e)
    if (!ran.isError) await follow($, e.file_path)
    return ran
  })

  // Claude's own open waits undrawn on a terminal under 144 columns, as nobody asked
  // for it; an open answering the person's prompt shows at any width. So a prompt
  // naming a Markdown file opens it here, before the model gets to the tool.
  on('prompt.submit', async ($, e, next) => {
    if (!e.command && !e.isMeta) {
      try {
        const path = await named($, e.text)
        if (path) await show($, path)
      } catch {}
    }
    return next(e)
  })

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE) {
      poll?.cancel()
      poll = undefined
      // The external command lives as long as the pane.
      await stopExternal($)
    }
    return next(e)
  })

  // The show tool's row says where the file is and keeps a button that opens it again.
  on('ui.render', { component: 'ToolResult', props: { tool: TOOL } }, async ($, e, next) => {
    const path = typeof e.props.output === 'string' ? /\(([^()]+)\)$/.exec(e.props.output)?.[1] : undefined
    if (path === undefined || e.props.isErrored || e.surface !== 'terminal') return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    // The press returns the open, so the engine counts it as the person's ask and
    // places the pane at any width; an open left running after the press is unasked.
    return (
      <Box flexDirection="column">
        <Text dimColor>{`  ${nameOf(path)} is in the preview pane.`}</Text>
        <Box key={`frame-${e.requestId}`} alignSelf="flex-start" marginLeft={2} paddingX={1} borderStyle="round" borderColor={ACCENT} hover={{ borderColor: LIT, backgroundColor: WASH }}>
          <Button
            key={`open-${e.requestId}`}
            plain
            variant="primary"
            label={`▶ Open ${nameOf(path)} in the pane`}
            hover={{ bold: true, underline: true }}
            onPress={() => show($, path)}
          />
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Link, Code, Button } = $.ui.resolve(e)
    const file = await read($, doc)
    const opened = new Set(await read($, open))
    const running = await read($, ext)
    const w = Math.min(Math.max(20, e.props.bodyColumns - 2 * PAD), READ_MAX)

    const spans = (line: Line) =>
      line.length === 0
        ? ' '
        : line.map(s => {
            const text = (
              <Text bold={s.bold} italic={s.italic} underline={s.underline} strikethrough={s.strike} color={s.color} dimColor={s.dim}>
                {s.text}
              </Text>
            )
            return s.href ? <Link href={s.href}>{text}</Link> : text
          })
    const row = (line: Line) => <Text wrap="truncate-end">{spans(line)}</Text>
    const toggle = (id: number) => update($, open, ids => (ids.includes(id) ? ids.filter(i => i !== id) : [...ids, id]))

    const draw = (node: Node) => {
      switch (node.kind) {
        case 'lines':
          return <Box flexDirection="column">{node.lines.map(row)}</Box>
        case 'frame':
          return (
            <Box flexDirection="column" borderStyle="round" borderColor={node.color} borderDimColor={!node.color} paddingX={1}>
              {node.lines.map(row)}
            </Box>
          )
        case 'code':
          return (
            <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
              {node.lang ? <Text dimColor>{node.lang}</Text> : null}
              <Code source={node.source.slice(0, CODE_MAX) || ' '} language={node.lang || undefined} />
            </Box>
          )
        case 'fold':
          return (
            <Box flexDirection="column">
              <Button key={`fold:${node.id}`} plain onPress={() => toggle(node.id)}>
                {spans(node.head)}
              </Button>
              {node.isOpen ? node.lines.map(row) : null}
            </Box>
          )
      }
    }

    if (!file) return <Text dimColor>No file open. Ask Claude to show a Markdown file, or run /{COMMAND} &lt;path&gt;.</Text>

    const text = file.text.length > TEXT_MAX ? `${file.text.slice(0, TEXT_MAX)}\n\n_…cut at ${TEXT_MAX} characters_` : file.text
    const all = blocks(text)
    const nodes = layout(all, w, opened)
    const crumbs = file.path.split('/').filter(Boolean)
    const name = crumbs.pop() ?? file.path
    const words = file.text.split(/\s+/).filter(Boolean).length
    const tables = all.filter(b => b.kind === 'table').length
    const stats = [`${file.text.split('\n').length} lines`, `${words} words`, tables ? `${tables} tables` : ''].filter(Boolean).join('  ·  ')
    const folds = nodes.filter(n => n.kind === 'fold').map(n => (n.kind === 'fold' ? n.id : -1))
    // Above the prompt the engine keeps a pane a third tall at most; the whole window is
    // the way to more, and a press is an ask, so it seats at any width. Esc comes back.
    const canFill = e.props.placement === 'inline'
    // Full is left by Esc too; an asked open with no placement seats the pane as before.
    const isFull = e.props.placement === 'full'
    // A button draws as `[ label ]`; the key hint goes when it would not fit beside them.
    const extLabel = argv.length ? (running ? `■ Stop ${label}` : `↗ ${label}`) : ''
    const labels = ['↑ Top', folds.length ? '▸ Comments' : '', '↻ Reload', extLabel, canFill ? '⤢ Full' : isFull ? '⤡ Back' : ''].filter(Boolean)
    // Too wide for the pane (a dock is often 45 columns), the buttons keep their glyph alone.
    const isShort = labels.reduce((sum, text) => sum + text.length + 5, 0) - 1 > w
    const glyphOr = (text: string) => (isShort ? text.split(' ')[0] ?? text : text)
    const buttonsWidth = labels.reduce((sum, text) => sum + glyphOr(text).length + 5, 0)
    const hint = ['u top', folds.length ? 'c comments' : '', canFill ? 'f full' : isFull ? 'f back' : '', 'r reload', argv.length ? 'o ' + label.toLowerCase() : ''].filter(Boolean).join(' · ')
    const buttons = (
      <Box flexDirection="row" columnGap={1}>
        <Button key="top" label={glyphOr('↑ Top')} hotkey="u" onPress={() => $.ui.scroll({ to: 'start', in: PANE }).catch(() => {})} />
        {folds.length ? (
          <Button
            key="comments"
            label={glyphOr('▸ Comments')}
            hotkey="c"
            onPress={() => update($, open, ids => (folds.every(id => ids.includes(id)) ? [] : folds))}
          />
        ) : null}
        <Button key="reload" label={glyphOr('↻ Reload')} hotkey="r" onPress={() => load($, file.path)} />
        {argv.length ? (
          <Button
            key="external"
            label={glyphOr(extLabel)}
            hotkey="o"
            onPress={() => (running ? stopExternal($) : startExternal($, argv, file.path)).catch(err => $.ui.toast(`${label}: ${err instanceof Error ? err.message : String(err)}`))}
          />
        ) : null}
        {canFill ? (
          <Button
            key="full"
            label={glyphOr('⤢ Full')}
            hotkey="f"
            onPress={() => $.ui.open({ id: PANE, title: nameOf(file.path), placement: 'full' }).catch(() => {})}
          />
        ) : null}
        {isFull ? (
          <Button
            key="back"
            label={glyphOr('⤡ Back')}
            hotkey="f"
            onPress={() => $.ui.open({ id: PANE, title: nameOf(file.path) }).catch(() => {})}
          />
        ) : null}
      </Box>
    )

    return (
      <Box flexDirection="column" paddingX={PAD}>
        <Box overflowY="scroll" flexDirection="column">
          <Box flexDirection="row">
            <Text dimColor wrap="truncate-start">{`${crumbs.slice(-2).join(' / ')} / `}</Text>
            <Text bold color="cyan">{name}</Text>
          </Box>
          <Text dimColor wrap="truncate-end">{stats}</Text>
          <Text dimColor>{'─'.repeat(w)}</Text>
          <Box flexDirection="column" rowGap={1} marginTop={1} width={w}>
            {file.error !== undefined ? <Text color="error">{`Could not read the file: ${file.error}`}</Text> : nodes.map(draw)}
          </Box>
        </Box>
        <Text dimColor>{'─'.repeat(w)}</Text>
        {running ? (
          <Text dimColor wrap="truncate-end">
            {`${label} running`}
            {running.url ? <Text>{'  '}<Link href={running.url}>{running.url}</Link></Text> : null}
          </Text>
        ) : null}
        <Box flexDirection="row" justifyContent="space-between" width={w}>
          {buttons}
          {buttonsWidth + hint.length + 2 <= w ? <Text dimColor>{hint}</Text> : null}
        </Box>
      </Box>
    )
  })
}

