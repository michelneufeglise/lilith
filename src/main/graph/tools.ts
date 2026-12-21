// The knowledge graph as tools Lilith can use mid-conversation ("graph" MCP server).

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { KINDS, type KnowledgeGraph } from './graph'

const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }] })
const fail = (err: unknown) => ({ ...text(`Knowledge graph error: ${err instanceof Error ? err.message : String(err)}`), isError: true })

export const GRAPH_TOOL_NAMES = ['connect', 'explore', 'disconnect'].map((n) => `mcp__graph__${n}`)

export function createGraphServer(graph: KnowledgeGraph) {
  return createSdkMcpServer({
    name: 'graph',
    version: '1.0.0',
    tools: [
      tool(
        'connect',
        'Add people, places, organizations, interests, projects, events or things from your person\'s life to your knowledge graph, and how they relate. Use "me" for your person. Relations read from → type → to, e.g. {from: "Sam", type: "SISTER_OF", to: "me"} or {from: "me", type: "WORKS_AT", to: "Philips"}. Repeating an entity updates it.',
        {
          entities: z
            .array(
              z.object({
                name: z.string().min(1).describe('Proper name, e.g. "Sam", "Lisbon", "piano"'),
                kind: z.enum(KINDS).describe('What it is'),
                summary: z.string().optional().describe('One short line worth knowing')
              })
            )
            .default([]),
          relations: z
            .array(
              z.object({
                from: z.string().min(1),
                type: z.string().min(2).describe('UPPER_SNAKE_CASE verb, e.g. SISTER_OF, LIVES_IN, LOVES, WORKS_ON'),
                to: z.string().min(1),
                note: z.string().optional()
              })
            )
            .default([])
        },
        async (input) => {
          try {
            return text(await graph.learn(input))
          } catch (err) {
            return fail(err)
          }
        },
        { annotations: { title: 'Connect in knowledge graph', readOnlyHint: false, destructiveHint: false, idempotentHint: true } }
      ),
      tool(
        'explore',
        'Look up one person, place or thing in your knowledge graph and everything connected to it. Use "me" for your person.',
        { name: z.string().min(1) },
        async ({ name }) => {
          try {
            const lines = await graph.explore(name)
            return text(lines.length ? lines.join('\n') : `Nothing about ${name} in the graph yet.`)
          } catch (err) {
            return fail(err)
          }
        },
        { annotations: { title: 'Explore knowledge graph', readOnlyHint: true } }
      ),
      tool(
        'disconnect',
        'Remove a wrong or outdated connection, or (without relation) an entity your person asked you to forget.',
        {
          name: z.string().min(1),
          relation: z.object({ type: z.string(), to: z.string() }).optional()
        },
        async ({ name, relation }) => {
          try {
            return text(await graph.forget(name, relation))
          } catch (err) {
            return fail(err)
          }
        },
        { annotations: { title: 'Remove from knowledge graph', readOnlyHint: false, destructiveHint: true } }
      )
    ]
  })
}
