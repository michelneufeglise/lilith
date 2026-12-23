import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { TerminalEntry } from '@shared/types'

interface Props {
  entries: TerminalEntry[]
  /** Where commands you type will run, e.g. ~/code/garden-planner. */
  where: string
  onRun: (command: string) => void
  onKill: (id: string) => void
  onClear: () => void
  onClose: () => void
  /** Put the keyboard in the command line (when you opened it, not when her command did). */
  focus: boolean
}

function state(e: TerminalEntry): { text: string; tone: '' | 'ok' | 'bad' } {
  if (e.running) return { text: 'running', tone: '' }
  if (e.note) return { text: e.note.replace(/\.$/, '').toLowerCase(), tone: 'bad' }
  if (e.exitCode === 0) return { text: secs(e), tone: 'ok' }
  return { text: `exit ${e.exitCode ?? '?'} · ${secs(e)}`, tone: 'bad' }
}

function secs(e: TerminalEntry): string {
  const ms = (e.endedAt ?? Date.now()) - e.startedAt
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`
}

/** The terminal screen: every command she ran (after your OK) and the ones you typed, with live output. */
export function TerminalPanel({ entries, where, onRun, onKill, onClear, onClose, focus }: Props) {
  const [command, setCommand] = useState('')
  const [back, setBack] = useState(-1)
  const screen = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  const mine = entries.filter((e) => e.by === 'you').map((e) => e.command)

  // Follow the output while you're at the bottom; stay put if you scrolled up to read.
  useLayoutEffect(() => {
    const el = screen.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  }, [entries])
  useEffect(() => {
    const el = screen.current
    if (el) el.scrollTop = el.scrollHeight
  }, [])

  const run = () => {
    const text = command.trim()
    if (!text) return
    onRun(text)
    setCommand('')
    setBack(-1)
    pinned.current = true
  }

  // Up and down step through the commands you typed before.
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      run()
    } else if (e.key === 'ArrowUp' && mine.length) {
      e.preventDefault()
      const i = back < 0 ? mine.length - 1 : Math.max(0, back - 1)
      setBack(i)
      setCommand(mine[i])
    } else if (e.key === 'ArrowDown' && back >= 0) {
      e.preventDefault()
      const i = back + 1
      setBack(i >= mine.length ? -1 : i)
      setCommand(i >= mine.length ? '' : mine[i])
    } else if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
    }
  }

  return (
    <section className="terminal" aria-label="Terminal">
      <header className="terminal-head">
        <h2>Terminal</h2>
        <span className="terminal-where" title="Where commands run">
          {where}
        </span>
        <button className="terminal-action" onClick={onClear} disabled={!entries.some((e) => !e.running)}>
          Clear
        </button>
        <button className="terminal-action" onClick={onClose} aria-label="Close the terminal">
          Close
        </button>
      </header>
      <div
        className="terminal-screen"
        ref={screen}
        onScroll={(e) => {
          const el = e.currentTarget
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
        }}
        role="log"
        aria-live="polite"
      >
        {entries.length === 0 && <p className="terminal-empty">Commands Lilith runs appear here as they run. You can type your own below.</p>}
        {entries.map((e) => {
          const s = state(e)
          return (
            <article key={e.id} className={`terminal-entry by-${e.by}`}>
              <div className="terminal-command">
                <span className="terminal-prompt" aria-hidden="true">
                  $
                </span>
                <code>{e.command}</code>
                <span className="terminal-meta">
                  <span className="terminal-by">{e.by === 'you' ? 'you' : 'Lilith'}</span>
                  <span className={`terminal-state ${s.tone}`}>{s.text}</span>
                  {e.running && (
                    <button className="terminal-stop" onClick={() => onKill(e.id)}>
                      Stop
                    </button>
                  )}
                </span>
              </div>
              {e.output && <pre className="terminal-output">{e.output}</pre>}
              {e.cwdLabel !== where && <p className="terminal-cwd">in {e.cwdLabel}</p>}
            </article>
          )
        })}
      </div>
      <label className="terminal-input">
        <span className="terminal-prompt" aria-hidden="true">
          $
        </span>
        <input
          value={command}
          onChange={(e) => {
            setCommand(e.target.value)
            setBack(-1)
          }}
          onKeyDown={onKey}
          placeholder="Type a command and press Return"
          aria-label="Command"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoFocus={focus}
        />
      </label>
    </section>
  )
}
