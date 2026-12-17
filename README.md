# claude-markdown-preview

A Claude Code mod that renders a Markdown file in a pane beside the chat and follows its edits, whoever makes them.

It is for reading a draft without leaving the terminal: an issue or pull request body Claude wrote to a file, a plan, a report. Nothing opens in a browser and no port is served, so it works the same when Claude Code runs on a remote host.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://gazo.dev/assets/14333d09-9786-421e-99f8-c02d53733aaf.png">
  <source media="(prefers-color-scheme: light)" srcset="https://gazo.dev/assets/a0a1b324-b59a-413f-8750-11dd18827023.png">
  <img src="https://gazo.dev/assets/a0a1b324-b59a-413f-8750-11dd18827023.png" alt="Claude Code with the preview pane beside the chat, and above the prompt on a narrower terminal">
</picture>

## Install

```sh
claude plugin marketplace add babarot/claude-markdown-preview
claude plugin install markdown-preview@claude-markdown-preview
```

Then start a new session, or run `/reload-plugins` in one.

It needs a Claude Code version with mods (TypeScript plugin hooks), in the terminal. Tested with Claude Code 2.1.345 on macOS.

## Opening a file

- Name the file in a prompt: "open preview.md". The pane opens as the prompt is sent, before Claude answers.
- Ask Claude to show a file it wrote. Claude calls the `mcp__markdown-preview__show` tool.
- Run `/markdown-preview <path>`. With no path it opens the pane on the last file again.

From 110 columns the pane docks beside the chat in the fullscreen layout; below that it sits above the prompt, a third of the terminal tall at most, as Claude Code allows. `⤢ Full` (`f`) there gives it the whole window, and `⤡ Back` (`f` again) or Esc brings it back.

Claude Code shows a pane Claude opened on its own only from 144 columns (110 for a pane opened by hand before). On a narrower terminal the show tool's row keeps an `Open` button; a prompt that names the file, or the command, opens it at any width.

The file is checked every 1.5 seconds and redrawn when it changes, so an edit in your own editor shows too. An edit by Claude's Write or Edit tools shows at once.

## Closing it, and another viewer

Claude closes the pane with the `mcp__markdown-preview__close` tool, for example once a draft it showed is approved.

The pane can also hand the file to a command of your choice, such as a browser preview, under a button of its own (`o`). Set it in `/config`, or in `settings.json`:

```json
{
  "pluginConfigs": {
    "markdown-preview": {
      "options": {
        "externalCommand": ["gh", "markdown-preview", "{path}"],
        "externalLabel": "Browser"
      }
    }
  }
}
```

`externalCommand` is the command and its arguments, run without a shell, `{path}` standing for the file shown. A second press stops it. Claude starts it too when you ask for that viewer, through the show tool's `external` argument. The command runs as long as the pane is open: closing the pane, by hand or with the close tool, and leaving the session stop it, with every process it started. Its first URL is shown above the buttons.

## How it draws

The look follows [abonckus/claude-code-file-preview](https://github.com/abonckus/claude-code-file-preview). Parsing is [marked](https://github.com/markedjs/marked)'s lexer, bundled in `hooks/vendor/`; the drawing is the mod's own, not Claude Code's Markdown renderer, so these can differ from a reply:

- Lists: `•`, `◦` and `▪` by level, two columns deeper each level; numbers and bullets dim; tasks as `☑` and `☐`, a finished one dim.
- HTML comments on lines of their own fold to their first line (`▸ title  N lines`). Click one, or press `c` for all of them, to show the rest under a `┆` gutter. A comment inside a paragraph stays where it is, dim.
- Text wraps at display width, a wide character counting as two columns, and a closing mark such as `。` or `、` never starts a line.
- Table columns are sized by display width; a table wider than the pane wraps inside its cells.
- `> [!NOTE]` and the other GitHub alerts draw as framed boxes; `---` as a rule; `~~text~~` struck through.
- Code blocks use Claude Code's own highlighter.

## Limits

- On a narrow pane the buttons keep their glyph alone.
- Images draw as `[image: alt]`. HTML other than comments and `<br>` (such as `<details>`) shows as its source, dim.
- Footnotes are not rendered.
- A file over 60,000 characters is cut.

## Develop

```sh
git clone https://github.com/babarot/claude-markdown-preview
cd claude-markdown-preview
claude --plugin-dir "$PWD"
claude plugin validate .
claude plugin test .
```

- [hooks/markdown.ts](./hooks/markdown.ts) turns marked's tokens into blocks
- [hooks/layout.ts](./hooks/layout.ts) lays the blocks out in terminal columns
- [hooks/register.tsx](./hooks/register.tsx) wires the tool, the command and the pane

The editor types live in `.claude-plugin/types/`. Claude Code generates them when it loads the mod, and they are not committed.

## License

MIT. marked, and the parts that follow the two mods above, are under their own MIT licenses; see [LICENSE](./LICENSE).
