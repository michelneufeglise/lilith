// Local embeddings through Ollama (free, private). Default model: nomic-embed-text (768 dims).

const OLLAMA_URL = process.env.LILITH_OLLAMA_URL ?? 'http://127.0.0.1:11434'
export const EMBED_MODEL = process.env.LILITH_EMBED_MODEL ?? 'nomic-embed-text'
export const EMBED_DIMS = Number(process.env.LILITH_EMBED_DIMS ?? 768)

/** nomic-embed-text expects task prefixes; they noticeably improve retrieval. */
export type EmbedKind = 'document' | 'query'

export async function embed(texts: string[], kind: EmbedKind): Promise<number[][]> {
  const prefix = EMBED_MODEL.startsWith('nomic') ? (kind === 'query' ? 'search_query: ' : 'search_document: ') : ''
  const res = await fetch(`${OLLAMA_URL}/api/embed`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: EMBED_MODEL, input: texts.map((t) => prefix + t) }),
    signal: AbortSignal.timeout(30_000)
  })
  if (!res.ok) throw new Error(`Ollama embeddings failed (${res.status}): ${await res.text()}`)
  const body = (await res.json()) as { embeddings?: number[][] }
  if (!body.embeddings || body.embeddings.length !== texts.length) throw new Error('Ollama returned no embeddings')
  return body.embeddings
}

export async function embedOne(text: string, kind: EmbedKind): Promise<number[]> {
  const [vector] = await embed([text], kind)
  return vector
}

export async function embeddingsAvailable(): Promise<boolean> {
  try {
    await embedOne('ping', 'query')
    return true
  } catch {
    return false
  }
}
