// Exposes the memory store to Lilith as an in-process MCP server ("memory").
// Tool names as the model sees them: mcp__memory__remember, mcp__memory__recall, ...

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { MemoryStore } from './store.ts'

const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] })
const fail = (err: unknown) => ({ ...text(`Memory error: ${err instanceof Error ? err.message : String(err)}`), isError: true })
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export const MEMORY_TOOL_NAMES = ['remember', 'recall', 'list_memories', 'forget'].map((n) => `mcp__memory__${n}`)

export function createMemoryServer(store: MemoryStore, currentSession: () => string | null) {
  return createSdkMcpServer({
    name: 'memory',
    version: '1.0.0',
    tools: [
      tool(
        'remember',
        'Save a durable fact about the user or their world to long-term memory (preferences, people, plans, projects, routines, important dates). One clear self-contained sentence per fact. Restating an existing fact updates it.',
        {
          fact: z.string().min(3).describe('A self-contained sentence, e.g. "The user\'s sister Sam lives in Lisbon."'),
          category: z.string().default('general').describe('One word: preference, person, project, routine, health, work, date, general…'),
          importance: z.number().int().min(1).max(5).default(3).describe('5 = always keep in mind, 1 = trivia')
        },
        async ({ fact, category, importance }) => {
          try {
            const r = await store.remember(fact, category, importance)
            return text(r.updated ? `Updated existing memory ${r.id}` : `Remembered (${r.id})`)
          } catch (err) {
            return fail(err)
          }
        },
        { annotations: { readOnlyHint: false, destructiveHint: false } }
      ),
      tool(
        'recall',
        'Search long-term memory by meaning: saved facts plus past conversations. Use when the user refers to something from before, or when knowing their preferences would help.',
        { query: z.string().min(2).describe('What to look for, in natural language') },
        async ({ query }) => {
          try {
            const sessionId = currentSession()
            const r = await store.recall(query, { facts: 8, episodes: 5, excludeSession: sessionId ?? undefined })
            if (!r.facts.length && !r.episodes.length) return text('Nothing relevant in memory.')
            return text({
              facts: r.facts.map((f) => ({ id: f.id, fact: f.text, category: f.category, importance: f.importance, score: f.score })),
              past_conversations: r.episodes.map((e) => ({ date: day(e.created_at), user: e.user_text, lilith: e.lilith_text, score: e.score }))
            })
          } catch (err) {
            return fail(err)
          }
        },
        { annotations: { readOnlyHint: true } }
      ),
      tool(
        'list_memories',
        'List saved facts, optionally for one category, most important first. Use when the user asks what you remember.',
        { category: z.string().optional() },
        async ({ category }) => {
          try {
            const facts = await store.listFacts(category, 100)
            return text(facts.length ? facts.map((f) => ({ id: f.id, fact: f.text, category: f.category, importance: f.importance })) : 'No saved facts yet.')
          } catch (err) {
            return fail(err)
          }
        },
        { annotations: { readOnlyHint: true } }
      ),
      tool(
        'forget',
        'Delete one saved fact by id (get ids from recall or list_memories). Use when the user asks you to forget something or a fact is wrong.',
        { id: z.string().describe('Memory id') },
        async ({ id }) => {
          try {
            return text((await store.forget(id)) ? 'Forgotten.' : 'No memory with that id.')
          } catch (err) {
            return fail(err)
          }
        },
        { annotations: { destructiveHint: true } }
      )
    ]
  })
}
