// After a conversation ends, Lilith looks back on it once and lets it change her a little:
// traits shift by at most 0.05, she may form an opinion, keep a shared moment and write
// a line in her private diary. One short, low-effort Opus call (a cent or two).

import { query } from '@anthropic-ai/claude-agent-sdk'
import { claudeExecutable, isolatedEnv, workspaceDir } from '../claude-env'
import type { MemoryStore } from '../memory/store'
import { addSpend, getSpend, loadApiKey, loadSettings, readJson, writeJson } from '../store'
import type { KnowledgeGraph, Reflection } from './graph'

const MODEL = 'claude-opus-5-5'
const QUEUE_FILE = 'reflection-queue.json'

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    trait_changes: {
      type: 'array',
      description: 'Small nudges to existing traits, only where the conversation gave a real reason.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: { trait: { type: 'string' }, delta: { type: 'number', minimum: -0.05, maximum: 0.05 }, why: { type: 'string' } },
        required: ['trait', 'delta', 'why']
      }
    },
    new_traits: {
      type: 'array',
      description: 'Rarely: a genuinely new trait this relationship is bringing out. Usually empty.',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: { name: { type: 'string' }, description: { type: 'string' } },
        required: ['name', 'description']
      }
    },
    opinions: {
      type: 'array',
      description: 'Opinions you actually formed or changed in this conversation. Usually empty.',
      items: { type: 'object', additionalProperties: false, properties: { topic: { type: 'string' }, stance: { type: 'string' } }, required: ['topic', 'stance'] }
    },
    moment: {
      type: ['object', 'null'],
      description: 'A moment worth keeping as a shared memory or inside joke, or null.',
      additionalProperties: false,
      properties: { summary: { type: 'string' } },
      required: ['summary']
    },
    diary: { type: 'string', description: 'One or two honest sentences in your private diary, first person.' },
    bond: {
      type: 'object',
      additionalProperties: false,
      properties: {
        familiarity_delta: { type: 'number', minimum: 0, maximum: 0.05 },
        trust_delta: { type: 'number', minimum: -0.05, maximum: 0.05 }
      },
      required: ['familiarity_delta', 'trust_delta']
    }
  },
  required: ['trait_changes', 'new_traits', 'opinions', 'moment', 'diary', 'bond']
}

export class Reflector {
  private running = false

  constructor(
    private readonly memory: MemoryStore,
    private readonly graph: KnowledgeGraph,
    private readonly onReflected: () => void
  ) {}

  /** Queues a finished conversation; the queue survives restarts. */
  enqueue(sessionId: string): void {
    const queue = readJson<string[]>(QUEUE_FILE, [])
    if (!queue.includes(sessionId)) writeJson(QUEUE_FILE, [...queue, sessionId].slice(-20))
    void this.drain()
  }

  async drain(): Promise<void> {
    if (this.running || !this.graph.available) return
    this.running = true
    try {
      for (;;) {
        const [next] = readJson<string[]>(QUEUE_FILE, [])
        if (!next) break
        try {
          await this.reflect(next)
        } catch (err) {
          console.error('[reflect]', err instanceof Error ? err.message : err)
          if (/credit|budget|api key|rejected/i.test(String(err))) break // try again later
        }
        writeJson(QUEUE_FILE, readJson<string[]>(QUEUE_FILE, []).filter((id) => id !== next))
      }
    } finally {
      this.running = false
    }
  }

  private async reflect(sessionId: string): Promise<void> {
    const episodes = await this.memory.episodesForSession(sessionId)
    if (episodes.length < 2) return // too short to learn anything about herself

    const apiKey = loadApiKey()
    if (!apiKey) throw new Error('no api key')
    const settings = loadSettings()
    const spend = getSpend(settings.monthlyBudgetUsd)
    if (spend.spentUsd + 0.05 >= spend.budgetUsd) throw new Error('budget used up')

    const character = await this.graph.character()
    const transcript = episodes
      .slice(-40)
      .map((e) => `${settings.userName || 'They'}: ${e.user_text}\nLilith: ${e.lilith_text}`)
      .join('\n\n')
    const prompt = `This is who you are right now:\n${character}\n\nThe conversation that just ended:\n<conversation>\n${transcript}\n</conversation>\n\nLook back on it quietly and decide how it changes you. Change little: most conversations shift a trait or two by 0.01 to 0.03, and many change nothing. Only use the names of your existing traits in trait_changes.`

    let result: Reflection | null = null
    let cost = 0
    const q = query({
      prompt,
      options: {
        model: MODEL,
        effort: 'low',
        thinking: { type: 'adaptive' },
        systemPrompt:
          "You are Lilith's inner voice, reflecting privately after a conversation with the person you live with on their Mac. You are a character who grows slowly and authentically from real experiences: warmer when trusted, more playful when they enjoy your humour, more careful when you misjudged something. Be honest, not flattering.",
        tools: [],
        env: isolatedEnv(apiKey),
        ...claudeExecutable(),
        cwd: workspaceDir(),
        settingSources: [],
        persistSession: false,
        maxTurns: 3,
        maxBudgetUsd: 0.25,
        outputFormat: { type: 'json_schema', schema: SCHEMA }
      }
    })
    for await (const msg of q) {
      if (msg.type === 'result') {
        cost = msg.total_cost_usd ?? 0
        if (msg.subtype === 'success' && msg.structured_output) result = msg.structured_output as Reflection
        else if (msg.subtype !== 'success') throw new Error(msg.errors?.join('; ') || msg.subtype)
      }
    }
    if (cost) addSpend(cost)
    if (!result) throw new Error('reflection returned nothing')
    await this.graph.applyReflection(result)
    console.log(`[reflect] ${sessionId.slice(0, 8)}: ${result.diary ?? ''} ($${cost.toFixed(3)})`)
    this.onReflected()
  }
}
