// Exercises the knowledge graph against the local Neo4j.
// It changes Lilith's own character node, so it only runs on an empty graph and wipes
// the graph afterwards; Lilith re-seeds herself on her next start.
// Usage: node scripts/test-graph.mjs
import { homedir } from 'node:os'
import { join } from 'node:path'
import { KnowledgeGraph, readGraphConfig } from '../src/main/graph/graph.ts'

const cfg = readGraphConfig(join(homedir(), 'Library/Application Support/Lilith/neo4j.json'))
const g = new KnowledgeGraph(cfg)
let failed = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok ' : 'FAIL'} - ${name}${extra ? `: ${extra}` : ''}`)
  if (!ok) failed++
}

await g.open('Alex')
check('connected', g.available)
const start = await g.stats()
if (start.entities > 1 || start.conversations > 0) {
  console.error('The graph already holds Lilith\'s real memories, so the test will not run (it would wipe them).')
  await g.close()
  process.exit(2)
}
console.log(await g.learn({
  entities: [
    { name: 'ZzSam', kind: 'person', summary: "Alex's sister, loves books" },
    { name: 'ZzLisbon', kind: 'place' },
    { name: 'ZzPiano', kind: 'interest', summary: 'Alex plays piano' }
  ],
  relations: [
    { from: 'me', type: 'sister', to: 'ZzSam' },
    { from: 'ZzSam', type: 'lives in', to: 'ZzLisbon' },
    { from: 'me', type: 'plays', to: 'ZzPiano', note: 'lessons on Thursdays' }
  ]
}))
const sam = await g.explore('zzsam')
check('explore finds Sam and her links', sam.length === 3, JSON.stringify(sam))
check('relation type normalised', sam.some((l) => l.includes('LIVES_IN')))
const ctx = await g.contextFor('Should I visit zzsam this weekend?')
check('message mention pulls graph context', ctx.some((l) => l.includes('ZzLisbon')), JSON.stringify(ctx))
check('no false mention', (await g.contextFor('nothing relevant here')).length === 0)
await g.learn({ entities: [{ name: 'ZzSam', kind: 'Organization' }] })
const relabeled = await g.explore('ZzSam')
check('kind change replaces the label', relabeled[0].includes('(Organization)'))
const before = await g.character()
check('character has seed traits', before.includes('warmth') && before.includes('just met'), before.split('\n')[0].slice(0, 120))
await g.applyReflection({
  trait_changes: [{ trait: 'wit', delta: 0.5, why: 'test' }],
  new_traits: [{ name: 'zzfondness for pianos', description: 'test trait', strength: 0.9 }],
  opinions: [{ topic: 'zz test topic', stance: 'fine' }],
  moment: { summary: 'zz test moment' },
  diary: 'zz test diary',
  bond: { familiarity_delta: 1, trust_delta: 0.02 }
})
const after = await g.character()
check('trait change clamped to +0.05', after.includes('wit 0.55'), after.split('\n')[0].slice(0, 200))
check('new trait capped at 0.3', after.includes('zzfondness for pianos 0.30'))
check('opinion, moment and diary appear', after.includes('zz test topic') && after.includes('zz test moment') && after.includes('zz test diary'))
check('one conversation counted', after.includes('1 conversations'))
const stats = await g.stats()
check('stats', stats.ok && stats.entities >= 4 && stats.relations >= 3, JSON.stringify(stats))
console.log(await g.forget('me', { type: 'plays', to: 'ZzPiano' }))
for (const n of ['ZzSam', 'ZzLisbon', 'ZzPiano']) await g.forget(n)
check('cleanup', (await g.explore('ZzSam')).length === 0)
// Wipe the test's traces, including the reflection applied to Lilith (she re-seeds on next start).
await g['run']('MATCH (n) DETACH DELETE n')
await g.close()
console.log(failed ? `${failed} check(s) failed` : 'all checks passed')
process.exit(failed ? 1 : 0)
