// Lilith's voice in the window.
//   Speaker: plays the speech Kokoro synthesizes (in its own process) and measures its level.
//   Mic:     captures your microphone, resamples to 16 kHz Int16 and streams it to Apple's
//            on-device recognizer (through the main process).

import type { AudioChunk } from '@shared/types'
import { bridge } from './bridge'

const rms = (data: Float32Array): number => {
  let sum = 0
  for (let i = 0; i < data.length; i++) sum += data[i] * data[i]
  return Math.sqrt(sum / data.length)
}

export class Speaker {
  private ctx: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private scratch = new Float32Array(1024)
  private nextTime = 0
  private playing = new Set<AudioBufferSourceNode>()
  /** Requested sentences whose audio has not arrived yet. */
  private pending = new Set<string>()
  /** Ids we still want to hear (stop() forgets them, so late audio is dropped). */
  private wanted = new Set<string>()
  private seq = 0
  private active = false
  onActiveChange: (active: boolean) => void = () => undefined

  constructor() {
    bridge.onAudio((chunk) => this.play(chunk))
    bridge.onEvent((event) => {
      if (event.type === 'tts-done') {
        this.pending.delete(event.id)
        this.update()
      }
    })
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' })
      this.analyser = this.ctx.createAnalyser()
      this.analyser.fftSize = 1024
      this.analyser.connect(this.ctx.destination)
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    return this.ctx
  }

  /** Queues one sentence. */
  say(text: string): void {
    const clean = text.trim()
    if (!clean) return
    this.ensureContext() // created during the user's gesture chain where possible
    const id = `s${++this.seq}`
    this.pending.add(id)
    this.wanted.add(id)
    this.update()
    void bridge.speak(id, clean).catch(() => {
      this.pending.delete(id)
      this.update()
    })
  }

  private play(chunk: AudioChunk): void {
    if (!this.wanted.delete(chunk.id)) return
    const ctx = this.ensureContext()
    const samples = chunk.samples instanceof Float32Array ? chunk.samples : new Float32Array(chunk.samples as ArrayLike<number>)
    if (!samples.length) return
    const buffer = ctx.createBuffer(1, samples.length, chunk.sampleRate)
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(this.analyser!)
    const start = Math.max(ctx.currentTime + 0.03, this.nextTime)
    source.start(start)
    // A short breath between sentences.
    this.nextTime = start + buffer.duration + 0.12
    this.playing.add(source)
    source.onended = () => {
      this.playing.delete(source)
      this.update()
    }
    this.update()
  }

  /** Stops speaking at once (barge-in, Stop, or a new message). */
  stop(): void {
    if (!this.pending.size && !this.playing.size) return
    void bridge.stopSpeaking()
    for (const s of this.playing) {
      s.onended = null
      try {
        s.stop()
      } catch {
        /* already stopped */
      }
    }
    this.playing.clear()
    this.pending.clear()
    this.wanted.clear()
    this.nextTime = 0
    this.update()
  }

  isActive(): boolean {
    return this.active
  }

  /** Loudness of her voice right now, 0..1. */
  level(): number {
    if (!this.analyser || !this.playing.size) return 0
    this.analyser.getFloatTimeDomainData(this.scratch)
    return Math.min(1, rms(this.scratch) * 5)
  }

  private update(): void {
    const active = this.pending.size > 0 || this.playing.size > 0
    if (active !== this.active) {
      this.active = active
      this.onActiveChange(active)
    }
  }
}

export class Mic {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private node: ScriptProcessorNode | null = null
  private current = 0
  private offset = 0

  get running(): boolean {
    return this.stream !== null
  }

  async start(onChunk: (pcm: Int16Array) => void): Promise<void> {
    this.stop()
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    })
    const ctx = new AudioContext()
    const source = ctx.createMediaStreamSource(stream)
    // ScriptProcessor keeps this dependency-free; ~85 ms buffers are plenty for dictation.
    const node = ctx.createScriptProcessor(4096, 1, 1)
    const silent = ctx.createGain()
    silent.gain.value = 0
    const ratio = ctx.sampleRate / 16000
    this.offset = 0

    node.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0)
      this.current = rms(input)
      // Downsample to 16 kHz by averaging each window of input samples.
      const out = new Int16Array(Math.ceil(input.length / ratio) + 1)
      let n = 0
      let t = this.offset
      while (t + ratio <= input.length) {
        const a = Math.floor(t)
        const b = Math.max(a + 1, Math.floor(t + ratio))
        let sum = 0
        for (let i = a; i < b; i++) sum += input[i]
        const v = Math.max(-1, Math.min(1, sum / (b - a)))
        out[n++] = v < 0 ? v * 0x8000 : v * 0x7fff
        t += ratio
      }
      this.offset = Math.max(0, t - input.length)
      if (n) onChunk(out.slice(0, n))
    }
    source.connect(node)
    node.connect(silent)
    silent.connect(ctx.destination)
    this.ctx = ctx
    this.stream = stream
    this.node = node
  }

  stop(): void {
    if (this.node) this.node.onaudioprocess = null
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close()
    this.ctx = null
    this.stream = null
    this.node = null
    this.current = 0
  }

  /** Loudness of your voice right now, 0..1. */
  level(): number {
    return this.stream ? Math.min(1, this.current * 8) : 0
  }
}

export const speaker = new Speaker()
export const mic = new Mic()
