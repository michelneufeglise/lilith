import { DEFAULT_SETTINGS, type AppStatus, type AudioChunk, type ChatMessage, type VoiceState, type LilithBridge, type LilithEvent, type Mood, type TerminalEntry } from '@shared/types'

declare global {
  interface Window {
    lilith?: LilithBridge
  }
}

/**
 * In Electron the preload script provides window.lilith. In a plain browser
 * (design preview) we fall back to a mock so the UI can be viewed without the app.
 */
export const bridge: LilithBridge = window.lilith ?? createPreviewBridge()

export const isPreview = !window.lilith

function createPreviewBridge(): LilithBridge {
  const handlers = new Set<(e: LilithEvent) => void>()
  const emit = (e: LilithEvent) => handlers.forEach((h) => h(e))
  const params = new URLSearchParams(location.search)
  let status: AppStatus = {
    hasApiKey: params.get('setup') !== '1',
    canAnswer: params.get('setup') !== '1' || params.get('local') === '1',
    local: { running: true, models: ['gemma4:12b', 'qwen3.6:35b-a3b', 'qwen3:4b-instruct-2507-q4_K_M'] },
    busy: false,
    sessionId: 'preview',
    model: 'claude-opus-5-5',
    spend: { month: '2026-12', spentUsd: 23.4, budgetUsd: 90 },
    settings: { ...DEFAULT_SETTINGS, userName: 'Alex', localModel: params.get('setup') === '1' && params.get('local') !== '1' ? '' : 'gemma4:12b', setupDone: params.get('wizard') !== '1' && params.get('setup') !== '1' },
    memory: { facts: 14, episodes: 62, embeddingsOk: true },
    mcpServers: [{ name: 'filesystem', enabled: false, autoApprove: ['read_text_file'] }],
    graph: { ok: true, entities: 38, relations: 61, traits: 7, conversations: 12 },
    voice: { tts: 'ready', stt: 'ready', locales: ['en-GB', 'en-US', 'nl-NL', 'de-DE', 'fr-FR'] },
    projects: [
      { id: 'p1', name: 'garden-planner', path: '/Users/alex/code/garden-planner' },
      { id: 'p2', name: 'Novel', path: '/Users/alex/Documents/Novel' }
    ],
    activeProjectId: null
  }
  let stopRequested = false
  const history: ChatMessage[] = [
    { id: 'h1', role: 'user', text: 'Morning. What do I have going on today?', at: Date.now() - 600_000 },
    {
      id: 'h2',
      role: 'lilith',
      mood: 'happy',
      text: "Morning, Alex. A light one: your piano lesson at **16:00**, and Sam's birthday is on Saturday, so today is a good day to order that book you mentioned.\n\nWant me to draft a note for her card?",
      at: Date.now() - 590_000
    }
  ]
  const replies: [Mood, string][] = [
    ['curious', 'That is an interesting thought. Tell me a bit more about what you have in mind, and I will see what I can find.'],
    ['playful', 'Consider it noted, though I reserve the right to remind you about it at the least convenient moment.'],
    ['thinking', 'Let me think that through.\n\n- First, what you already know\n- Then, what is still missing\n\nWe can take it one step at a time.']
  ]
  let n = 0
  const audioHandlers = new Set<(c: AudioChunk) => void>()
  let heardTimer: ReturnType<typeof setInterval> | undefined
  let heard = ''
  let voiceState: VoiceState = { listen: 'off', heard: '', speaking: false, notice: null }
  /** A soft, syllable-shaped hum standing in for Kokoro in the design preview. */
  const hum = (text: string): Float32Array => {
    const rate = 24000
    const secs = Math.max(0.6, text.split(/\s+/).length * 0.28)
    const out = new Float32Array(Math.floor(rate * secs))
    for (let i = 0; i < out.length; i++) {
      const t = i / rate
      const syllable = Math.max(0, Math.sin(t * Math.PI * 7)) ** 2
      out[i] = 0.12 * syllable * (Math.sin(2 * Math.PI * 196 * t) + 0.4 * Math.sin(2 * Math.PI * 392 * t))
    }
    return out
  }
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

  // A pretend terminal: one command she ran earlier, and anything you type plays back fake output.
  const now = Date.now()
  let terminalEntries: TerminalEntry[] = [
    {
      id: 't1',
      command: 'npm test -- --reporter dot',
      cwd: '/Users/alex/code/garden-planner',
      cwdLabel: '~/code/garden-planner',
      by: 'lilith',
      startedAt: now - 95_000,
      endedAt: now - 88_000,
      output: '> garden-planner@1.4.0 test\n> vitest run --reporter dot\n\n··········x·····\n\n FAIL  src/beds.test.ts > spacing > keeps 30 cm between tomatoes\n AssertionError: expected 25 to be 30\n\n Test Files  1 failed | 6 passed (7)\n      Tests  1 failed | 15 passed (16)\n',
      exitCode: 1,
      running: false
    }
  ]
  const fakeRun = async (command: string, by: TerminalEntry['by']) => {
    const entry: TerminalEntry = { id: crypto.randomUUID(), command, cwd: '/Users/alex/code/garden-planner', cwdLabel: '~/code/garden-planner', by, startedAt: Date.now(), output: '', exitCode: null, running: true }
    terminalEntries = [...terminalEntries, entry]
    emit({ type: 'terminal-start', entry: { ...entry } })
    const lines = /git/.test(command)
      ? ['On branch main', "Your branch is up to date with 'origin/main'.", '', 'Changes not staged for commit:', '\tmodified:   src/beds.ts', '']
      : ['total 48', 'drwxr-xr-x  12 alex  staff   384 Dec 23 10:02 .', '-rw-r--r--   1 alex  staff  1204 Dec 23 09:58 package.json', 'drwxr-xr-x   8 alex  staff   256 Dec 23 10:01 src', '']
    for (const line of lines) {
      await sleep(220)
      if (!entry.running) return
      entry.output += line + '\n'
      emit({ type: 'terminal-output', id: entry.id, text: line + '\n' })
    }
    entry.running = false
    entry.exitCode = 0
    entry.endedAt = Date.now()
    emit({ type: 'terminal-end', id: entry.id, exitCode: 0, endedAt: entry.endedAt })
  }
  return {
    getTerminal: async () => terminalEntries.map((e) => ({ ...e })),
    runCommand: async (command) => void fakeRun(command, 'you'),
    killCommand: async (id) => {
      const entry = terminalEntries.find((e) => e.id === id)
      if (!entry?.running) return
      entry.running = false
      entry.note = 'Stopped.'
      entry.exitCode = null
      entry.endedAt = Date.now()
      emit({ type: 'terminal-end', id, exitCode: null, endedAt: entry.endedAt, note: 'Stopped.' })
    },
    clearTerminal: async () => {
      terminalEntries = terminalEntries.filter((e) => e.running)
      emit({ type: 'terminal-clear' })
    },
    getStatus: async () => status,
    getHistory: async () => [...history],
    async send(text, files = []) {
      const attachments = files.map((path) => ({ name: path.split('/').pop() || path, path }))
      const message: ChatMessage = { id: crypto.randomUUID(), role: 'user', text: text || 'Have a look at this.', at: Date.now(), ...(attachments.length ? { attachments } : {}) }
      stopRequested = false
      history.push(message)
      emit({ type: 'user-message', message })
      const id = crypto.randomUUID()
      const [mood, reply] = replies[n++ % replies.length]
      status = { ...status, busy: true }
      emit({ type: 'status', status })
      emit({ type: 'turn-start', messageId: id })
      await sleep(500)
      emit({ type: 'tool', activity: { id: 't' + id, name: 'memory · recall', status: 'running' } })
      await sleep(700)
      emit({ type: 'tool', activity: { id: 't' + id, name: 'memory · recall', status: 'done' } })
      let out = ''
      for (const word of (reply + ' ' + reply).split(/(\s+)/)) {
        if (stopRequested) break
        out += word
        emit({ type: 'text-delta', messageId: id, text: out })
        await sleep(60)
      }
      const stopped = stopRequested || undefined
      history.push({ id, role: 'lilith', text: out, mood, at: Date.now(), stopped })
      emit({ type: 'turn-end', messageId: id, text: out, mood, stopped })
      status = { ...status, busy: false, spend: { ...status.spend, spentUsd: status.spend.spentUsd + 0.03 } }
      emit({ type: 'status', status })
      if (/command|terminal|git/i.test(text)) {
        emit({ type: 'approval', request: { id: 'cmd1', toolName: 'mcp__mac__run_command', serverName: 'mac', input: { command: 'git status --short --branch' }, where: '~/code/garden-planner' } })
      } else if (text.toLowerCase().includes('file')) {
        emit({ type: 'approval', request: { id: 'a1', toolName: 'mcp__filesystem__write_file', serverName: 'filesystem', input: { path: '~/Documents/notes.md', content: 'Buy the book for Sam' } } })
      }
    },
    interrupt: async () => {
      stopRequested = true
    },
    pickFiles: async () => [{ name: 'beds.png', path: '/Users/alex/Desktop/beds.png' }, { name: 'plan.pdf', path: '/Users/alex/Desktop/plan.pdf' }],
    filePath: (file) => `/Users/alex/Desktop/${file.name}`,
    addProject: async () => {
      const project = { id: crypto.randomUUID().slice(0, 8), name: 'website', path: '/Users/alex/code/website' }
      status = { ...status, projects: [...status.projects, project], activeProjectId: project.id }
      emit({ type: 'history', messages: [] })
      return status
    },
    switchProject: async (id) => {
      status = { ...status, activeProjectId: id }
      emit({ type: 'history', messages: id ? [] : [...history] })
      return status
    },
    removeProject: async (id) => {
      status = { ...status, projects: status.projects.filter((p) => p.id !== id), activeProjectId: status.activeProjectId === id ? null : status.activeProjectId }
      return status
    },
    newConversation: async () => {
      history.length = 0
      emit({ type: 'history', messages: [] })
      return status
    },
    answerApproval: async (id, allow) => {
      if (id === 'cmd1' && allow) void fakeRun('git status --short --branch', 'lilith')
    },
    setApiKey: async () => (status = { ...status, hasApiKey: true, canAnswer: true }),
    clearApiKey: async () => (status = { ...status, hasApiKey: false }),
    updateSettings: async (patch) => {
      const settings = { ...status.settings, ...patch }
      status = { ...status, settings, canAnswer: status.hasApiKey || (settings.localMode !== 'off' && !!settings.localModel) }
      emit({ type: 'status', status })
      return status
    },
    openMcpConfig: async () => undefined,
    openGraph: async () => status,
    reloadMcpConfig: async () => status,
    pickAvatar: async () => false,
    loadAvatar: async () => null,
    onEvent(handler) {
      handlers.add(handler)
      return () => handlers.delete(handler)
    },
    async speak(id, text) {
      await sleep(250)
      audioHandlers.forEach((h) => h({ id, sampleRate: 24000, samples: hum(text) }))
      emit({ type: 'tts-done', id })
    },
    stopSpeaking: async () => undefined,
    async listenStart() {
      const words = 'Remind me to call Sam about the book tomorrow morning'.split(' ')
      heard = ''
      let i = 0
      await sleep(300)
      heardTimer = setInterval(() => {
        if (i >= words.length) return clearInterval(heardTimer)
        heard += (i ? ' ' : '') + words[i++]
        emit({ type: 'stt-partial', text: heard })
      }, 260)
    },
    async listenStop() {
      clearInterval(heardTimer)
      await sleep(200)
      emit({ type: 'stt-final', text: heard ? heard + '.' : '' })
    },
    listenCancel: async () => clearInterval(heardTimer),
    sendMic: () => undefined,
    voiceCommand: async (command) => emit({ type: 'voice-command', command }),
    publishVoiceState: (state) => {
      voiceState = state
      emit({ type: 'voice-state', state })
    },
    getVoiceState: async () => voiceState,
    orbMenu: () => undefined,
    orbPresence: () => undefined,
    showConversation: async () => undefined,
    onAudio(handler) {
      audioHandlers.add(handler)
      return () => audioHandlers.delete(handler)
    }
  }
}
