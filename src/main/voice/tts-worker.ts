// Kokoro text-to-speech, running in an Electron utility process so synthesis never
// blocks the app. Kokoro-82M is open-source (Apache 2.0) and runs fully on this Mac.
//
// in:  { type: 'init', cacheDir, dtype }
//      { type: 'speak', id, text, voice, speed }
//      { type: 'cancel' }
//      { type: 'warm' }                     load the model now
// out: { type: 'status', state: 'loading' | 'ready' | 'error', progress?, error? }
//      { type: 'audio', id, sampleRate, samples: Float32Array }
//      { type: 'done', id }

import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

type InMessage =
  | { type: 'init'; cacheDir: string; dtype: 'q8' | 'fp32' }
  | { type: 'speak'; id: string; text: string; voice: string; speed: number }
  | { type: 'cancel' }
  | { type: 'warm' }

interface Kokoro {
  generate(text: string, opts: { voice: string; speed: number }): Promise<{ audio: Float32Array; sampling_rate: number }>
}

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX'
const port = process.parentPort
const post = (msg: unknown) => port.postMessage(msg)

let ttsPromise: Promise<Kokoro> | null = null
let init: Extract<InMessage, { type: 'init' }> | null = null
const queue: Extract<InMessage, { type: 'speak' }>[] = []
let generation = 0
let working = false

async function loadKokoro(): Promise<Kokoro> {
  if (!init) throw new Error('Voice worker was not initialised')
  post({ type: 'status', state: 'loading', progress: 0 })
  // kokoro-js ships its own copy of transformers.js; point that copy's model cache at Lilith's folder.
  const req = createRequire(import.meta.url)
  const kokoroCjs = req.resolve('kokoro-js')
  const transformersCjs = createRequire(kokoroCjs).resolve('@huggingface/transformers')
  const transformers = await import(pathToFileURL(transformersCjs.replace(/\.cjs$/, '.mjs')).href)
  transformers.env.cacheDir = init.cacheDir
  const { KokoroTTS } = await import(pathToFileURL(kokoroCjs.replace(/\.cjs$/, '.js')).href)

  let lastSent = 0
  const tts = await KokoroTTS.from_pretrained(MODEL_ID, {
    dtype: init.dtype,
    device: 'cpu',
    progress_callback: (p: { status: string; file?: string; progress?: number }) => {
      if (p.status === 'progress' && p.file?.endsWith('.onnx') && typeof p.progress === 'number' && p.progress - lastSent >= 2) {
        lastSent = p.progress
        post({ type: 'status', state: 'loading', progress: p.progress / 100 })
      }
    }
  })
  post({ type: 'status', state: 'ready' })
  return tts as Kokoro
}

async function work(): Promise<void> {
  if (working) return
  working = true
  try {
    while (queue.length) {
      const job = queue.shift()!
      const gen = generation
      try {
        ttsPromise ??= loadKokoro()
        const tts = await ttsPromise
        const out = await tts.generate(job.text, { voice: job.voice, speed: job.speed })
        if (gen !== generation) continue // cancelled while generating
        post({ type: 'audio', id: job.id, sampleRate: out.sampling_rate, samples: out.audio })
        post({ type: 'done', id: job.id })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        if (!ttsPromise || /fetch|network|ENOTFOUND|EAI_AGAIN/i.test(message)) ttsPromise = null
        post({ type: 'status', state: 'error', error: message })
        post({ type: 'done', id: job.id })
      }
    }
  } finally {
    working = false
  }
}

port.on('message', (event: { data: InMessage }) => {
  const msg = event.data
  if (msg.type === 'init') init = msg
  else if (msg.type === 'warm') {
    ttsPromise ??= loadKokoro()
    ttsPromise.catch((err: unknown) => {
      ttsPromise = null
      post({ type: 'status', state: 'error', error: err instanceof Error ? err.message : String(err) })
    })
  } else if (msg.type === 'cancel') {
    generation++
    queue.length = 0
  } else if (msg.type === 'speak') {
    queue.push(msg)
    void work()
  }
})
