import { useCallback, useEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react'
import type { AppStatus, ApprovalRequest, Attachment, ChatMessage, Mood, TerminalEntry, ToolActivity, VoiceState } from '@shared/types'
import { bridge, isPreview } from './bridge'
import { ApprovalPrompt } from './components/ApprovalPrompt'
import { Composer } from './components/Composer'
import { MoonMeter } from './components/MoonMeter'
import { ProjectsMenu } from './components/ProjectsMenu'
import { SettingsPanel } from './components/SettingsPanel'
import { SetupGuide } from './components/SetupGuide'
import { SetupWizard } from './components/SetupWizard'
import { TerminalPanel } from './components/TerminalPanel'
import { Stage } from './components/Stage'
import { Transcript } from './components/Transcript'
import type { Activity } from './stage/moods'
import { VoiceHost } from './voiceHost'

const cleanError = (m: string) => m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/**
 * The conversation: her drawing, what you said to each other, and the box to talk to her.
 * It is both the conversation window and, with `panel`, her side panel docked to the right
 * of the screen. Her voice lives in the panel; the window shows it and sends it commands.
 */
export function App({ panel = false }: { panel?: boolean }) {
  const [status, setStatus] = useState<AppStatus | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [live, setLive] = useState<{ id: string; text: string; tools: ToolActivity[] } | null>(null)
  const [mood, setMood] = useState<Mood>('neutral')
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([])
  const [error, setError] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [typing, setTyping] = useState(false)
  const [pulse, setPulse] = useState(0)
  const [avatarVersion, setAvatarVersion] = useState(0)
  const [voice, setVoice] = useState<VoiceState>({ listen: 'off', heard: '', speaking: false, notice: null })
  const [files, setFiles] = useState<Attachment[]>([])
  const [dragging, setDragging] = useState(false)
  const [terminalEntries, setTerminalEntries] = useState<TerminalEntry[]>([])
  /** Open, and who opened it: you (the command line takes the keyboard) or her command (it doesn't). */
  const [terminalOpen, setTerminalOpen] = useState<false | 'you' | 'lilith'>(false)
  const liveRef = useRef(live)
  liveRef.current = live
  const hostRef = useRef<VoiceHost | null>(null)

  useEffect(() => {
    void bridge.getStatus().then(setStatus)
    void bridge.getVoiceState().then(setVoice)
    void bridge.getTerminal().then(setTerminalEntries)
    void bridge.getHistory().then((h) => {
      setMessages(h)
      const last = [...h].reverse().find((m) => m.role === 'lilith')
      if (last?.mood) setMood(last.mood)
    })
    return bridge.onEvent((event) => {
      switch (event.type) {
        case 'status':
          setStatus(event.status)
          break
        case 'history':
          setMessages(event.messages)
          setLive(null)
          break
        case 'user-message':
          setError(null)
          setMessages((m) => (m.some((x) => x.id === event.message.id) ? m : [...m, event.message]))
          break
        case 'turn-start':
          setLive({ id: event.messageId, text: '', tools: [] })
          setMood('thinking')
          break
        case 'text-delta':
          setLive((l) => (l && l.id === event.messageId ? { ...l, text: event.text } : l))
          setPulse((p) => p + 1)
          break
        case 'tool':
          setLive((l) => {
            if (!l) return l
            const others = l.tools.filter((t) => t.id !== event.activity.id)
            const existing = l.tools.find((t) => t.id === event.activity.id)
            return { ...l, tools: existing ? l.tools.map((t) => (t.id === event.activity.id ? event.activity : t)) : [...others, event.activity] }
          })
          break
        case 'turn-end':
          setLive(null)
          setMood(event.mood)
          if (event.text) setMessages((m) => [...m, { id: event.messageId, role: 'lilith', text: event.text, mood: event.mood, at: Date.now(), stopped: event.stopped, model: event.model }])
          setApprovals([])
          break
        case 'approval':
          setApprovals((a) => [...a, event.request])
          setMood('curious')
          break
        case 'terminal-start':
          setTerminalEntries((list) => [...list.filter((e) => e.id !== event.entry.id), event.entry].slice(-60))
          if (event.entry.by === 'lilith') setTerminalOpen((o) => o || 'lilith')
          break
        case 'terminal-output':
          setTerminalEntries((list) => list.map((e) => (e.id === event.id ? { ...e, output: (e.output + event.text).slice(-200_000) } : e)))
          break
        case 'terminal-end':
          setTerminalEntries((list) => list.map((e) => (e.id === event.id ? { ...e, running: false, exitCode: event.exitCode, endedAt: event.endedAt, note: event.note } : e)))
          break
        case 'terminal-clear':
          setTerminalEntries((list) => list.filter((e) => e.running))
          break
        case 'error':
          setError(cleanError(event.message))
          break
        case 'voice-status':
          setStatus((s) => (s ? { ...s, voice: event.voice } : s))
          break
        case 'open-settings':
          setSettingsOpen(true)
          break
        case 'voice-state':
          setVoice(event.state)
          if (event.state.notice) setError(event.state.notice)
          break
      }
    })
  }, [])

  // Her voice runs in the panel (and in the browser design preview, which has no panel).
  useEffect(() => {
    if (!panel && !isPreview) return
    const host = new VoiceHost()
    hostRef.current = host
    const off = host.onChange(setVoice)
    return () => {
      off()
      host.dispose()
      hostRef.current = null
    }
  }, [panel])

  const send = useCallback(
    (text: string) => {
      setError(null)
      const paths = files.map((f) => f.path)
      setFiles([])
      bridge.send(text, paths).catch((err: unknown) => {
        setError(cleanError(err instanceof Error ? err.message : String(err)))
        setLive(null)
      })
    },
    [files]
  )

  const addFiles = useCallback((more: Attachment[]) => {
    setFiles((current) => [...current, ...more.filter((f) => !current.some((c) => c.path === f.path))])
  }, [])

  const attach = useCallback(() => {
    bridge.pickFiles().then(addFiles, (err: unknown) => setError(cleanError(err instanceof Error ? err.message : String(err))))
  }, [addFiles])

  // Drop files anywhere on her to attach them.
  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setDragging(true)
  }
  const onDrop = (e: DragEvent) => {
    if (!e.dataTransfer.files.length) return
    e.preventDefault()
    setDragging(false)
    const dropped = Array.from(e.dataTransfer.files)
      .map((file) => ({ name: file.name, path: bridge.filePath(file) }))
      .filter((f) => f.path)
    addFiles(dropped)
  }

  const toggleMic = useCallback(() => {
    if (!liveRef.current) void bridge.voiceCommand({ type: 'toggle' })
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void bridge.voiceCommand({ type: 'cancel' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const getLevel = useCallback(() => hostRef.current?.level() ?? 0, [])
  const getMicLevel = useCallback(() => (voice.listen === 'on' ? 0.25 + 0.15 * Math.sin(performance.now() / 180) : 0), [voice.listen])

  const answer = (allow: boolean) => {
    const [first, ...rest] = approvals
    if (!first) return
    setApprovals(rest)
    void bridge.answerApproval(first.id, allow)
  }

  const onAvatarError = useCallback((message: string) => setError(message), [])

  if (!status) return <div className="app loading" />

  const asleep = !status.canAnswer
  const { listen, heard, speaking } = voice
  const activity: Activity = asleep
    ? 'asleep'
    : listen === 'on' || listen === 'starting'
      ? 'listening'
      : live?.text || speaking
        ? 'speaking'
        : live || listen === 'finishing'
          ? 'thinking'
          : typing
            ? 'listening'
            : 'idle'
  const micDisabledReason =
    status.voice.stt === 'unavailable' ? (status.voice.sttError ?? "Listening isn't available on this Mac.") : live ? 'Lilith is answering. Wait for her, or press Stop.' : null
  const moodLabel = asleep ? 'asleep' : activity === 'thinking' ? 'thinking' : activity === 'listening' ? 'listening' : mood
  const shownMood = asleep ? 'neutral' : mood
  const terminalRunning = terminalEntries.some((e) => e.running)
  const activePath = status.projects.find((p) => p.id === status.activeProjectId)?.path
  const where = activePath ? activePath.replace(/^\/Users\/[^/]+/, '~') : '~'

  // Click her drawing to talk, or to stop her talking; right-click for the menu.
  const onPresenceClick = (e: MouseEvent) => {
    if (!panel || (e.target as HTMLElement).closest('.approval')) return
    if (asleep) return
    void bridge.voiceCommand({ type: speaking && listen === 'off' ? 'stop-speaking' : 'toggle' })
  }

  return (
    <div
      className={`app ${settingsOpen ? 'with-settings' : ''} ${dragging ? 'dragging' : ''}`}
      onDragOver={asleep ? undefined : onDragOver}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false)
      }}
      onDrop={asleep ? undefined : onDrop}
    >
      <header className="topbar">
        <h1 className="wordmark">Lilith</h1>
        <div className="topbar-right">
          {isPreview && <span className="preview-flag">Design preview</span>}
          <ProjectsMenu status={status} disabled={asleep} onStatus={setStatus} onError={(m) => setError(cleanError(m))} />
          <button
            className={`terminal-toggle ${terminalOpen ? 'on' : ''} ${terminalRunning ? 'busy' : ''}`}
            onClick={() => setTerminalOpen((o) => (o ? false : 'you'))}
            aria-pressed={!!terminalOpen}
            aria-label={terminalRunning ? 'Terminal (a command is running)' : 'Terminal'}
            title={terminalRunning ? 'Terminal: a command is running' : 'Terminal'}
            disabled={asleep}
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M4.5 6.5 8 10l-3.5 3.5M10 14h5.5" />
            </svg>
          </button>
          <MoonMeter spend={status.spend} />
          <button className="quiet-button" onClick={() => setSettingsOpen((o) => !o)} aria-expanded={settingsOpen}>
            Settings
          </button>
        </div>
      </header>

      <main
        className="presence"
        title={panel && !asleep ? (listen === 'on' ? 'Click her when you are done talking' : speaking ? 'Click to stop her talking' : 'Click to talk to Lilith') : undefined}
        onClick={onPresenceClick}
        onContextMenu={(e) => {
          if (!panel) return
          e.preventDefault()
          bridge.orbMenu()
        }}
      >
        <Stage mode={status.settings.avatarMode} mood={shownMood} activity={activity} pulse={pulse} avatarVersion={avatarVersion} onAvatarError={onAvatarError} getLevel={getLevel} />
        <p className="mood-label" aria-live="polite">
          {moodLabel}
        </p>
        {approvals[0] && <ApprovalPrompt request={approvals[0]} onAnswer={answer} />}
      </main>

      <section className="conversation" aria-label="Conversation">
        {asleep ? <SetupGuide onStatus={setStatus} onError={setError} /> : <Transcript messages={messages} live={live} thinking={!!live && !live.text} />}
        {terminalOpen && !asleep && (
          <TerminalPanel
            entries={terminalEntries}
            where={where}
            focus={terminalOpen === 'you'}
            onRun={(command) => void bridge.runCommand(command)}
            onKill={(id) => void bridge.killCommand(id)}
            onClear={() => void bridge.clearTerminal()}
            onClose={() => setTerminalOpen(false)}
          />
        )}
        {error && (
          <div className="error-line" role="alert">
            <p>{error}</p>
            <button className="quiet-button" onClick={() => setError(null)}>
              Dismiss
            </button>
          </div>
        )}
        <Composer
          busy={!!live}
          speaking={speaking}
          disabled={asleep}
          files={files}
          onAttach={attach}
          onRemoveFile={(path) => setFiles((f) => f.filter((x) => x.path !== path))}
          onSend={send}
          onStop={() => {
            void bridge.voiceCommand({ type: 'stop-speaking' })
            void bridge.interrupt()
          }}
          onTyping={setTyping}
          listen={listen}
          heard={heard}
          micDisabledReason={micDisabledReason}
          onMic={toggleMic}
          getMicLevel={getMicLevel}
        />
      </section>

      {panel && <TellTakeover activity={activity} mood={shownMood} getLevel={getLevel} />}

      {!status.settings.setupDone && <SetupWizard status={status} onStatus={setStatus} onError={(m) => setError(cleanError(m))} />}

      {settingsOpen && (
        <SettingsPanel
          status={status}
          onClose={() => setSettingsOpen(false)}
          onStatus={setStatus}
          onAvatarChosen={() => setAvatarVersion((v) => v + 1)}
          onError={(m) => setError(cleanError(m))}
        />
      )}
    </div>
  )
}

/** Tells the full-screen takeover what she is doing, and her voice level while she is busy. */
function TellTakeover({ activity, mood, getLevel }: { activity: Activity; mood: Mood; getLevel: () => number }) {
  useEffect(() => {
    const send = () => bridge.orbPresence({ activity, mood, level: getLevel() })
    send()
    if (activity === 'idle' || activity === 'asleep') return
    const timer = setInterval(send, 40)
    return () => clearInterval(timer)
  }, [activity, mood, getLevel])
  return null
}
