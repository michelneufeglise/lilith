// Lilith's brain: one long-lived Claude Agent SDK session on Claude Opus 5.5.
//
// Billing: the session is given ONLY your Console API key (stored encrypted in the
// Keychain), and runs with its own isolated Claude config folder, so it never uses
// your Claude Code / claude.ai login. With no payment method on the Console, usage
// stops when your included Max API credits run out instead of charging you.

import { query, type Options, type Query, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { randomUUID } from 'node:crypto'
import type { ApprovalRequest, LilithEvent, Mood } from '@shared/types'
import { claudeExecutable, isolatedEnv, workspaceDir } from './claude-env'
import type { KnowledgeGraph } from './graph/graph'
import type { Reflector } from './graph/reflect'
import { GRAPH_TOOL_NAMES, createGraphServer } from './graph/tools'
import { MAC_TOOL_NAMES, createMacServer } from './mac/tools'
import { loadMcpConfig, type LoadedMcp } from './mcp-config'
import { MEMORY_TOOL_NAMES, createMemoryServer } from './memory/tools'
import type { MemoryStore } from './memory/store'
import { buildPersona, buildTurnContext, parseMood } from './persona'
import {
  addSpend,
  appendHistory,
  clearHistory,
  getSpend,
  loadApiKey,
  loadSessionState,
  loadSettings,
  saveSessionState
} from './store'

export const MODEL = 'claude-opus-5-5'

/** Built-in tools Lilith gets. Everything else comes from MCP servers. */
const BUILTIN_TOOLS = ['WebSearch', 'WebFetch', 'ToolSearch']
const AUTO_APPROVED_BUILTINS = ['WebSearch', 'WebFetch', 'ToolSearch']

/** Minimal async queue feeding user messages into the streaming-input session. */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = []
  private waiters: ((r: IteratorResult<SDKUserMessage>) => void)[] = []
  private closed = false

  push(item: SDKUserMessage) {
    const waiter = this.waiters.shift()
    if (waiter) waiter({ value: item, done: false })
    else this.items.push(item)
  }

  close() {
    this.closed = true
    for (const w of this.waiters.splice(0)) w({ value: undefined, done: true })
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const item = this.items.shift()
        if (item) return Promise.resolve({ value: item, done: false })
        if (this.closed) return Promise.resolve({ value: undefined, done: true })
        return new Promise((resolve) => this.waiters.push(resolve))
      }
    }
  }
}

interface Turn {
  messageId: string
  userText: string
  raw: string
  toolNames: Map<string, string>
  errored: boolean
}

export class Brain {
  private q: Query | null = null
  private input: InputQueue | null = null
  private sessionId: string | null = null
  private turn: Turn | null = null
  private lastCostTotal = 0
  private approvals = new Map<string, (allow: boolean) => void>()
  private mcp: LoadedMcp = loadMcpConfig()
  private generation = 0
  /** Lilith's current character from the knowledge graph, baked into each new session's prompt. */
  private character = ''

  constructor(
    private readonly memory: MemoryStore,
    private readonly graph: KnowledgeGraph,
    private readonly reflector: Reflector,
    private readonly emit: (event: LilithEvent) => void,
    private readonly onStatusChange: () => void
  ) {}

  /** Re-reads who she is from the graph. Takes effect when the next session starts. */
  async refreshCharacter(): Promise<void> {
    try {
      this.character = await this.graph.character()
    } catch {
      // Graph offline: she keeps the character she had.
    }
  }

  get busy(): boolean {
    return this.turn !== null
  }

  get currentSessionId(): string | null {
    return this.sessionId
  }

  get mcpStatus() {
    return this.mcp
  }

  /** Stop the running session (if any). The next send starts or resumes one. */
  async stop(): Promise<void> {
    this.generation++
    for (const resolve of this.approvals.values()) resolve(false)
    this.approvals.clear()
    this.input?.close()
    this.q?.close()
    this.q = null
    this.input = null
    if (this.turn) this.finishTurn('Interrupted.', 'neutral')
  }

  async newConversation(): Promise<void> {
    await this.stop()
    // Let the conversation that just ended shape her a little.
    const ended = this.sessionId ?? loadSessionState().sessionId
    if (ended) this.reflector.enqueue(ended)
    this.sessionId = null
    saveSessionState({ sessionId: null, lastActiveAt: 0 })
    clearHistory()
    this.emit({ type: 'history', messages: [] })
    this.onStatusChange()
  }

  async reloadMcp(): Promise<void> {
    this.mcp = loadMcpConfig()
    if (this.mcp.error) this.emit({ type: 'error', message: this.mcp.error })
    await this.stop() // the next message resumes the same conversation with the new tools
    this.onStatusChange()
  }

  async interrupt(): Promise<void> {
    if (this.q && this.turn) await this.q.interrupt().catch(() => undefined)
  }

  answerApproval(id: string, allow: boolean): void {
    this.approvals.get(id)?.(allow)
    this.approvals.delete(id)
  }

  async send(text: string): Promise<void> {
    const userText = text.trim()
    if (!userText) return
    if (this.turn) throw new Error('Lilith is still answering. Wait a moment or press stop.')

    const apiKey = loadApiKey()
    if (!apiKey) throw new Error('Add your Claude Console API key in Settings first.')

    const settings = loadSettings()
    const spend = getSpend(settings.monthlyBudgetUsd)
    if (spend.spentUsd >= spend.budgetUsd) {
      throw new Error(`This month's budget of $${spend.budgetUsd.toFixed(2)} is used up. Raise it in Settings if you want to continue.`)
    }

    // Long idle: start a fresh conversation (cheaper context); memory carries over.
    const state = loadSessionState()
    if (this.q === null && state.sessionId && settings.idleResetHours > 0 && Date.now() - state.lastActiveAt > settings.idleResetHours * 3_600_000) {
      await this.newConversation()
    }

    const messageId = randomUUID()
    const userMessage = { id: randomUUID(), role: 'user' as const, text: userText, at: Date.now() }
    appendHistory(userMessage)
    this.emit({ type: 'user-message', message: userMessage })
    this.turn = { messageId, userText, raw: '', toolNames: new Map(), errored: false }
    this.emit({ type: 'turn-start', messageId })
    this.onStatusChange()

    try {
      if (!this.q) {
        if (!this.character) await this.refreshCharacter()
        this.startSession(apiKey)
      }
      const context = await this.buildContext(userText)
      this.input!.push({
        type: 'user',
        parent_tool_use_id: null,
        message: { role: 'user', content: `${context}\n\n${userText}` }
      })
      saveSessionState({ sessionId: this.sessionId, lastActiveAt: Date.now() })
    } catch (err) {
      this.finishTurn('', 'concerned')
      throw err
    }
  }

  private async buildContext(userText: string): Promise<string> {
    let coreFacts: string[] = []
    let recalled: string[] = []
    let graphLines: string[] = []
    try {
      graphLines = await this.graph.contextFor(userText)
    } catch {
      // Graph offline: answer without it.
    }
    try {
      const [core, found] = await Promise.all([
        this.memory.coreFacts(10),
        this.memory.recall(userText, { facts: 5, episodes: 3, excludeSession: this.sessionId ?? undefined })
      ])
      coreFacts = core.map((f) => f.text)
      const coreSet = new Set(coreFacts)
      recalled = [
        ...found.facts.filter((f) => !coreSet.has(f.text)).map((f) => f.text),
        ...found.episodes.map((e) => `On ${new Date(e.created_at).toDateString()}: user said "${e.user_text.slice(0, 200)}"; you replied "${e.lilith_text.slice(0, 200)}"`)
      ]
    } catch {
      // Memory unavailable (e.g. Ollama not running): answer without it.
    }
    return buildTurnContext({ now: new Date(), coreFacts, recalled, graph: graphLines })
  }

  private startSession(apiKey: string): void {
    const settings = loadSettings()
    const spend = getSpend(settings.monthlyBudgetUsd)
    const state = loadSessionState()
    const generation = this.generation

    this.input = new InputQueue()
    this.lastCostTotal = 0
    const options: Options = {
      model: MODEL,
      effort: settings.effort,
      thinking: { type: 'adaptive' },
      systemPrompt: buildPersona(settings.userName, this.character),
      cwd: workspaceDir(),
      env: isolatedEnv(apiKey),
      ...claudeExecutable(),
      settingSources: [],
      tools: BUILTIN_TOOLS,
      allowedTools: [...AUTO_APPROVED_BUILTINS, ...MEMORY_TOOL_NAMES, ...GRAPH_TOOL_NAMES, ...MAC_TOOL_NAMES, ...this.mcp.autoApproved],
      mcpServers: {
        ...this.mcp.servers,
        memory: createMemoryServer(this.memory, () => this.sessionId),
        graph: createGraphServer(this.graph),
        mac: createMacServer()
      },
      canUseTool: (toolName, input, { signal, mcpServer }) => this.askApproval(toolName, input, signal, mcpServer?.name),
      includePartialMessages: true,
      maxBudgetUsd: Math.max(0.01, spend.budgetUsd - spend.spentUsd),
      stderr: (line) => console.error('[claude]', line.trimEnd())
    }
    if (state.sessionId) options.resume = state.sessionId

    this.q = query({ prompt: this.input, options })
    void this.consume(this.q, generation)
  }

  private async askApproval(toolName: string, input: Record<string, unknown>, signal: AbortSignal, serverName?: string) {
    if (serverName && this.mcp.trustedServers.includes(serverName)) return { behavior: 'allow' as const, updatedInput: input }
    const request: ApprovalRequest = { id: randomUUID(), toolName, serverName, input }
    this.emit({ type: 'approval', request })
    const allow = await new Promise<boolean>((resolve) => {
      this.approvals.set(request.id, resolve)
      signal.addEventListener('abort', () => resolve(false), { once: true })
    })
    this.approvals.delete(request.id)
    return allow
      ? { behavior: 'allow' as const, updatedInput: input }
      : { behavior: 'deny' as const, message: 'The user declined this action.' }
  }

  private async consume(q: Query, generation: number): Promise<void> {
    try {
      for await (const msg of q) {
        if (generation !== this.generation) return
        this.handle(msg)
      }
    } catch (err) {
      if (generation !== this.generation) return
      this.emit({ type: 'error', message: friendlyError(err) })
    }
    if (generation === this.generation) {
      // Session ended on its own (error or budget); the next send starts a new process.
      this.q = null
      this.input = null
      if (this.turn) this.finishTurn(this.turn.raw || '', 'concerned')
    }
  }

  private handle(msg: SDKMessage): void {
    switch (msg.type) {
      case 'system':
        if (msg.subtype === 'init') {
          this.sessionId = msg.session_id
          saveSessionState({ sessionId: msg.session_id, lastActiveAt: Date.now() })
          this.onStatusChange()
        }
        return

      case 'stream_event': {
        if (!this.turn || msg.parent_tool_use_id) return
        const ev = msg.event
        if (ev.type === 'content_block_start' && ev.content_block.type === 'text' && this.turn.raw.trim()) {
          this.turn.raw += '\n\n'
        } else if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
          this.turn.raw += ev.delta.text
          const parsed = parseMood(this.turn.raw)
          if (parsed.complete) this.emit({ type: 'text-delta', messageId: this.turn.messageId, text: parsed.body })
        }
        return
      }

      case 'assistant': {
        if (!this.turn || msg.parent_tool_use_id) return
        if (msg.error) {
          this.turn.errored = true
          this.emit({ type: 'error', message: friendlyError(API_ERRORS[msg.error] ?? textOf(msg.message.content) ?? msg.error) })
          return
        }
        for (const block of msg.message.content) {
          if (block.type === 'tool_use' || block.type === 'mcp_tool_use' || block.type === 'server_tool_use') {
            const name = prettyToolName(block.name)
            this.turn.toolNames.set(block.id, name)
            this.emit({ type: 'tool', activity: { id: block.id, name, status: 'running' } })
          }
        }
        return
      }

      case 'user': {
        if (!this.turn || msg.parent_tool_use_id) return
        const content = msg.message.content
        if (!Array.isArray(content)) return
        for (const block of content) {
          if (block.type === 'tool_result') {
            const name = this.turn.toolNames.get(block.tool_use_id) ?? 'tool'
            const denied = typeof block.content === 'string' && block.content.includes('declined')
            this.emit({ type: 'tool', activity: { id: block.tool_use_id, name, status: denied ? 'denied' : 'done' } })
          }
        }
        return
      }

      case 'result': {
        if (typeof msg.total_cost_usd === 'number') {
          addSpend(msg.total_cost_usd - this.lastCostTotal)
          this.lastCostTotal = msg.total_cost_usd
        }
        const alreadyReported = this.turn?.errored ?? false
        if (msg.subtype !== 'success') {
          const reason =
            msg.subtype === 'error_max_budget_usd'
              ? "This month's budget is used up, so I stopped. You can raise it in Settings."
              : (msg.errors?.join('\n') || 'Something went wrong while answering.')
          if (!alreadyReported) this.emit({ type: 'error', message: friendlyError(reason) })
        } else if (msg.is_error) {
          if (!alreadyReported) this.emit({ type: 'error', message: friendlyError(msg.result || 'Something went wrong while answering.') })
        } else if (this.turn && !this.turn.raw.trim() && msg.result) {
          // Nothing streamed (rare): fall back to the final result text.
          this.turn.raw = msg.result
        }
        if (this.turn) {
          const { mood, body } = this.turn.errored || (msg.subtype === 'success' && msg.is_error) ? { mood: 'concerned' as Mood, body: '' } : parseMood(this.turn.raw)
          this.finishTurn(body, mood)
        }
        return
      }

      default:
        return
    }
  }

  private finishTurn(body: string, mood: Mood): void {
    const turn = this.turn
    if (!turn) return
    this.turn = null
    const text = body.trim()
    if (text) {
      appendHistory({ id: turn.messageId, role: 'lilith', text, mood, at: Date.now() })
      const sessionId = this.sessionId
      if (sessionId) void this.memory.recordEpisode(sessionId, turn.userText, text).catch(() => undefined)
    }
    saveSessionState({ sessionId: this.sessionId, lastActiveAt: Date.now() })
    this.emit({ type: 'turn-end', messageId: turn.messageId, text, mood })
    this.onStatusChange()
  }
}

const API_ERRORS: Record<string, string> = {
  authentication_failed: 'The API key was rejected. Check it in Settings.',
  billing_error: 'credit balance is too low',
  rate_limit: 'Claude is rate-limiting requests right now. Try again in a minute.',
  overloaded: 'Claude is overloaded right now. Try again in a moment.',
  model_not_found: `This API key's organization can't use ${MODEL}.`,
  max_output_tokens: 'The reply got too long and was cut off.'
}

function textOf(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined
  const text = content.filter((b): b is { type: 'text'; text: string } => b?.type === 'text').map((b) => b.text).join('\n').trim()
  return text || undefined
}

function prettyToolName(name: string): string {
  const m = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(name)
  return m ? `${m[1]} · ${m[2].replace(/_/g, ' ')}` : name
}

function friendlyError(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  if (/credit balance is too low/i.test(text)) {
    return 'Your Claude API credits for this month are used up. Lilith will work again when your Max plan\'s next monthly credits arrive.'
  }
  if (/invalid x-api-key|authentication_error|401/i.test(text)) return 'The API key was rejected. Check it in Settings.'
  if (/overloaded|529/i.test(text)) return 'Claude is overloaded right now. Try again in a moment.'
  return text
}
