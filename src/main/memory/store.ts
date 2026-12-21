// Lilith's long-term memory: a local LanceDB vector database with two tables.
//   facts    - durable things Lilith chose to remember (preferences, people, projects, ...)
//   episodes - every exchange, stored automatically so she can recall past conversations
// No Electron imports here, so the store can be tested with plain Node.

import * as lancedb from '@lancedb/lancedb'
import { Field, FixedSizeList, Float32, Float64, Int32, Schema, Utf8 } from 'apache-arrow'
import { randomUUID } from 'node:crypto'
import { EMBED_DIMS, embedOne } from './embeddings.ts'

export interface Fact {
  id: string
  text: string
  category: string
  importance: number
  created_at: number
  updated_at: number
}

export interface Episode {
  id: string
  session_id: string
  user_text: string
  lilith_text: string
  created_at: number
}

export interface Recalled {
  facts: (Fact & { score: number })[]
  episodes: (Episode & { score: number })[]
}

const vectorField = () => new Field('vector', new FixedSizeList(EMBED_DIMS, new Field('item', new Float32(), true)), false)

const FACTS_SCHEMA = new Schema([
  new Field('id', new Utf8(), false),
  new Field('text', new Utf8(), false),
  new Field('category', new Utf8(), false),
  new Field('importance', new Int32(), false),
  new Field('created_at', new Float64(), false),
  new Field('updated_at', new Float64(), false),
  vectorField()
])

const EPISODES_SCHEMA = new Schema([
  new Field('id', new Utf8(), false),
  new Field('session_id', new Utf8(), false),
  new Field('user_text', new Utf8(), false),
  new Field('lilith_text', new Utf8(), false),
  new Field('created_at', new Float64(), false),
  vectorField()
])

/** Cosine distance below which a new fact counts as a restatement of an existing one. */
const DUPLICATE_DISTANCE = 0.1
/** Cosine distance above which a result is too unrelated to bring up. */
const RELEVANT_DISTANCE = 0.55
const MAX_EPISODE_CHARS = 2000

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s)
const sanitize = (s: string) => s.replace(/[^a-z0-9_-]/gi, '').toLowerCase()
const strip = <T extends Record<string, unknown>>(row: T) => {
  const { vector: _v, _distance, ...rest } = row as Record<string, unknown>
  return { ...rest, score: typeof _distance === 'number' ? Number((1 - _distance).toFixed(3)) : 0 }
}

export class MemoryStore {
  private db?: lancedb.Connection
  private facts?: lancedb.Table
  private episodes?: lancedb.Table

  private readonly dir: string

  constructor(dir: string) {
    this.dir = dir
  }

  async open(): Promise<void> {
    if (this.db) return
    this.db = await lancedb.connect(this.dir)
    const names = await this.db.tableNames()
    this.facts = names.includes('facts')
      ? await this.db.openTable('facts')
      : await this.db.createEmptyTable('facts', FACTS_SCHEMA)
    this.episodes = names.includes('episodes')
      ? await this.db.openTable('episodes')
      : await this.db.createEmptyTable('episodes', EPISODES_SCHEMA)
  }

  private get t() {
    if (!this.facts || !this.episodes) throw new Error('MemoryStore.open() was not called')
    return { facts: this.facts, episodes: this.episodes }
  }

  async stats(): Promise<{ facts: number; episodes: number }> {
    return { facts: await this.t.facts.countRows(), episodes: await this.t.episodes.countRows() }
  }

  /** Store a fact, or refresh it if Lilith already knows something nearly identical. */
  async remember(text: string, category = 'general', importance = 3): Promise<{ id: string; updated: boolean }> {
    const vector = await embedOne(text, 'document')
    const now = Date.now()
    const cat = sanitize(category) || 'general'
    const level = Math.min(5, Math.max(1, Math.round(importance)))
    const nearest = (await this.t.facts.vectorSearch(vector).distanceType('cosine').limit(1).toArray())[0]
    if (nearest && nearest._distance < DUPLICATE_DISTANCE) {
      // Same fact restated: replace it, keeping its id and creation time.
      await this.t.facts.delete(`id = '${sanitizeId(nearest.id)}'`)
      await this.t.facts.add([
        { id: nearest.id, text, category: cat, importance: level, created_at: nearest.created_at, updated_at: now, vector }
      ])
      return { id: nearest.id, updated: true }
    }
    const id = randomUUID()
    await this.t.facts.add([{ id, text, category: cat, importance: level, created_at: now, updated_at: now, vector }])
    return { id, updated: false }
  }

  /** Store one exchange so it can be recalled in later conversations. */
  async recordEpisode(sessionId: string, userText: string, lilithText: string): Promise<void> {
    const text = `User: ${userText}\nLilith: ${lilithText}`
    const vector = await embedOne(clip(text, MAX_EPISODE_CHARS * 2), 'document')
    await this.t.episodes.add([
      {
        id: randomUUID(),
        session_id: sessionId,
        user_text: clip(userText, MAX_EPISODE_CHARS),
        lilith_text: clip(lilithText, MAX_EPISODE_CHARS),
        created_at: Date.now(),
        vector
      }
    ])
  }

  async recall(query: string, opts: { facts?: number; episodes?: number; excludeSession?: string } = {}): Promise<Recalled> {
    const vector = await embedOne(query, 'query')
    const factRows = await this.t.facts.vectorSearch(vector).distanceType('cosine').limit(opts.facts ?? 6).toArray()
    let episodeQuery = this.t.episodes.vectorSearch(vector).distanceType('cosine').limit(opts.episodes ?? 4)
    if (opts.excludeSession) episodeQuery = episodeQuery.where(`session_id != '${sanitizeId(opts.excludeSession)}'`)
    const episodeRows = await episodeQuery.toArray()
    return {
      facts: factRows.filter((r) => r._distance < RELEVANT_DISTANCE).map((r) => strip(r) as Fact & { score: number }),
      episodes: episodeRows.filter((r) => r._distance < RELEVANT_DISTANCE).map((r) => strip(r) as Episode & { score: number })
    }
  }

  /** Every exchange of one conversation, oldest first (for Lilith's reflection). */
  async episodesForSession(sessionId: string, limit = 200): Promise<Episode[]> {
    const rows = (await this.t.episodes
      .query()
      .where(`session_id = '${sanitizeId(sessionId)}'`)
      .select(['id', 'session_id', 'user_text', 'lilith_text', 'created_at'])
      .limit(limit)
      .toArray()) as Episode[]
    return rows.sort((x, y) => x.created_at - y.created_at)
  }

  async listFacts(category?: string, limit = 50): Promise<Fact[]> {
    let q = this.t.facts.query().select(['id', 'text', 'category', 'importance', 'created_at', 'updated_at'])
    if (category) q = q.where(`category = '${sanitize(category)}'`)
    const rows = (await q.limit(limit).toArray()) as Fact[]
    return rows.sort((a, b) => b.importance - a.importance || b.updated_at - a.updated_at)
  }

  /** The most important facts, for Lilith's "always know this" context. */
  async coreFacts(limit = 12): Promise<Fact[]> {
    return (await this.listFacts(undefined, 500)).filter((f) => f.importance >= 4).slice(0, limit)
  }

  async forget(id: string): Promise<boolean> {
    const safe = sanitizeId(id)
    const before = await this.t.facts.countRows(`id = '${safe}'`)
    if (!before) return false
    await this.t.facts.delete(`id = '${safe}'`)
    return true
  }
}

function sanitizeId(id: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error(`Not a memory id: ${id}`)
  return id
}
