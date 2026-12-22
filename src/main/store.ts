import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_SETTINGS, type ChatMessage, type Project, type Settings, type SpendInfo } from '@shared/types'

/** Everything Lilith keeps lives under ~/Library/Application Support/Lilith. */
export const dataDir = (): string => {
  const dir = app.getPath('userData')
  mkdirSync(dir, { recursive: true })
  return dir
}

export const pathIn = (...parts: string[]): string => join(dataDir(), ...parts)

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(pathIn(file), 'utf8')) as T
  } catch {
    return fallback
  }
}

export function writeJson(file: string, value: unknown): void {
  writeFileSync(pathIn(file), JSON.stringify(value, null, 2))
}

// ---------- settings ----------

export function loadSettings(): Settings {
  return { ...DEFAULT_SETTINGS, ...readJson<Partial<Settings>>('settings.json', {}) }
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next = { ...loadSettings(), ...patch }
  writeJson('settings.json', next)
  return next
}

// ---------- API key (encrypted with the macOS Keychain via safeStorage) ----------

const KEY_FILE = 'api-key.bin'

export function loadApiKey(): string | null {
  if (process.env.LILITH_ANTHROPIC_API_KEY) return process.env.LILITH_ANTHROPIC_API_KEY
  const file = pathIn(KEY_FILE)
  if (!existsSync(file) || !safeStorage.isEncryptionAvailable()) return null
  try {
    return safeStorage.decryptString(readFileSync(file))
  } catch {
    return null
  }
}

export function saveApiKey(key: string): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Keychain encryption is not available')
  writeFileSync(pathIn(KEY_FILE), safeStorage.encryptString(key.trim()), { mode: 0o600 })
}

export function clearApiKey(): void {
  rmSync(pathIn(KEY_FILE), { force: true })
}

// ---------- projects: folders you work in together, each with its own conversation ----------

interface ProjectsState {
  projects: Project[]
  activeId: string | null
}

export function loadProjects(): ProjectsState {
  const state = readJson<ProjectsState>('projects.json', { projects: [], activeId: null })
  if (state.activeId && !state.projects.some((p) => p.id === state.activeId)) state.activeId = null
  return state
}

export function saveProjects(state: ProjectsState): void {
  writeJson('projects.json', state)
}

export function activeProject(): Project | null {
  const { projects, activeId } = loadProjects()
  return projects.find((p) => p.id === activeId) ?? null
}

/** The conversation's files: the plain ones when it's just the two of you, or the project's own. */
const conversationFile = (base: string): string => {
  const project = activeProject()
  return project ? `${base}-${project.id}.json` : `${base}.json`
}

// ---------- session state ----------

interface SessionState {
  sessionId: string | null
  lastActiveAt: number
}

export function loadSessionState(): SessionState {
  return readJson<SessionState>(conversationFile('session'), { sessionId: null, lastActiveAt: 0 })
}

export function saveSessionState(state: SessionState): void {
  writeJson(conversationFile('session'), state)
}

// ---------- spend ledger (estimated, from the SDK's total_cost_usd) ----------

const monthKey = (d = new Date()): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`

export function getSpend(budgetUsd: number): SpendInfo {
  const ledger = readJson<Record<string, number>>('spend.json', {})
  const month = monthKey()
  return { month, spentUsd: ledger[month] ?? 0, budgetUsd }
}

export function addSpend(usd: number): void {
  if (!(usd > 0)) return
  const ledger = readJson<Record<string, number>>('spend.json', {})
  const month = monthKey()
  ledger[month] = (ledger[month] ?? 0) + usd
  writeJson('spend.json', ledger)
}

// ---------- chat history shown in the UI (the model's real context is the SDK session) ----------

const HISTORY_LIMIT = 200

export function loadHistory(): ChatMessage[] {
  return readJson<ChatMessage[]>(conversationFile('history'), [])
}

export function appendHistory(message: ChatMessage): void {
  const history = loadHistory()
  history.push(message)
  writeJson(conversationFile('history'), history.slice(-HISTORY_LIMIT))
}

export function clearHistory(): void {
  writeJson(conversationFile('history'), [])
}
