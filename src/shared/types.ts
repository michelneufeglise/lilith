// Contract between the Electron main process and the renderer (UI).

export type Mood =
  | 'neutral'
  | 'happy'
  | 'thinking'
  | 'wondering'
  | 'curious'
  | 'surprised'
  | 'concerned'
  | 'sad'
  | 'excited'
  | 'playful'
  | 'loving'
  | 'shy'
  | 'sleepy'
  | 'annoyed'
  | 'guarded'
  | 'angry'
  | 'skeptical'
  | 'afraid'
  | 'proud'
  | 'suspicious'
  | 'tearful'
  | 'determined'
  | 'disgusted'
  | 'bored'
  | 'peaceful'
  | 'confused'
  | 'pained'
  | 'awestruck'

export const MOODS: Mood[] = ['neutral', 'happy', 'thinking', 'wondering', 'curious', 'surprised', 'concerned', 'sad', 'excited', 'playful', 'loving', 'shy', 'sleepy', 'annoyed', 'guarded', 'angry', 'skeptical', 'afraid', 'proud', 'suspicious', 'tearful', 'determined', 'disgusted', 'bored', 'peaceful', 'confused', 'pained', 'awestruck']

export type Effort = 'low' | 'medium' | 'high'

export type AvatarMode = 'orb' | 'vrm'

export type SpeakReplies = 'voice' | 'always' | 'never'

export type ListenState = 'off' | 'starting' | 'on' | 'finishing'

/** What the floating sphere is doing; drives the galaxy that takes over the screen. */
export type PresenceActivity = 'asleep' | 'idle' | 'listening' | 'thinking' | 'speaking'
export interface Presence {
  activity: PresenceActivity
  mood: Mood
  /** Voice level 0..1 (hers or yours). */
  level: number
}

/** The voice runs in the floating sphere's window; every window shows this state. */
export interface VoiceState {
  listen: ListenState
  /** What she has heard so far while listening. */
  heard: string
  speaking: boolean
  /** Something the user should know (e.g. "didn't hear anything"); cleared when listening starts. */
  notice: string | null
}

export type VoiceCommand = { type: 'toggle' } | { type: 'cancel' } | { type: 'stop-speaking' } | { type: 'say'; text: string }

/** Kokoro voices worth offering (the better-graded ones), default first. */
export const KOKORO_VOICES: { id: string; name: string; accent: 'American' | 'British'; gender: 'female' | 'male' }[] = [
  { id: 'af_heart', name: 'Heart', accent: 'American', gender: 'female' },
  { id: 'af_bella', name: 'Bella', accent: 'American', gender: 'female' },
  { id: 'af_nicole', name: 'Nicole', accent: 'American', gender: 'female' },
  { id: 'af_aoede', name: 'Aoede', accent: 'American', gender: 'female' },
  { id: 'af_kore', name: 'Kore', accent: 'American', gender: 'female' },
  { id: 'af_sarah', name: 'Sarah', accent: 'American', gender: 'female' },
  { id: 'bf_emma', name: 'Emma', accent: 'British', gender: 'female' },
  { id: 'bf_isabella', name: 'Isabella', accent: 'British', gender: 'female' },
  { id: 'am_fenrir', name: 'Fenrir', accent: 'American', gender: 'male' },
  { id: 'am_michael', name: 'Michael', accent: 'American', gender: 'male' },
  { id: 'am_puck', name: 'Puck', accent: 'American', gender: 'male' },
  { id: 'bm_george', name: 'George', accent: 'British', gender: 'male' },
  { id: 'bm_fable', name: 'Fable', accent: 'British', gender: 'male' }
]

export interface Settings {
  /** Effort for Opus 5.5. Lower is cheaper and faster. */
  effort: Effort
  /** Stop sending messages once this month's estimated spend reaches this (USD). */
  monthlyBudgetUsd: number
  /** Start a fresh conversation after this many idle hours (memory carries over). 0 = never. */
  idleResetHours: number
  avatarMode: AvatarMode
  /** Your name, so Lilith knows who she is talking to. */
  userName: string
  /** When Lilith reads her replies aloud. 'voice' = when you spoke to her. */
  speakReplies: SpeakReplies
  /** Kokoro voice id. */
  ttsVoice: string
  /** Speaking speed, 0.7 to 1.4. */
  ttsSpeed: number
  /** Language you speak to her in (BCP-47, e.g. en-US, nl-NL). */
  listenLocale: string
  /** Show the floating sphere above other windows. */
  showSphere: boolean
  /** While she listens, thinks or speaks, her galaxy spreads across the screen. */
  galaxyTakeover: boolean
  /** Open the project and its changed files in Visual Studio Code whenever she changes a file. */
  showChangesInCode: boolean
  /** Her local Ollama model (e.g. "gemma4:12b"), or '' for none. */
  localModel: string
  /** When the local model answers: never, only when Opus can't, or always. */
  localMode: LocalMode
  /** The setup wizard has been finished (or skipped). */
  setupDone: boolean
}

/** off: Opus only. fallback: Opus, and the local model when Opus can't answer. always: the local model only. */
export type LocalMode = 'off' | 'fallback' | 'always'

/** What Lilith knows about Ollama on this Mac. */
export interface LocalStatus {
  /** Ollama is running and answering. */
  running: boolean
  /** Models installed in Ollama that can chat (embedding models left out). */
  models: string[]
}

export const DEFAULT_SETTINGS: Settings = {
  showChangesInCode: true,
  localModel: '',
  localMode: 'fallback',
  setupDone: false,
  effort: 'low',
  monthlyBudgetUsd: 90,
  idleResetHours: 6,
  avatarMode: 'orb',
  userName: '',
  speakReplies: 'voice',
  ttsVoice: 'af_heart',
  ttsSpeed: 1,
  listenLocale: 'en-US',
  showSphere: true,
  galaxyTakeover: true
}

export interface SpendInfo {
  month: string
  spentUsd: number
  budgetUsd: number
}

export type ChatRole = 'user' | 'lilith' | 'system'

export interface ChatMessage {
  id: string
  role: ChatRole
  text: string
  mood?: Mood
  at: number
  /** Files you attached to this message. */
  attachments?: Attachment[]
  /** You stopped her before she finished this reply. */
  stopped?: boolean
  /** The local model that wrote this reply, when it wasn't Opus. */
  model?: string
}

/** A file on your Mac attached to a message; she reads it with her Read tool. */
export interface Attachment {
  name: string
  path: string
}

/** A folder you and Lilith work in together. Each project keeps its own conversation. */
export interface Project {
  id: string
  name: string
  path: string
}

export interface ToolActivity {
  id: string
  name: string
  status: 'running' | 'done' | 'denied'
}

/** Who ran a command in the terminal. */
export type TerminalRunner = 'lilith' | 'you'

export interface TerminalEntry {
  id: string
  command: string
  cwd: string
  /** The folder, short (e.g. ~/code/garden-planner). */
  cwdLabel: string
  by: TerminalRunner
  startedAt: number
  endedAt?: number
  /** Everything it printed (stdout and stderr together), colours removed. */
  output: string
  exitCode: number | null
  running: boolean
  /** Why it ended early: a timeout, or it was stopped. */
  note?: string
}

export interface ApprovalRequest {
  id: string
  toolName: string
  serverName?: string
  input: Record<string, unknown>
  /** For commands: the folder it will run in (e.g. ~/code/garden-planner). */
  where?: string
}

export interface MemoryStats {
  facts: number
  episodes: number
  embeddingsOk: boolean
  error?: string
}

export interface McpServerStatus {
  name: string
  enabled: boolean
  autoApprove: string[]
}

export interface VoiceStatus {
  /** Kokoro: 'idle' until first use, then 'loading' (first run downloads ~90 MB) and 'ready'. */
  tts: 'idle' | 'loading' | 'ready' | 'error'
  ttsProgress?: number
  ttsError?: string
  /** Apple on-device recognition. */
  stt: 'unavailable' | 'preparing' | 'ready' | 'error'
  sttProgress?: number
  sttError?: string
  locales: string[]
}

export interface GraphStatus {
  ok: boolean
  entities: number
  relations: number
  traits: number
  conversations: number
  error?: string
}

export interface AppStatus {
  hasApiKey: boolean
  /** She can answer: an API key, or a local model she may use. */
  canAnswer: boolean
  local: LocalStatus
  busy: boolean
  sessionId: string | null
  model: string
  spend: SpendInfo
  settings: Settings
  memory: MemoryStats
  mcpServers: McpServerStatus[]
  voice: VoiceStatus
  graph: GraphStatus
  projects: Project[]
  /** The project you are working on now, or null when it's just the two of you. */
  activeProjectId: string | null
}

/** Events pushed from main to the renderer. */
export type LilithEvent =
  | { type: 'status'; status: AppStatus }
  | { type: 'turn-start'; messageId: string }
  | { type: 'text-delta'; messageId: string; text: string }
  | { type: 'turn-end'; messageId: string; text: string; mood: Mood; stopped?: boolean; model?: string }
  | { type: 'tool'; activity: ToolActivity }
  | { type: 'approval'; request: ApprovalRequest }
  | { type: 'terminal-start'; entry: TerminalEntry }
  | { type: 'terminal-output'; id: string; text: string }
  | { type: 'terminal-end'; id: string; exitCode: number | null; endedAt: number; note?: string }
  | { type: 'terminal-clear' }
  | { type: 'error'; message: string }
  | { type: 'history'; messages: ChatMessage[] }
  | { type: 'voice-status'; voice: VoiceStatus }
  | { type: 'stt-partial'; text: string }
  | { type: 'stt-final'; text: string }
  | { type: 'tts-done'; id: string }
  | { type: 'user-message'; message: ChatMessage }
  | { type: 'voice-state'; state: VoiceState }
  /** To the galaxy window only: what the sphere is doing and where it is (window px). */
  | { type: 'presence'; presence: Presence; cx: number; cy: number }
  /** To the sphere only: your cursor relative to her eye (screen px), so she can look at it. */
  | { type: 'cursor'; dx: number; dy: number }
  | { type: 'voice-command'; command: VoiceCommand }
  | { type: 'open-settings' }

/** One chunk of Lilith's synthesized speech. */
export interface AudioChunk {
  id: string
  sampleRate: number
  samples: Float32Array
}

/** API the preload script exposes as `window.lilith`. */
export interface LilithBridge {
  getStatus(): Promise<AppStatus>
  getHistory(): Promise<ChatMessage[]>
  /** Sends a message, with files from your Mac (absolute paths) for her to read. */
  send(text: string, files?: string[]): Promise<void>
  /** Stops her current reply; what she wrote so far is kept. */
  interrupt(): Promise<void>
  /** Opens a file picker; resolves to the files you chose. */
  pickFiles(): Promise<Attachment[]>
  /** The path on disk of a file dropped onto the window. */
  filePath(file: File): string
  /** Opens a folder picker and makes that folder a project (and the active one). */
  addProject(): Promise<AppStatus>
  /** Switch to a project, or to null for just the two of you. */
  switchProject(id: string | null): Promise<AppStatus>
  /** Forgets a project (its folder is left alone). */
  removeProject(id: string): Promise<AppStatus>
  /** The terminal's commands so far (this run of the app). */
  getTerminal(): Promise<TerminalEntry[]>
  /** Runs a command you typed, in the current project (or your home folder). */
  runCommand(command: string): Promise<void>
  killCommand(id: string): Promise<void>
  clearTerminal(): Promise<void>
  newConversation(): Promise<AppStatus>
  answerApproval(id: string, allow: boolean): Promise<void>
  setApiKey(key: string): Promise<AppStatus>
  clearApiKey(): Promise<AppStatus>
  updateSettings(patch: Partial<Settings>): Promise<AppStatus>
  openMcpConfig(): Promise<void>
  /** Opens Neo4j Browser on her graph (reconnecting first if needed). */
  openGraph(): Promise<AppStatus>
  reloadMcpConfig(): Promise<AppStatus>
  pickAvatar(): Promise<boolean>
  loadAvatar(): Promise<ArrayBuffer | null>
  onEvent(handler: (event: LilithEvent) => void): () => void
  // ----- voice -----
  /** Synthesize one piece of speech; audio arrives through onAudio. */
  speak(id: string, text: string): Promise<void>
  stopSpeaking(): Promise<void>
  listenStart(): Promise<void>
  listenStop(): Promise<void>
  listenCancel(): Promise<void>
  /** 100 ms of microphone audio: Int16, mono, 16 kHz. */
  sendMic(chunk: Int16Array): void
  onAudio(handler: (chunk: AudioChunk) => void): () => void
  /** Ask the voice (in the sphere) to start/stop listening, stop speaking or say something. */
  voiceCommand(command: VoiceCommand): Promise<void>
  /** Used by the sphere to tell every window what the voice is doing. */
  publishVoiceState(state: VoiceState): void
  getVoiceState(): Promise<VoiceState>
  // ----- her side panel -----
  /** The menu bar menu, at the cursor (right-click on her drawing). */
  orbMenu(): void
  /** What she is doing, for the takeover. */
  orbPresence(presence: Presence): void
  showConversation(openSettings?: boolean): Promise<void>
}
