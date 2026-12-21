// Lilith's voice in the main process:
//   - speaking: Kokoro in a utility process (tts-worker), audio streamed to the window
//   - listening: the native lilith-stt helper (Apple SpeechAnalyzer, on-device);
//     the window captures the microphone and streams 16 kHz audio through here.

import { app, systemPreferences, utilityProcess, type UtilityProcess } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import type { AudioChunk, LilithEvent, VoiceStatus } from '@shared/types'
import { loadSettings, pathIn } from '../store'

const here = fileURLToPath(new URL('.', import.meta.url))

export class Voice {
  private tts: UtilityProcess | null = null
  private stt: ChildProcessWithoutNullStreams | null = null
  private listening = false
  status: VoiceStatus = { tts: 'idle', stt: 'unavailable', locales: [] }

  constructor(
    private readonly emit: (event: LilithEvent) => void,
    private readonly sendAudio: (chunk: AudioChunk) => void
  ) {}

  private setStatus(patch: Partial<VoiceStatus>): void {
    this.status = { ...this.status, ...patch }
    this.emit({ type: 'voice-status', voice: this.status })
  }

  // ---------------- speaking (Kokoro) ----------------

  private ensureTts(): UtilityProcess {
    if (this.tts) return this.tts
    const cacheDir = pathIn('models')
    mkdirSync(cacheDir, { recursive: true })
    const child = utilityProcess.fork(join(here, 'tts-worker.js'), [], { serviceName: 'Lilith voice', stdio: 'inherit' })
    child.postMessage({ type: 'init', cacheDir, dtype: 'q8' })
    child.on('message', (msg: { type: string; [k: string]: unknown }) => {
      if (msg.type === 'status') {
        this.setStatus({
          tts: msg.state as VoiceStatus['tts'],
          ttsProgress: msg.progress as number | undefined,
          ttsError: msg.state === 'error' ? friendlyTtsError(String(msg.error)) : undefined
        })
      } else if (msg.type === 'audio') {
        this.sendAudio({ id: String(msg.id), sampleRate: Number(msg.sampleRate), samples: msg.samples as Float32Array })
      } else if (msg.type === 'done') {
        this.emit({ type: 'tts-done', id: String(msg.id) })
      }
    })
    child.on('exit', () => {
      this.tts = null
      if (this.status.tts !== 'error') this.setStatus({ tts: 'idle' })
    })
    this.tts = child
    return child
  }

  /** Loads Kokoro in the background so her first sentence isn't delayed (first run downloads it). */
  warm(): void {
    this.ensureTts().postMessage({ type: 'warm' })
  }

  speak(id: string, text: string): void {
    const clean = text.trim()
    if (!clean) {
      this.emit({ type: 'tts-done', id })
      return
    }
    const s = loadSettings()
    this.ensureTts().postMessage({ type: 'speak', id, text: clean.slice(0, 1000), voice: s.ttsVoice, speed: s.ttsSpeed })
  }

  stopSpeaking(): void {
    this.tts?.postMessage({ type: 'cancel' })
  }

  // ---------------- listening (Apple SpeechAnalyzer) ----------------

  private helperPath(): string {
    return app.isPackaged
      ? join(process.resourcesPath, 'lilith-stt')
      : join(app.getAppPath(), 'native/lilith-stt/.build/release/lilith-stt')
  }

  /** Starts the helper and asks which languages it understands. */
  initStt(): void {
    if (this.stt) return
    const path = this.helperPath()
    if (!existsSync(path)) {
      this.setStatus({ stt: 'unavailable', sttError: 'The speech helper is not built yet. Run: npm run build:stt' })
      return
    }
    const child = spawn(path, [], { stdio: ['pipe', 'pipe', 'pipe'] })
    child.stderr.on('data', (d) => console.error('[lilith-stt]', String(d).trimEnd()))
    createInterface({ input: child.stdout }).on('line', (line) => this.onSttLine(line))
    child.on('exit', (code) => {
      this.stt = null
      this.listening = false
      if (code) this.setStatus({ stt: 'error', sttError: `Speech helper stopped (code ${code}).` })
    })
    child.stdin.on('error', () => undefined)
    this.stt = child
    this.setStatus({ stt: 'ready', sttError: undefined })
    this.send({ op: 'locales' })
    this.send({ op: 'prepare', locale: loadSettings().listenLocale })
  }

  private send(msg: unknown): void {
    if (this.stt?.stdin.writable) this.stt.stdin.write(JSON.stringify(msg) + '\n')
  }

  private onSttLine(line: string): void {
    let ev: { ev: string; [k: string]: unknown }
    try {
      ev = JSON.parse(line)
    } catch {
      return
    }
    switch (ev.ev) {
      case 'locales':
        this.setStatus({ locales: ev.locales as string[] })
        break
      case 'preparing':
        this.setStatus({ stt: 'preparing', sttProgress: Number(ev.progress) })
        break
      case 'ready':
        this.setStatus({ stt: 'ready', sttProgress: undefined, sttError: undefined })
        break
      case 'partial':
        if (this.listening) this.emit({ type: 'stt-partial', text: String(ev.text ?? '') })
        break
      case 'final':
        this.listening = false
        this.emit({ type: 'stt-final', text: String(ev.text ?? '') })
        break
      case 'error':
        this.setStatus({ sttError: String(ev.message) })
        this.emit({ type: 'error', message: String(ev.message) })
        break
    }
  }

  async listenStart(): Promise<void> {
    if (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('microphone') !== 'granted') {
      const ok = await systemPreferences.askForMediaAccess('microphone')
      if (!ok) throw new Error('Lilith needs microphone access. Allow it in System Settings › Privacy & Security › Microphone.')
    }
    this.initStt()
    if (!this.stt) throw new Error(this.status.sttError ?? 'Speech recognition is not available.')
    this.stopSpeaking()
    const s = loadSettings()
    const words = ['Lilith', ...s.userName.split(/\s+/).filter(Boolean)]
    this.listening = true
    this.send({ op: 'start', locale: s.listenLocale, words })
  }

  mic(chunk: ArrayBufferView): void {
    if (this.listening) this.send({ op: 'audio', pcm: Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength).toString('base64') })
  }

  listenStop(): void {
    if (this.listening) this.send({ op: 'stop' })
  }

  listenCancel(): void {
    if (!this.listening) return
    this.listening = false
    this.send({ op: 'cancel' })
  }

  /** Re-check the model for a newly chosen language. */
  localeChanged(): void {
    this.send({ op: 'prepare', locale: loadSettings().listenLocale })
  }

  dispose(): void {
    this.tts?.kill()
    this.stt?.kill()
  }
}

function friendlyTtsError(message: string): string {
  if (/fetch|network|ENOTFOUND|EAI_AGAIN/i.test(message)) {
    return "Couldn't download Lilith's voice (about 90 MB, first time only). Check your internet connection and try again."
  }
  return `Voice error: ${message}`
}
