// Her local mind: a chat model running in Ollama on this Mac. Free, private and offline, but
// smaller than Opus and without tools. It gets the same persona, memories and knowledge graph,
// and answers when you choose it, or when Opus can't (no credits, offline, budget used up).

import { readFileSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import type { Attachment, ChatMessage, LocalStatus } from '@shared/types'

const OLLAMA_URL = process.env.LILITH_OLLAMA_URL ?? 'http://127.0.0.1:11434'

/** How much of the conversation the local model sees (it has no session of its own). */
const HISTORY_TURNS = 16
/** Text files up to this size are pasted in for the local model to read. */
const MAX_INLINE_BYTES = 64 * 1024
const IMAGE_TYPES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])

let cached: { at: number; status: LocalStatus } | null = null

/** Is Ollama running, and which chat models does it have? (cached for a few seconds) */
export async function localStatus(fresh = false): Promise<LocalStatus> {
  if (!fresh && cached && Date.now() - cached.at < 10_000) return cached.status
  let status: LocalStatus = { running: false, models: [] }
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(2_000) })
    const body = (await res.json()) as { models?: { name: string; details?: { family?: string } }[] }
    const models = (body.models ?? [])
      .filter((m) => !/embed|bert/i.test(m.name) && !/bert/i.test(m.details?.family ?? ''))
      .map((m) => m.name)
      .sort((a, b) => a.localeCompare(b))
    status = { running: res.ok, models }
  } catch {
    // Ollama isn't running.
  }
  cached = { at: Date.now(), status }
  return status
}

const visionCache = new Map<string, boolean>()

/** Can this model look at images? */
async function canSee(model: string): Promise<boolean> {
  if (visionCache.has(model)) return visionCache.get(model)!
  let vision = false
  try {
    const res = await fetch(`${OLLAMA_URL}/api/show`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(5_000)
    })
    const body = (await res.json()) as { capabilities?: string[] }
    vision = body.capabilities?.includes('vision') ?? false
  } catch {
    // Unknown: leave images out.
  }
  visionCache.set(model, vision)
  return vision
}

interface OllamaMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
  images?: string[]
}

/** The files on a message, as the local model can take them: text pasted in, images attached. */
async function filesFor(model: string, attachments: Attachment[]): Promise<{ text: string; images: string[] }> {
  if (!attachments.length) return { text: '', images: [] }
  const vision = await canSee(model)
  const parts: string[] = []
  const images: string[] = []
  for (const a of attachments) {
    try {
      const ext = extname(a.path).toLowerCase()
      const size = statSync(a.path).size
      if (IMAGE_TYPES.has(ext)) {
        if (vision && size < 20 * 1024 * 1024) {
          images.push(readFileSync(a.path).toString('base64'))
          parts.push(`[${a.name}: the image attached to this message]`)
        } else parts.push(`[${a.name}: an image you can't see while running locally]`)
        continue
      }
      const buf = readFileSync(a.path).subarray(0, MAX_INLINE_BYTES)
      if (buf.includes(0)) {
        parts.push(`[${a.name}: a file you can't read while running locally]`)
        continue
      }
      const cut = size > MAX_INLINE_BYTES ? '\n[…the rest is cut off]' : ''
      parts.push(`<file name="${a.name}">\n${buf.toString('utf8')}${cut}\n</file>`)
    } catch {
      parts.push(`[${a.name}: could not be opened]`)
    }
  }
  return { text: `\n\nAttached files:\n${parts.join('\n\n')}`, images }
}

/** The conversation so far, as chat messages (most recent turns only). */
function historyMessages(history: ChatMessage[]): OllamaMessage[] {
  return history.slice(-HISTORY_TURNS).map((m) => ({
    role: m.role === 'user' ? ('user' as const) : ('assistant' as const),
    content: m.role === 'user' ? m.text : `[mood:${m.mood ?? 'neutral'}] ${m.text}`
  }))
}

/** Thinking models may put their reasoning in <think> tags: it is never shown or spoken. */
export function withoutThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').replace(/^\s+/, '')
}

/**
 * Streams the local model's reply. `onText` gets the whole reply so far, each time it grows.
 * Resolves to the full reply.
 */
export async function answerLocally(opts: {
  model: string
  system: string
  history: ChatMessage[]
  /** This message, with its context block. */
  prompt: string
  attachments: Attachment[]
  signal: AbortSignal
  onText: (text: string) => void
}): Promise<string> {
  const files = await filesFor(opts.model, opts.attachments)
  const messages: OllamaMessage[] = [
    { role: 'system', content: opts.system },
    ...historyMessages(opts.history),
    { role: 'user', content: opts.prompt + files.text, ...(files.images.length ? { images: files.images } : {}) }
  ]
  let res: Response
  try {
    res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: opts.model, messages, stream: true, keep_alive: '30m' }),
      signal: opts.signal
    })
  } catch (err) {
    if (opts.signal.aborted) throw err
    throw new Error('Ollama is not running, so her local model can\'t answer. Start it with "brew services start ollama".')
  }
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => '')
    if (res.status === 404) throw new Error(`The local model ${opts.model} isn't installed. Run: ollama pull ${opts.model}`)
    throw new Error(`Her local model failed (${res.status}) ${detail.slice(0, 200)}`)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let raw = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let nl: number
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (!line) continue
      const chunk = JSON.parse(line) as { message?: { content?: string }; error?: string }
      if (chunk.error) throw new Error(`Her local model failed: ${chunk.error}`)
      if (chunk.message?.content) {
        raw += chunk.message.content
        opts.onText(withoutThinking(raw))
      }
    }
  }
  return withoutThinking(raw)
}
