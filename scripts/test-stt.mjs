// Feeds a 16 kHz mono Int16 WAV through the native speech helper and prints the transcript.
// Usage: node scripts/test-stt.mjs <file.wav> [locale]
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const [file, locale = 'en-US'] = process.argv.slice(2)
const wav = readFileSync(file)
const dataAt = wav.indexOf('data') + 8
const pcm = wav.subarray(dataAt)
const helper = spawn(new URL('../native/lilith-stt/.build/release/lilith-stt', import.meta.url).pathname, { stdio: ['pipe', 'pipe', 'inherit'] })
const send = (o) => helper.stdin.write(JSON.stringify(o) + '\n')
const t0 = Date.now()
createInterface({ input: helper.stdout }).on('line', (line) => {
  const ev = JSON.parse(line)
  if (ev.ev === 'partial') return
  console.log(`[${Date.now() - t0}ms]`, line)
  if (ev.ev === 'started') {
    for (let i = 0; i < pcm.length; i += 3200) send({ op: 'audio', pcm: pcm.subarray(i, i + 3200).toString('base64') })
    send({ op: 'audio', pcm: Buffer.alloc(16000).toString('base64') }) // half a second of silence
    send({ op: 'stop' })
  }
  if (ev.ev === 'final' || ev.ev === 'error') helper.stdin.end()
})
send({ op: 'start', locale, words: ['Lilith', 'Alex'] })
