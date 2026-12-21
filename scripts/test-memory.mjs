// Smoke test for the memory store using plain Node (needs Ollama running with nomic-embed-text).
// Run: npm run test:memory
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MemoryStore } from '../src/main/memory/store.ts'

const dir = mkdtempSync(join(tmpdir(), 'lilith-memory-test-'))
const assert = (cond, msg) => { if (!cond) { console.error('FAIL:', msg); process.exitCode = 1 } else console.log('ok  -', msg) }

try {
  const mem = new MemoryStore(dir)
  await mem.open()
  const a = await mem.remember('The user loves strong black coffee in the morning', 'preference', 4)
  await mem.remember('The user is learning to play the piano', 'hobby', 3)
  await mem.remember("The user's sister is called Sam and lives in Lisbon", 'people', 5)
  const dup = await mem.remember('The user loves strong black coffee in the mornings', 'preference', 4)
  assert(dup.updated && dup.id === a.id, 'restated fact updates the existing one')
  assert((await mem.stats()).facts === 3, 'three distinct facts stored')

  const r = await mem.recall('what drink should I make them?')
  assert(r.facts[0]?.text.includes('coffee'), `coffee fact recalled first (got: ${r.facts[0]?.text})`)
  const fam = await mem.recall('who is in their family')
  assert(fam.facts.some((f) => f.text.includes('Sam')), 'family fact recalled')

  await mem.recordEpisode('11111111-1111-1111-1111-111111111111', 'Can you help me plan a trip to Lisbon?', 'Of course! When are you thinking of going?')
  const ep = await mem.recall('that Portugal trip we talked about')
  assert(ep.episodes.length === 1, 'past conversation recalled')
  const ex = await mem.recall('that Portugal trip', { excludeSession: '11111111-1111-1111-1111-111111111111' })
  assert(ex.episodes.length === 0, 'current session excluded from episode recall')

  assert((await mem.coreFacts()).length === 2, 'core facts = importance >= 4')
  assert(await mem.forget(a.id), 'forget removes a fact')
  assert((await mem.stats()).facts === 2, 'two facts left')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
