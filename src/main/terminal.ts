// Lilith's terminal: shell commands she runs (always with your OK) and ones you type yourself,
// with their output streamed live to the terminal screen.

import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import type { TerminalEntry, TerminalRunner } from '@shared/types'
import { cleanEnv } from './mac/vscode'

/** Output kept per command, for the screen (the start is dropped beyond this). */
const MAX_KEPT = 200_000
/** Output she gets back from a command (head and tail beyond this). */
const MAX_FOR_HER = 16_000
const MAX_ENTRIES = 60
const DEFAULT_TIMEOUT_MS = 120_000
const MAX_TIMEOUT_MS = 600_000

// Colour codes and other terminal escapes, which the screen doesn't render.
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>]/g

export type TerminalEvent =
  | { type: 'terminal-start'; entry: TerminalEntry }
  | { type: 'terminal-output'; id: string; text: string }
  | { type: 'terminal-end'; id: string; exitCode: number | null; endedAt: number; note?: string }
  | { type: 'terminal-clear' }

export interface CommandResult {
  exitCode: number | null
  output: string
  /** Why it ended early, if it did (timeout, stopped). */
  note?: string
}

/** Environment for commands: your normal PATH, no colours or pagers, and none of Lilith's secrets. */
function commandEnv(): NodeJS.ProcessEnv {
  const env = cleanEnv()
  for (const key of Object.keys(env)) if (/^(LILITH_|ANTHROPIC_|CLAUDE_)/.test(key)) delete env[key]
  return { ...env, TERM: 'dumb', NO_COLOR: '1', CLICOLOR: '0', PAGER: 'cat', GIT_PAGER: 'cat', GIT_TERMINAL_PROMPT: '0' }
}

/** "~/code/garden-planner" for display. */
export function shortPath(path: string): string {
  const home = homedir()
  return path === home ? '~' : path.startsWith(home + '/') ? '~' + path.slice(home.length) : path
}

const HEAD = 2_000

/** What she sees of long output: the start and the end. `total` is everything it printed. */
function forHer(output: string, head = output.slice(0, HEAD), total = output.length): string {
  if (total <= MAX_FOR_HER) return output
  const tail = output.slice(-(MAX_FOR_HER - HEAD))
  return `${head.slice(0, HEAD)}\n[… ${total - MAX_FOR_HER} characters left out …]\n${tail}`
}

class Terminal {
  private entries: TerminalEntry[] = []
  private procs = new Map<string, { child: ChildProcess; note?: string }>()
  /** Commands you ran since she last heard about them. */
  private unseen: string[] = []
  private listener: (event: TerminalEvent) => void = () => undefined

  onEvent(listener: (event: TerminalEvent) => void): void {
    this.listener = listener
  }

  list(): TerminalEntry[] {
    return this.entries
  }

  get running(): boolean {
    return this.procs.size > 0
  }

  run(command: string, cwd: string, by: TerminalRunner, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<CommandResult> {
    const entry: TerminalEntry = { id: randomUUID(), command, cwd, cwdLabel: shortPath(cwd), by, startedAt: Date.now(), output: '', exitCode: null, running: true }
    this.entries = [...this.entries, entry].slice(-MAX_ENTRIES)
    this.listener({ type: 'terminal-start', entry: { ...entry } })

    const child = spawn('/bin/zsh', ['-l', '-c', command], { cwd, env: commandEnv(), stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    const proc: { child: ChildProcess; note?: string } = { child }
    this.procs.set(entry.id, proc)

    // Send output to the screen in small batches, not per chunk.
    let pending = ''
    let timer: NodeJS.Timeout | null = null
    // The very start, kept even when the screen drops old output.
    let head = ''
    let total = 0
    const flush = () => {
      timer = null
      if (!pending) return
      this.listener({ type: 'terminal-output', id: entry.id, text: pending })
      pending = ''
    }
    const onData = (buf: Buffer) => {
      const text = buf.toString('utf8').replace(ANSI, '').replace(/\r\n/g, '\n')
      if (head.length < HEAD) head += text.slice(0, HEAD - head.length)
      total += text.length
      entry.output = (entry.output + text).slice(-MAX_KEPT)
      pending += text
      if (!timer) timer = setTimeout(flush, 60)
    }
    child.stdout!.on('data', onData)
    child.stderr!.on('data', onData)

    const limit = setTimeout(() => this.kill(entry.id, `Stopped after ${Math.round(Math.min(timeoutMs, MAX_TIMEOUT_MS) / 1000)} second${Math.round(timeoutMs / 1000) === 1 ? '' : 's'}.`), Math.min(timeoutMs, MAX_TIMEOUT_MS))

    return new Promise((resolve) => {
      const finish = (exitCode: number | null, error?: string) => {
        if (!entry.running) return
        clearTimeout(limit)
        if (timer) clearTimeout(timer)
        flush()
        this.procs.delete(entry.id)
        entry.running = false
        entry.exitCode = exitCode
        entry.endedAt = Date.now()
        entry.note = error ?? proc.note
        this.listener({ type: 'terminal-end', id: entry.id, exitCode, endedAt: entry.endedAt, note: entry.note })
        if (by === 'you') this.unseen = [...this.unseen, entry.id].slice(-5)
        resolve({ exitCode, output: forHer(entry.output, head, total), note: entry.note })
      }
      child.on('error', (err) => finish(null, err.message))
      child.on('close', (code) => finish(code))
    })
  }

  /** Stops a running command (and everything it started). */
  kill(id: string, note = 'Stopped.'): void {
    const proc = this.procs.get(id)
    if (!proc?.child.pid) return
    proc.note = note
    const group = -proc.child.pid
    try {
      process.kill(group, 'SIGTERM')
    } catch {
      return
    }
    setTimeout(() => {
      try {
        if (this.procs.has(id)) process.kill(group, 'SIGKILL')
      } catch {
        // Already gone.
      }
    }, 2_000)
  }

  /** Stops every running command, or only hers. */
  killAll(by?: TerminalRunner, note?: string): void {
    for (const entry of this.entries) if (entry.running && (!by || entry.by === by)) this.kill(entry.id, note)
  }

  clear(): void {
    this.entries = this.entries.filter((e) => e.running)
    this.unseen = []
    this.listener({ type: 'terminal-clear' })
  }

  /** Commands you ran since she last looked, for her context: one line each. */
  takeUnseen(): string[] {
    const lines = this.unseen
      .map((id) => this.entries.find((e) => e.id === id))
      .filter((e): e is TerminalEntry => !!e)
      .map((e) => `\`${e.command}\` in ${e.cwdLabel}${e.exitCode === null ? '' : `, exit code ${e.exitCode}`}`)
    this.unseen = []
    return lines
  }

  /** The last few commands with their output, for her read_terminal tool. */
  recent(count = 3): string {
    const last = this.entries.slice(-Math.max(1, Math.min(10, count)))
    if (!last.length) return 'The terminal is empty.'
    return last
      .map((e) => {
        const who = e.by === 'you' ? 'your person ran' : 'you ran'
        const state = e.running ? 'still running' : `exit code ${e.exitCode ?? 'none'}${e.note ? `, ${e.note}` : ''}`
        return `$ ${e.command}   (${who} this in ${e.cwdLabel}, ${state})\n${forHer(e.output).trimEnd() || '(no output)'}`
      })
      .join('\n\n')
  }

  /** Where commands run: the project you're working on, or your home folder. */
  static where(projectPath: string | undefined): string {
    return projectPath ?? homedir()
  }
}

export const terminal = new Terminal()
export const commandFolder = Terminal.where
