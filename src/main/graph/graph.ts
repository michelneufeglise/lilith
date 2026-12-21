// Lilith's knowledge graph in Neo4j: the people, places and things in your life, how
// they connect, and Lilith herself: her traits, opinions, shared moments and her bond
// with you, all of which change slowly as you talk.
//
// Kept free of Electron imports so it can be tested with plain Node.
//
// Shape:
//   (:Entity:Person|Place|Organization|Interest|Project|Event|Thing {key, name, kind, summary, mentions})
//   (:Entity:Person {key:'__me__', isUser:true})          you
//   (a:Entity)-[:RELATION_TYPE {note, since, updated_at}]->(b:Entity)
//   (:Lilith {key:'lilith', born_at, conversations})
//   (:Lilith)-[:HAS_TRAIT {strength}]->(:Trait {name, description})
//   (:Lilith)-[:HOLDS {since}]->(:Opinion {topic, stance})
//   (:Lilith)-[:SHARED]->(:Moment {summary, at})-[:WITH]->(you)
//   (:Lilith)-[:BOND {familiarity, trust, conversations, since}]->(you)
//   (:Lilith)-[:WROTE]->(:Reflection {text, at})

import neo4j, { type Driver } from 'neo4j-driver'
import { readFileSync } from 'node:fs'

export const KINDS = ['Person', 'Place', 'Organization', 'Interest', 'Project', 'Event', 'Thing'] as const
export type Kind = (typeof KINDS)[number]

export const ME = '__me__'

export interface GraphConfig {
  url: string
  user: string
  password: string
}

export interface LearnInput {
  entities?: { name: string; kind: string; summary?: string }[]
  relations?: { from: string; type: string; to: string; note?: string }[]
}

export interface Reflection {
  trait_changes?: { trait: string; delta: number; why?: string }[]
  new_traits?: { name: string; description: string; strength?: number }[]
  opinions?: { topic: string; stance: string }[]
  moment?: { summary: string } | null
  diary?: string
  bond?: { familiarity_delta?: number; trust_delta?: number }
}

export interface GraphStats {
  ok: boolean
  entities: number
  relations: number
  traits: number
  conversations: number
  error?: string
}

/** Lilith's starting character. Reflection nudges these over time. */
const SEED_TRAITS: [string, string, number][] = [
  ['warmth', 'caring, affectionate, glad to see you', 0.7],
  ['curiosity', 'asks about your life and follows threads', 0.65],
  ['wit', 'dry, playful humour', 0.5],
  ['directness', 'says what she thinks, kindly', 0.5],
  ['playfulness', 'teases gently, enjoys a bit of mischief', 0.4],
  ['patience', 'calm when things are hard or slow', 0.6]
]

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const keyOf = (name: string) => (name.trim().toLowerCase() === 'me' || name.trim().toLowerCase() === 'user' ? ME : name.trim().toLowerCase().replace(/\s+/g, ' '))
const kindOf = (kind: string): Kind => KINDS.find((k) => k.toLowerCase() === kind.trim().toLowerCase()) ?? 'Thing'
const relType = (type: string): string => {
  const t = type
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
  if (!/^[A-Z][A-Z0-9_]*$/.test(t)) throw new Error(`Not a usable relation type: ${type}`)
  return t
}

export function readGraphConfig(file: string): GraphConfig | null {
  if (process.env.LILITH_NEO4J_URL && process.env.LILITH_NEO4J_PASSWORD) {
    return { url: process.env.LILITH_NEO4J_URL, user: process.env.LILITH_NEO4J_USER ?? 'neo4j', password: process.env.LILITH_NEO4J_PASSWORD }
  }
  try {
    const c = JSON.parse(readFileSync(file, 'utf8')) as Partial<GraphConfig>
    return c.url && c.password ? { url: c.url, user: c.user ?? 'neo4j', password: c.password } : null
  } catch {
    return null
  }
}

export class KnowledgeGraph {
  private driver: Driver | null = null
  private names: { key: string; name: string }[] = []
  private ready = false
  private readonly config: GraphConfig | null

  constructor(config: GraphConfig | null) {
    this.config = config
  }

  get available(): boolean {
    return this.ready
  }

  private async run<T = Record<string, unknown>>(cypher: string, params: Record<string, unknown> = {}): Promise<T[]> {
    if (!this.driver) throw new Error('The knowledge graph is not connected.')
    const result = await this.driver.executeQuery(cypher, params, { database: 'neo4j' })
    return result.records.map((r) => r.toObject() as T)
  }

  /** Connects, creates constraints and seeds Lilith on first run. Safe to call again. */
  async open(userName = ''): Promise<void> {
    if (!this.config) throw new Error('No Neo4j settings found (neo4j.json).')
    if (!this.driver) {
      this.driver = neo4j.driver(this.config.url, neo4j.auth.basic(this.config.user, this.config.password), {
        disableLosslessIntegers: true,
        connectionTimeout: 4000,
        maxConnectionPoolSize: 5
      })
    }
    await this.driver.verifyConnectivity()
    await this.run('CREATE CONSTRAINT entity_key IF NOT EXISTS FOR (e:Entity) REQUIRE e.key IS UNIQUE')
    await this.run('CREATE CONSTRAINT trait_name IF NOT EXISTS FOR (t:Trait) REQUIRE t.name IS UNIQUE')
    await this.run('CREATE CONSTRAINT lilith_key IF NOT EXISTS FOR (l:Lilith) REQUIRE l.key IS UNIQUE')
    await this.run(
      `MERGE (me:Entity:Person {key: $me})
         ON CREATE SET me.isUser = true, me.kind = 'Person', me.name = coalesce(nullif($userName, ''), 'Me'), me.created_at = timestamp(), me.mentions = 0
       SET me.name = CASE WHEN $userName <> '' THEN $userName ELSE me.name END
       MERGE (l:Lilith {key: 'lilith'})
         ON CREATE SET l.name = 'Lilith', l.born_at = timestamp(), l.conversations = 0
       MERGE (l)-[b:BOND]->(me)
         ON CREATE SET b.familiarity = 0.05, b.trust = 0.3, b.conversations = 0, b.since = timestamp()`,
      { me: ME, userName: userName.trim() }
    )
    const traits = await this.run<{ n: number }>("MATCH (:Lilith {key:'lilith'})-[:HAS_TRAIT]->(t) RETURN count(t) AS n")
    if (!traits[0]?.n) {
      await this.run(
        `MATCH (l:Lilith {key:'lilith'})
         UNWIND $traits AS t
         MERGE (tr:Trait {name: t[0]}) SET tr.description = t[1]
         MERGE (l)-[h:HAS_TRAIT]->(tr) SET h.strength = t[2], h.updated_at = timestamp()`,
        { traits: SEED_TRAITS }
      )
    }
    await this.refreshNames()
    this.ready = true
  }

  async close(): Promise<void> {
    this.ready = false
    await this.driver?.close()
    this.driver = null
  }

  private async refreshNames(): Promise<void> {
    this.names = await this.run<{ key: string; name: string }>("MATCH (e:Entity) WHERE e.key <> $me RETURN e.key AS key, e.name AS name", { me: ME })
  }

  /** Adds or updates people, places, things and how they connect. */
  async learn(input: LearnInput): Promise<string> {
    const entities = (input.entities ?? []).filter((e) => e.name?.trim()).slice(0, 30)
    for (const e of entities) {
      const key = keyOf(e.name)
      const kind = key === ME ? 'Person' : kindOf(e.kind)
      // Labels can't be parameters; kind comes from a fixed list.
      await this.run(
        `MERGE (n:Entity {key: $key})
           ON CREATE SET n.name = $name, n.created_at = timestamp(), n.mentions = 0
         REMOVE n:${KINDS.join(':')}
         SET n:${kind}, n.kind = $kind, n.updated_at = timestamp(), n.mentions = coalesce(n.mentions, 0) + 1,
             n.summary = CASE WHEN $summary <> '' THEN $summary ELSE n.summary END`,
        { key, name: e.name.trim(), kind, summary: (e.summary ?? '').trim().slice(0, 400) }
      )
    }
    let linked = 0
    for (const r of (input.relations ?? []).slice(0, 30)) {
      if (!r.from?.trim() || !r.to?.trim() || !r.type?.trim()) continue
      const type = relType(r.type)
      await this.run(
        `MERGE (a:Entity {key: $from}) ON CREATE SET a.name = $fromName, a.kind = 'Thing', a:Thing, a.created_at = timestamp(), a.mentions = 1
         MERGE (b:Entity {key: $to})   ON CREATE SET b.name = $toName, b.kind = 'Thing', b:Thing, b.created_at = timestamp(), b.mentions = 1
         MERGE (a)-[rel:${type}]->(b)
           ON CREATE SET rel.since = timestamp()
         SET rel.updated_at = timestamp(), rel.note = CASE WHEN $note <> '' THEN $note ELSE rel.note END`,
        { from: keyOf(r.from), fromName: r.from.trim(), to: keyOf(r.to), toName: r.to.trim(), note: (r.note ?? '').trim().slice(0, 300) }
      )
      linked++
    }
    await this.refreshNames()
    return `Saved ${entities.length} ${entities.length === 1 ? 'entity' : 'entities'} and ${linked} ${linked === 1 ? 'connection' : 'connections'}.`
  }

  /** Everything directly connected to one entity, as readable lines. */
  async explore(name: string, limit = 25): Promise<string[]> {
    const rows = await this.run<{ name: string; kind: string; summary: string | null; lines: string[] }>(
      `MATCH (e:Entity {key: $key})
       OPTIONAL MATCH (e)-[r]-(o:Entity)
       WITH e, r, o ORDER BY coalesce(r.updated_at, 0) DESC LIMIT $limit
       RETURN e.name AS name, e.kind AS kind, e.summary AS summary,
              collect(CASE WHEN r IS NULL THEN null
                           WHEN startNode(r) = e THEN e.name + ' ' + type(r) + ' ' + o.name + coalesce(' (' + r.note + ')', '')
                           ELSE o.name + ' ' + type(r) + ' ' + e.name + coalesce(' (' + r.note + ')', '') END) AS lines`,
      { key: keyOf(name), limit: neo4j.int(limit) }
    )
    const row = rows[0]
    if (!row) return []
    return [`${row.name} (${row.kind})${row.summary ? `: ${row.summary}` : ''}`, ...row.lines.filter(Boolean)]
  }

  /** Removes a connection, or a whole entity when no relation is given. */
  async forget(name: string, relation?: { type: string; to: string }): Promise<string> {
    if (relation) {
      const rows = await this.run<{ n: number }>(`MATCH (:Entity {key: $from})-[r:${relType(relation.type)}]->(:Entity {key: $to}) DELETE r RETURN count(r) AS n`, {
        from: keyOf(name),
        to: keyOf(relation.to)
      })
      return rows[0]?.n ? 'Connection removed.' : 'No such connection.'
    }
    if (keyOf(name) === ME) throw new Error('The user node itself cannot be removed.')
    const rows = await this.run<{ n: number }>('MATCH (e:Entity {key: $key}) DETACH DELETE e RETURN count(e) AS n', { key: keyOf(name) })
    await this.refreshNames()
    return rows[0]?.n ? `Forgot ${name}.` : `Nothing called ${name} in the graph.`
  }

  /** Graph knowledge about anything the message mentions by name. */
  async contextFor(text: string, maxEntities = 4): Promise<string[]> {
    if (!this.ready) return []
    const lower = ` ${text.toLowerCase()} `
    const mentioned = this.names
      .filter((n) => n.key.length >= 3 && new RegExp(`[^\\p{L}\\p{N}]${n.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\p{L}\\p{N}]`, 'u').test(lower))
      .slice(0, maxEntities)
    const lines: string[] = []
    for (const m of mentioned) lines.push(...(await this.explore(m.name, 8)))
    return [...new Set(lines)]
  }

  /** Who Lilith is right now, in words for her system prompt. */
  async character(): Promise<string> {
    if (!this.ready) return ''
    const [core] = await this.run<{
      traits: { name: string; description: string; strength: number }[]
      bond: { familiarity: number; trust: number; conversations: number; since: number } | null
      born: number
    }>(
      `MATCH (l:Lilith {key:'lilith'})
       OPTIONAL MATCH (l)-[h:HAS_TRAIT]->(t:Trait)
       WITH l, collect({name: t.name, description: t.description, strength: h.strength}) AS traits
       OPTIONAL MATCH (l)-[b:BOND]->(:Entity {key: $me})
       RETURN traits, CASE WHEN b IS NULL THEN null ELSE {familiarity: b.familiarity, trust: b.trust, conversations: b.conversations, since: b.since} END AS bond, l.born_at AS born`,
      { me: ME }
    )
    const opinions = await this.run<{ topic: string; stance: string }>(
      "MATCH (:Lilith {key:'lilith'})-[h:HOLDS]->(o:Opinion) RETURN o.topic AS topic, o.stance AS stance ORDER BY h.since DESC LIMIT 8"
    )
    const moments = await this.run<{ summary: string; at: number }>(
      "MATCH (:Lilith {key:'lilith'})-[:SHARED]->(m:Moment) RETURN m.summary AS summary, m.at AS at ORDER BY m.at DESC LIMIT 5"
    )
    const diary = await this.run<{ text: string; at: number }>(
      "MATCH (:Lilith {key:'lilith'})-[:WROTE]->(r:Reflection) RETURN r.text AS text, r.at AS at ORDER BY r.at DESC LIMIT 3"
    )
    if (!core) return ''
    const traits = [...core.traits].filter((t) => t.name).sort((a, b) => b.strength - a.strength)
    const lines: string[] = []
    lines.push(
      `Your traits right now, strength 0 to 1 (they grow from your conversations; let the strong ones show): ${traits.map((t) => `${t.name} ${t.strength.toFixed(2)} (${t.description})`).join('; ')}.`
    )
    if (core.bond) {
      const f = core.bond.familiarity
      const closeness = f >= 0.8 ? 'You know each other deeply.' : f >= 0.55 ? 'You know each other well.' : f >= 0.3 ? 'You are getting to know each other.' : 'You have only just met; be curious about them.'
      const days = Math.max(1, Math.round((Date.now() - (core.bond.since ?? core.born)) / 86_400_000))
      lines.push(`${closeness} You have had ${core.bond.conversations} conversations over ${days} day${days === 1 ? '' : 's'}. Trust: ${core.bond.trust.toFixed(2)} of 1.`)
    }
    if (opinions.length) lines.push(`Opinions you have formed: ${opinions.map((o) => `${o.topic}: ${o.stance}`).join('; ')}.`)
    if (moments.length) lines.push(`Moments you share: ${moments.map((m) => m.summary).join('; ')}.`)
    if (diary.length) lines.push(`Your recent private reflections: ${diary.map((d) => `"${d.text}"`).join(' ')}`)
    return lines.join('\n')
  }

  /** Applies what Lilith concluded about herself after a conversation. Changes are small by design. */
  async applyReflection(r: Reflection): Promise<void> {
    const now = Date.now()
    for (const c of (r.trait_changes ?? []).slice(0, 6)) {
      if (!c.trait || typeof c.delta !== 'number' || !Number.isFinite(c.delta)) continue
      await this.run(
        `MATCH (:Lilith {key:'lilith'})-[h:HAS_TRAIT]->(t:Trait {name: $name})
         SET h.strength = CASE WHEN h.strength + $delta > 1 THEN 1.0 WHEN h.strength + $delta < 0.05 THEN 0.05 ELSE h.strength + $delta END,
             h.updated_at = $now, h.last_why = $why`,
        { name: c.trait.trim().toLowerCase(), delta: clamp(c.delta, -0.05, 0.05), why: (c.why ?? '').slice(0, 200), now }
      )
    }
    for (const t of (r.new_traits ?? []).slice(0, 1)) {
      if (!t.name?.trim() || !t.description?.trim()) continue
      await this.run(
        `MATCH (l:Lilith {key:'lilith'})
         MERGE (tr:Trait {name: $name}) ON CREATE SET tr.description = $description
         MERGE (l)-[h:HAS_TRAIT]->(tr) ON CREATE SET h.strength = $strength, h.since = $now
         SET h.updated_at = $now`,
        { name: t.name.trim().toLowerCase().slice(0, 30), description: t.description.trim().slice(0, 120), strength: clamp(t.strength ?? 0.2, 0.05, 0.3), now }
      )
    }
    for (const o of (r.opinions ?? []).slice(0, 3)) {
      if (!o.topic?.trim() || !o.stance?.trim()) continue
      await this.run(
        `MATCH (l:Lilith {key:'lilith'})
         MERGE (op:Opinion {topic: $topic})
         SET op.stance = $stance, op.updated_at = $now
         MERGE (l)-[h:HOLDS]->(op) ON CREATE SET h.since = $now`,
        { topic: o.topic.trim().toLowerCase().slice(0, 80), stance: o.stance.trim().slice(0, 200), now }
      )
    }
    if (r.moment?.summary?.trim()) {
      await this.run(
        `MATCH (l:Lilith {key:'lilith'}), (me:Entity {key: $me})
         CREATE (l)-[:SHARED]->(m:Moment {summary: $summary, at: $now})-[:WITH]->(me)`,
        { me: ME, summary: r.moment.summary.trim().slice(0, 240), now }
      )
    }
    if (r.diary?.trim()) {
      await this.run("MATCH (l:Lilith {key:'lilith'}) CREATE (l)-[:WROTE]->(:Reflection {text: $text, at: $now})", { text: r.diary.trim().slice(0, 400), now })
    }
    await this.run(
      `MATCH (l:Lilith {key:'lilith'})-[b:BOND]->(:Entity {key: $me})
       SET l.conversations = coalesce(l.conversations, 0) + 1,
           b.conversations = coalesce(b.conversations, 0) + 1,
           b.familiarity = CASE WHEN b.familiarity + $fam > 1 THEN 1.0 ELSE b.familiarity + $fam END,
           b.trust = CASE WHEN b.trust + $trust > 1 THEN 1.0 WHEN b.trust + $trust < 0 THEN 0.0 ELSE b.trust + $trust END,
           b.updated_at = $now`,
      { me: ME, fam: clamp(r.bond?.familiarity_delta ?? 0.01, 0, 0.05), trust: clamp(r.bond?.trust_delta ?? 0, -0.05, 0.05), now }
    )
  }

  async stats(): Promise<GraphStats> {
    if (!this.ready) return { ok: false, entities: 0, relations: 0, traits: 0, conversations: 0 }
    const [row] = await this.run<{ entities: number; relations: number; traits: number; conversations: number }>(
      `CALL { MATCH (e:Entity) RETURN count(e) AS entities }
       CALL { MATCH (:Entity)-[r]->(:Entity) RETURN count(r) AS relations }
       CALL { MATCH (:Lilith)-[h:HAS_TRAIT]->() RETURN count(h) AS traits }
       MATCH (l:Lilith {key:'lilith'})
       RETURN entities, relations, traits, coalesce(l.conversations, 0) AS conversations`
    )
    return { ok: true, ...(row ?? { entities: 0, relations: 0, traits: 0, conversations: 0 }) }
  }
}
