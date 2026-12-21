import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_SETTINGS, type ChatMessage, type Settings, type SpendInfo } from '@shared/types'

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

// ---------- session state ----------

interface SessionState {
  sessionId: string | null
  lastActiveAt: number
}

export function loadSessionState(): SessionState {
  return readJson<SessionState>('session.json', { sessionId: null, lastActiveAt: 0 })
}

export function saveSessionState(state: SessionState): void {
  writeJson('session.json', state)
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
  return readJson<ChatMessage[]>('history.json', [])
}

export function appendHistory(message: ChatMessage): void {
  const history = loadHistory()
  history.push(message)
  writeJson('history.json', history.slice(-HISTORY_LIMIT))
}

export function clearHistory(): void {
  writeJson('history.json', [])
}
