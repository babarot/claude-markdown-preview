export type External = {
  /** The file the external command was started for. */
  path: string
  /** The first URL the command printed, when it printed one. */
  url?: string
}

export type PreviewDoc = {
  /** The file shown, resolved. */
  path: string
  /** Its text as last read; empty when it could not be read. */
  text: string
  /** Its modification time when read, to notice a change. */
  mtime: number
  /** Why it could not be read, when it could not. */
  error?: string
}

declare module 'claude-code' {
  interface PluginState {
    'markdown-preview': {
      /** The file the pane shows; null before one is opened. */
      doc: Shaped<PreviewDoc | null>
      /** The comments shown open, by block index; cleared when another file opens. */
      open: Shaped<number[]>
      /** The external command running for the pane; null when none runs. */
      ext: Shaped<External | null>
    }
  }
}
