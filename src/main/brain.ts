// Lilith's brain: one long-lived Claude Agent SDK session on Claude Opus 5.5.
//
// Billing: the session is given ONLY your Console API key (stored encrypted in the
// Keychain), and runs with its own isolated Claude config folder, so it never uses
// your Claude Code / claude.ai login. With no payment method on the Console, usage
// stops when your included Max API credits run out instead of charging you.

import { query, type Options, type Query, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { basename, isAbsolute, resolve, sep } from 'node:path'
import type { ApprovalRequest, Attachment, ChatMessage, LilithEvent, Mood, Project } from '@shared/types'
import { claudeExecutable, isolatedEnv, workspaceDir } from './claude-env'
import type { KnowledgeGraph } from './graph/graph'
import type { Reflector } from './graph/reflect'
import { GRAPH_TOOL_NAMES, createGraphServer } from './graph/tools'
import { MAC_TOOL_NAMES, RUN_COMMAND, createMacServer, describeCwd } from './mac/tools'
import { terminal } from './terminal'
import { showChangesInCode } from './mac/vscode'
import { answerLocally } from './local-model'
import { loadMcpConfig, type LoadedMcp } from './mcp-config'
import { MEMORY_TOOL_NAMES, createMemoryServer } from './memory/tools'
import type { MemoryStore } from './memory/store'
import { buildPersona, buildTurnContext, localNote, parseMood } from './persona'
import {
  activeProject,
  addSpend,
  loadProjects,
  appendHistory,
  clearHistory,
  getSpend,
  loadApiKey,
  loadHistory,
  loadSessionState,
  loadSettings,
  saveSessionState
} from './store'

export const MODEL = 'claude-opus-5-5'

/** Built-in tools Lilith gets. Everything else comes from MCP servers. */
const BUILTIN_TOOLS = ['WebSearch', 'WebFetch', 'ToolSearch']
const AUTO_APPROVED_BUILTINS = ['WebSearch', 'WebFetch', 'ToolSearch']
/** For files you attach, and for looking around in a project: free inside the project, asked outside it. */
const FILE_READ_TOOLS = ['Read', 'Glob', 'Grep']
/** Only in a project: changing files, which you approve one by one. */
const FILE_WRITE_TOOLS = ['Write', 'Edit']
/** The most she is handed at once, and the largest file. */
const MAX_ATTACHMENTS = 10
const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024

/** Whether `path` is `dir` or inside it. */
const inside = (path: string, dir: string): boolean => {
  const p = resolve(path)
  const d = resolve(dir)
  return p === d || p.startsWith(d.endsWith(sep) ? d : d + sep)
}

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
  /** You pressed Stop: end quietly and keep what she wrote so far. */
  stopped: boolean
  /** Write and Edit calls in flight: tool-use id → the file they change. */
  edits: Map<string, string>
  /** What the local model needs if it has to answer instead. */
  prompt: string
  attachments: Attachment[]
  history: ChatMessage[]
  /** The local model answering this turn (set once it takes over). */
  localModel?: string
  localAbort?: AbortController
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
  /** Files you attached in this conversation: she may read these without asking. */
  private attached = new Set<string>()
  /** The project the running session works in (its folder is the session's working directory). */
  private project: Project | null = null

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
    this.turn?.localAbort?.abort()
    for (const resolve of this.approvals.values()) resolve(false)
    this.approvals.clear()
    this.input?.close()
    this.q?.close()
    this.q = null
    this.input = null
    if (this.turn) {
      this.turn.stopped = true
      this.finishTurn(parseMood(this.turn.raw).body, 'neutral')
    }
  }

  /** Switch conversations when the active project changes: the next message starts or resumes that project's. */
  async projectChanged(): Promise<void> {
    await this.stop()
    this.sessionId = null
    this.attached = attachmentsIn(loadHistory())
    this.emit({ type: 'history', messages: loadHistory() })
    this.onStatusChange()
  }

  async newConversation(): Promise<void> {
    await this.stop()
    // Let the conversation that just ended shape her a little.
    const ended = this.sessionId ?? loadSessionState().sessionId
    if (ended) this.reflector.enqueue(ended)
    this.sessionId = null
    this.attached = new Set()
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

  /** Stop: she stops writing, keeps what she has written and ends the turn without an error. */
  async interrupt(): Promise<void> {
    const turn = this.turn
    if (!turn) return
    turn.stopped = true
    for (const resolve of this.approvals.values()) resolve(false)
    this.approvals.clear()
    terminal.killAll('lilith', 'Stopped when you pressed Stop.')
    if (turn.localAbort) {
      turn.localAbort.abort()
      return
    }
    if (this.q) await this.q.interrupt().catch(() => undefined)
    // If the session doesn't confirm in time, end the turn ourselves.
    setTimeout(() => {
      if (this.turn === turn) this.finishTurn(parseMood(turn.raw).body, parseMood(turn.raw).mood)
    }, 3000)
  }

  answerApproval(id: string, allow: boolean): void {
    this.approvals.get(id)?.(allow)
    this.approvals.delete(id)
  }

  async send(text: string, files: string[] = []): Promise<void> {
    const attachments = checkAttachments(files)
    const userText = text.trim() || (attachments.length ? 'Have a look at this.' : '')
    if (!userText) return
    if (this.turn) throw new Error('Lilith is still answering. Wait a moment or press stop.')

    const apiKey = loadApiKey()
    const settings = loadSettings()
    const spend = getSpend(settings.monthlyBudgetUsd)
    const local = settings.localModel && settings.localMode !== 'off' ? settings.localModel : null
    // Why Opus can't take this message, if it can't.
    const opusBlocked =
      settings.localMode === 'always' && local
        ? 'always'
        : !apiKey
          ? 'Add your Claude Console API key in Settings first.'
          : spend.spentUsd >= spend.budgetUsd
            ? `This month's budget of $${spend.budgetUsd.toFixed(2)} is used up. Raise it in Settings if you want to continue.`
            : null
    if (opusBlocked && !local) throw new Error(opusBlocked)

    // Long idle: start a fresh conversation (cheaper context); memory carries over.
    const state = loadSessionState()
    if (this.q === null && state.sessionId && settings.idleResetHours > 0 && Date.now() - state.lastActiveAt > settings.idleResetHours * 3_600_000) {
      await this.newConversation()
    }

    const messageId = randomUUID()
    const history = loadHistory()
    const userMessage = { id: randomUUID(), role: 'user' as const, text: userText, at: Date.now(), ...(attachments.length ? { attachments } : {}) }
    appendHistory(userMessage)
    this.emit({ type: 'user-message', message: userMessage })
    this.turn = { messageId, userText, raw: '', toolNames: new Map(), errored: false, stopped: false, edits: new Map(), prompt: userText, attachments, history }
    for (const a of attachments) this.attached.add(resolve(a.path))
    this.emit({ type: 'turn-start', messageId })
    this.onStatusChange()

    const context = await this.buildContext(userText)
    this.turn.prompt = `${context}\n\n${userText}`
    if (opusBlocked && local) {
      if (!this.character) await this.refreshCharacter()
      void this.answerWithLocal(this.turn, local, opusBlocked === 'always' ? null : opusBlocked)
      return
    }

    try {
      if (!this.q) {
        if (!this.character) await this.refreshCharacter()
        this.startSession(apiKey!)
      }
      this.input!.push({
        type: 'user',
        parent_tool_use_id: null,
        message: { role: 'user', content: `${context}\n\n${userText}${attachmentNote(attachments)}` }
      })
      saveSessionState({ sessionId: this.sessionId, lastActiveAt: Date.now() })
    } catch (err) {
      if (this.fallBack(err)) return
      this.finishTurn('', 'concerned')
      throw err
    }
  }

  /** Opus couldn't answer and nothing was written yet: let the local model take over, if one is set up. */
  private fallBack(reason: unknown): boolean {
    const turn = this.turn
    const settings = loadSettings()
    if (!turn || turn.stopped || turn.localModel || turn.raw.trim() || settings.localMode === 'off' || !settings.localModel) return false
    void this.answerWithLocal(turn, settings.localModel, friendlyError(reason))
    return true
  }

  /** The local model answers this turn. `why` is why Opus didn't (shown while she answers), or null when you chose it. */
  private async answerWithLocal(turn: Turn, model: string, why: string | null): Promise<void> {
    turn.localModel = model
    turn.localAbort = new AbortController()
    turn.raw = ''
    if (why) this.emit({ type: 'tool', activity: { id: `fallback-${turn.messageId}`, name: `fallback:${why}`, status: 'done' } })
    const system = `${buildPersona(loadSettings().userName, this.character, null, loadProjects().projects)}\n\n${localNote(model)}`
    try {
      const reply = await answerLocally({
        model,
        system,
        history: turn.history,
        prompt: turn.prompt,
        attachments: turn.attachments,
        signal: turn.localAbort.signal,
        onText: (text) => {
          if (this.turn !== turn) return
          turn.raw = text
          const parsed = parseMood(text)
          if (parsed.complete) this.emit({ type: 'text-delta', messageId: turn.messageId, text: parsed.body })
        }
      })
      if (this.turn !== turn) return
      turn.raw = reply
      const { mood, body } = parseMood(reply)
      this.finishTurn(body, mood)
    } catch (err) {
      if (this.turn !== turn) return
      if (turn.stopped) {
        const { mood, body } = parseMood(turn.raw)
        this.finishTurn(body, mood)
        return
      }
      this.emit({ type: 'error', message: err instanceof Error ? err.message : String(err) })
      this.finishTurn(parseMood(turn.raw).body, 'concerned')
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
    return buildTurnContext({ now: new Date(), coreFacts, recalled, graph: graphLines, terminal: terminal.takeUnseen() })
  }

  private startSession(apiKey: string): void {
    const settings = loadSettings()
    const spend = getSpend(settings.monthlyBudgetUsd)
    const state = loadSessionState()
    const generation = this.generation

    this.input = new InputQueue()
    this.lastCostTotal = 0
    this.project = activeProject()
    if (this.project && !isDirectory(this.project.path)) {
      throw new Error(`The project folder ${this.project.path} is gone. Pick it again, or switch to another project.`)
    }
    if (this.attached.size === 0) this.attached = attachmentsIn(loadHistory())
    const options: Options = {
      model: MODEL,
      effort: settings.effort,
      thinking: { type: 'adaptive' },
      systemPrompt: buildPersona(settings.userName, this.character, this.project, loadProjects().projects),
      cwd: this.project?.path ?? workspaceDir(),
      env: isolatedEnv(apiKey),
      ...claudeExecutable(),
      settingSources: [],
      tools: [...BUILTIN_TOOLS, ...FILE_READ_TOOLS, ...(this.project ? FILE_WRITE_TOOLS : [])],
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

  /** Reading files you attached, or anything in the project or her own workspace, needs no approval. */
  private mayRead(toolName: string, input: Record<string, unknown>): boolean {
    if (!FILE_READ_TOOLS.includes(toolName)) return false
    const raw = typeof input.file_path === 'string' ? input.file_path : typeof input.path === 'string' ? input.path : null
    const base = this.project?.path ?? workspaceDir()
    if (raw === null) return true // Glob and Grep default to the working folder
    const path = isAbsolute(raw) ? resolve(raw) : resolve(base, raw)
    return this.attached.has(path) || inside(path, base) || inside(path, workspaceDir())
  }

  private async askApproval(toolName: string, input: Record<string, unknown>, signal: AbortSignal, serverName?: string) {
    // Commands always ask, whatever the tools file trusts.
    if (toolName !== RUN_COMMAND && serverName && this.mcp.trustedServers.includes(serverName)) return { behavior: 'allow' as const, updatedInput: input }
    if (this.mayRead(toolName, input)) return { behavior: 'allow' as const, updatedInput: input }
    const request: ApprovalRequest = { id: randomUUID(), toolName, serverName, input, ...(toolName === RUN_COMMAND ? { where: describeCwd(input.folder) } : {}) }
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
      if (!this.turn?.stopped && !this.turn?.localModel && !this.fallBack(err)) this.emit({ type: 'error', message: friendlyError(err) })
    }
    if (generation === this.generation) {
      // Session ended on its own (error or budget); the next send starts a new process.
      this.q = null
      this.input = null
      if (this.turn && !this.turn.localModel) this.finishTurn(this.turn.raw || '', 'concerned')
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
        if (msg.error && (this.turn.stopped || this.turn.localModel)) return
        if (msg.error) {
          if (this.fallBack(API_ERRORS[msg.error] ?? textOf(msg.message.content) ?? msg.error)) return
          this.turn.errored = true
          this.emit({ type: 'error', message: friendlyError(API_ERRORS[msg.error] ?? textOf(msg.message.content) ?? msg.error) })
          return
        }
        for (const block of msg.message.content) {
          if (block.type === 'tool_use' || block.type === 'mcp_tool_use' || block.type === 'server_tool_use') {
            const name = prettyToolName(block.name)
            this.turn.toolNames.set(block.id, name)
            const input = 'input' in block ? (block.input as Record<string, unknown> | undefined) : undefined
            if (FILE_WRITE_TOOLS.includes(block.name) && typeof input?.file_path === 'string') this.turn.edits.set(block.id, input.file_path)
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
            const edited = this.turn.edits.get(block.tool_use_id)
            if (edited && !denied && !block.is_error) this.showChange(edited)
          }
        }
        return
      }

      case 'result': {
        if (typeof msg.total_cost_usd === 'number') {
          addSpend(msg.total_cost_usd - this.lastCostTotal)
          this.lastCostTotal = msg.total_cost_usd
        }
        if (this.turn?.localModel) return // the local model is answering this one
        if (this.turn?.stopped) {
          const { mood, body } = parseMood(this.turn.raw)
          this.finishTurn(body, mood)
          return
        }
        const alreadyReported = this.turn?.errored ?? false
        if (msg.subtype !== 'success') {
          const reason =
            msg.subtype === 'error_max_budget_usd'
              ? "This month's budget is used up, so I stopped. You can raise it in Settings."
              : (msg.errors?.join('\n') || 'Something went wrong while answering.')
          if (!alreadyReported && this.fallBack(reason)) return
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

  /** After she changes a file in the project: VS Code comes forward with the project's changes, that file in front. */
  private showChange(file: string): void {
    const project = this.project
    if (!project || !loadSettings().showChangesInCode) return
    showChangesInCode(project.path, file).catch((err: unknown) => console.error('[lilith] showing changes in VS Code:', err instanceof Error ? err.message : err))
  }

  private finishTurn(body: string, mood: Mood): void {
    const turn = this.turn
    if (!turn) return
    this.turn = null
    const text = body.trim()
    const stopped = turn.stopped || undefined
    const model = turn.localModel
    if (text) {
      appendHistory({ id: turn.messageId, role: 'lilith', text, mood, at: Date.now(), stopped, model })
      const sessionId = this.sessionId ?? (model ? 'local' : null)
      if (sessionId) void this.memory.recordEpisode(sessionId, turn.userText, text).catch(() => undefined)
    }
    saveSessionState({ sessionId: this.sessionId, lastActiveAt: Date.now() })
    this.emit({ type: 'turn-end', messageId: turn.messageId, text, mood, stopped, model })
    this.onStatusChange()
  }
}

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** Checks the files you attached: they must exist, be files, and not be huge. */
function checkAttachments(files: string[]): Attachment[] {
  if (!Array.isArray(files)) return []
  if (files.length > MAX_ATTACHMENTS) throw new Error(`Attach at most ${MAX_ATTACHMENTS} files at a time.`)
  return files.map((f) => {
    const path = resolve(String(f))
    let size: number
    try {
      const st = statSync(path)
      if (!st.isFile()) throw new Error()
      size = st.size
    } catch {
      throw new Error(`Can't attach ${basename(path)}: it isn't a file Lilith can open.`)
    }
    if (size > MAX_ATTACHMENT_BYTES) throw new Error(`${basename(path)} is too big to attach (the limit is 50 MB).`)
    return { name: basename(path), path }
  })
}

/** Tells her about the files on a message. */
function attachmentNote(attachments: Attachment[]): string {
  if (!attachments.length) return ''
  return `\n\n<attachments>\nYour person attached these files. Read them with the Read tool (it handles text, code, images and PDFs) before you answer about them:\n${attachments.map((a) => `- ${a.path}`).join('\n')}\n</attachments>`
}

/** The files attached earlier in a conversation, so she can read them again without asking. */
function attachmentsIn(history: { attachments?: Attachment[] }[]): Set<string> {
  return new Set(history.flatMap((m) => m.attachments ?? []).map((a) => resolve(a.path)))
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
