// The one place Lilith listens and speaks: it runs in the floating sphere's window
// (always alive, never throttled). Other windows send it commands through the main
// process and see its state as 'voice-state' events.

import { completeSentences, toSpeech } from '@shared/speech'
import type { LilithEvent, ListenState, VoiceCommand, VoiceState } from '@shared/types'
import { bridge, isPreview } from './bridge'
import { mic, speaker } from './voice'

const cleanError = (m: string) => m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export class VoiceHost {
  private state: VoiceState = { listen: 'off', heard: '', speaking: false, notice: null }
  private timing = { startedAt: 0, lastChange: 0, lastSound: 0 }
  private endpointTimer: ReturnType<typeof setInterval> | undefined
  private finishTimer: ReturnType<typeof setTimeout> | undefined
  /** The next turn was started by voice. */
  private voiceTurn = false
  /** Reading the streaming reply aloud: how much of the speech text is already queued. */
  private speech = { on: false, spoken: 0 }
  private speakMode: 'voice' | 'always' | 'never' = 'voice'
  private busy = false
  private listeners = new Set<(s: VoiceState) => void>()
  private unsubscribe: () => void

  constructor() {
    speaker.onActiveChange = (speaking) => this.set({ speaking })
    void bridge.getStatus().then((s) => (this.speakMode = s.settings.speakReplies))
    this.unsubscribe = bridge.onEvent((e) => this.onEvent(e))
  }

  dispose(): void {
    this.unsubscribe()
    this.cancel()
    speaker.stop()
  }

  get current(): VoiceState {
    return this.state
  }

  onChange(fn: (s: VoiceState) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** Loudness for the orb: your voice while listening, hers while speaking. */
  level = (): number => (this.state.listen === 'on' ? mic.level() : speaker.level())

  private set(patch: Partial<VoiceState>): void {
    this.state = { ...this.state, ...patch }
    bridge.publishVoiceState(this.state)
    this.listeners.forEach((fn) => fn(this.state))
  }

  private setListen(listen: ListenState): void {
    this.set({ listen })
    clearInterval(this.endpointTimer)
    clearTimeout(this.finishTimer)
    if (listen === 'on') this.endpointTimer = setInterval(this.endpoint, 150)
    if (listen === 'finishing') {
      this.finishTimer = setTimeout(() => {
        if (this.state.listen === 'finishing') {
          this.set({ listen: 'off', heard: '' })
          this.error('Listening stopped without a result. Try again.')
        }
      }, 10_000)
    }
  }

  /** Shown by every window: the sphere as a caption, the conversation as an error line. */
  private error(message: string): void {
    this.set({ notice: message })
  }

  run(command: VoiceCommand): void {
    switch (command.type) {
      case 'toggle':
        if (this.state.listen === 'on') this.stop()
        else if (this.state.listen === 'off') void this.start()
        break
      case 'cancel':
        if (this.state.listen !== 'off') this.cancel()
        else speaker.stop()
        break
      case 'stop-speaking':
        speaker.stop()
        // And don't pick up again with the rest of a reply that is still coming in.
        this.speech = { on: false, spoken: 0 }
        break
      case 'say':
        speaker.stop()
        speaker.say(command.text)
        break
    }
  }

  async start(): Promise<void> {
    if (this.state.listen !== 'off') return
    if (this.busy) {
      this.error('Lilith is still answering. Wait for her, or stop her first.')
      return
    }
    speaker.stop()
    this.set({ heard: '', notice: null })
    this.setListen('starting')
    try {
      await bridge.listenStart()
      if (!isPreview) await mic.start((pcm) => bridge.sendMic(pcm))
      const now = performance.now()
      this.timing = { startedAt: now, lastChange: now, lastSound: now }
      // Cancel may have come in while the microphone was starting.
      if ((this.state.listen as ListenState) === 'starting') this.setListen('on')
      else mic.stop()
    } catch (err) {
      mic.stop()
      void bridge.listenCancel()
      this.setListen('off')
      this.error(cleanError(err instanceof Error ? err.message : String(err)))
    }
  }

  stop(): void {
    if (this.state.listen !== 'on') return
    mic.stop()
    this.setListen('finishing')
    void bridge.listenStop()
  }

  cancel(): void {
    if (this.state.listen === 'off') return
    mic.stop()
    void bridge.listenCancel()
    this.set({ heard: '' })
    this.setListen('off')
  }

  /** She stops listening on her own once you pause after speaking. */
  private endpoint = () => {
    const now = performance.now()
    const t = this.timing
    if (mic.level() > 0.12) t.lastSound = now
    const quietFor = now - Math.max(t.lastChange, t.lastSound)
    if (this.state.heard && quietFor > 1600) this.stop()
    else if (!this.state.heard && now - t.startedAt > 12_000) {
      this.cancel()
      this.error("Lilith didn't hear anything. Check the microphone in System Settings › Sound, then try again.")
    } else if (now - t.startedAt > 120_000) this.stop()
  }

  private onEvent(event: LilithEvent): void {
    switch (event.type) {
      case 'voice-command':
        this.run(event.command)
        break
      case 'status':
        this.speakMode = event.status.settings.speakReplies
        break
      case 'stt-partial':
        if (event.text !== this.state.heard) {
          this.timing.lastChange = performance.now()
          this.set({ heard: event.text })
        }
        break
      case 'stt-final': {
        if (this.state.listen !== 'finishing') break
        const text = event.text.trim()
        this.set({ heard: '' })
        this.setListen('off')
        if (!text) {
          this.error("Lilith didn't hear anything. Try again, a little closer to the microphone.")
          break
        }
        this.voiceTurn = true
        bridge.send(text).catch((err: unknown) => {
          this.voiceTurn = false
          this.error(cleanError(err instanceof Error ? err.message : String(err)))
        })
        break
      }
      case 'user-message':
        // A typed message (or a new spoken one) interrupts whatever she was saying.
        speaker.stop()
        break
      case 'turn-start':
        this.busy = true
        this.speech = { on: this.speakMode === 'always' || (this.speakMode === 'voice' && this.voiceTurn), spoken: 0 }
        break
      case 'text-delta':
        if (this.speech.on) {
          // Speak each sentence as soon as it is complete.
          const clean = toSpeech(event.text)
          const { sentences, consumed } = completeSentences(clean.slice(this.speech.spoken))
          sentences.forEach((sentence) => speaker.say(sentence))
          this.speech.spoken += consumed
        }
        break
      case 'turn-end':
        if (this.speech.on && event.text) speaker.say(toSpeech(event.text).slice(this.speech.spoken))
        this.speech = { on: false, spoken: 0 }
        this.voiceTurn = false
        this.busy = false
        break
      case 'error':
        if (this.state.listen !== 'off') {
          mic.stop()
          this.set({ heard: '' })
          this.setListen('off')
        }
        break
    }
  }
}
