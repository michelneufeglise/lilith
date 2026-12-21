// Lilith's face is the artist's expression sheet: 28 drawings of her (art/lilith-expressions.jpeg),
// lined up and stored as charcoal darkness in one 4 x 7 atlas, in the sheet's order. This
// says which drawing shows when, and how the shaders read one.

import type { Mood } from '@shared/types'
import type { Activity } from './moods'
import atlasUrl from '../assets/expressions.png'

export { atlasUrl }

/** The drawings in the sheet's order (left to right, top to bottom). */
export const EXPRESSIONS = [
  'open', 'blinking', 'listening', 'thinking',
  'guarded', 'empathic', 'curious', 'tired',
  'surprised', 'angry', 'sad', 'amused',
  'skeptical', 'dreaming', 'afraid', 'proud',
  'suspicious', 'tearful', 'determined', 'disgusted',
  'bored', 'peaceful', 'confused', 'ashamed',
  'energetic', 'sly', 'pained', 'awestruck'
] as const

export type Expression = (typeof EXPRESSIONS)[number]

/** Width / height of one drawing (378 x 214 px, printed by scripts/make-charcoal-assets.py). */
export const FACE_ASPECT = 378 / 214

export const at = (e: Expression): number => EXPRESSIONS.indexOf(e)

/** Her resting face, when she starts and whenever she settles back: curious, intrigued (the artist's choice). */
export const DEFAULT_EXPRESSION: Expression = 'curious'

/** Which drawing shows each mood. */
const FOR_MOOD: Record<Mood, Expression> = {
  neutral: DEFAULT_EXPRESSION,
  happy: 'amused',
  thinking: 'thinking',
  wondering: 'dreaming',
  curious: 'curious',
  surprised: 'surprised',
  concerned: 'empathic',
  sad: 'sad',
  excited: 'energetic',
  playful: 'sly',
  loving: 'peaceful',
  shy: 'ashamed',
  sleepy: 'tired',
  annoyed: 'skeptical',
  guarded: 'guarded',
  angry: 'angry',
  skeptical: 'skeptical',
  afraid: 'afraid',
  proud: 'proud',
  suspicious: 'suspicious',
  tearful: 'tearful',
  determined: 'determined',
  disgusted: 'disgusted',
  bored: 'bored',
  peaceful: 'peaceful',
  confused: 'confused',
  pained: 'pained',
  awestruck: 'awestruck'
}

/** Her face for what she is doing: eyes closed asleep, curious while listening, inward thinking, otherwise her mood. */
export function expressionFor(activity: Activity, mood: Mood): number {
  if (activity === 'asleep') return at('blinking')
  // Listening shows her curious face; the sheet's listening drawing is never used (the artist's choice).
  if (activity === 'listening') return at('curious')
  if (activity === 'thinking') return at('thinking')
  return at(FOR_MOOD[mood] ?? DEFAULT_EXPRESSION)
}

/**
 * She blinks only from drawings whose brows match the blinking drawing, so a blink closes her
 * eyes and nothing else jumps.
 */
const BLINKS_FROM = new Set([at(DEFAULT_EXPRESSION), at('open'), at('thinking'), at('guarded'), at('empathic')])

/**
 * GLSL: the charcoal darkness of drawing `idx` at `uv` (0..1, y up), faded out at the
 * drawing's edges, and a charcoal dissolve from one drawing to the next.
 */
export const FACE_GLSL = /* glsl */ `
float faceInk(sampler2D atlas, vec2 uv, float idx){
  float col = mod(idx, 4.0), row = floor(idx / 4.0 + 0.001);
  vec2 inCell = clamp(uv, vec2(0.003), vec2(0.997));
  vec2 st = vec2((col + inCell.x) / 4.0, (6.0 - row + inCell.y) / 7.0);
  float edge = smoothstep(0.0, 0.05, uv.x) * smoothstep(1.0, 0.95, uv.x) * smoothstep(0.0, 0.07, uv.y) * smoothstep(1.0, 0.93, uv.y);
  return texture2D(atlas, st).r * edge;
}
// From drawing a to drawing b: the new one smudges in through the paper's tooth, not a flat fade.
float faceBetween(sampler2D atlas, vec2 uv, float a, float b, float t, float tooth){
  float inkA = faceInk(atlas, uv, a);
  if (t <= 0.0 || a == b) return inkA;
  float inkB = faceInk(atlas, uv, b);
  t = t * t * (3.0 - 2.0 * t);                 // eased: lids and brows settle rather than snap
  float k = smoothstep(tooth * 0.5, tooth * 0.5 + 0.5, t);
  return mix(inkA, inkB, k);
}`

/** A blink, in seconds: closing, held shut, opening again. */
const BLINK = { close: 0.17, hold: 0.12, open: 0.75 }

/**
 * Which drawing shows from moment to moment: eases from one expression to the next, blinks
 * every few seconds (now and then twice), and while she idles with nothing on her mind her
 * gaze now and then drifts off into thought for a moment.
 */
export class FaceMotion {
  from = at(DEFAULT_EXPRESSION)
  to = at(DEFAULT_EXPRESSION)
  t = 1
  private duration = 0.45
  private nextBlink = 2 + Math.random() * 3
  private shut = 0
  private secondBlink = false
  private idle = 0
  private nextDrift = 25 + Math.random() * 20
  private drift: { idx: number; left: number } | null = null
  private lastBase = -1

  constructor(private readonly blinks = true) {}

  update(dt: number, base: number, activity: Activity, motion: number): void {
    if (base !== this.lastBase) {
      this.lastBase = base
      this.idle = 0
      this.drift = null
    }
    let want = base

    // Now and then a moment lost in thought, or a plain open look.
    if (this.blinks && motion && activity === 'idle' && base === at(DEFAULT_EXPRESSION)) {
      this.idle += dt
      if (!this.drift && this.idle > this.nextDrift) {
        const options = [at('dreaming'), at('open')]
        this.drift = { idx: options[Math.floor(Math.random() * options.length)], left: 2.5 + Math.random() * 2 }
      }
      if (this.drift) {
        want = this.drift.idx
        this.drift.left -= dt
        if (this.drift.left <= 0) {
          this.drift = null
          this.idle = 0
          this.nextDrift = 25 + Math.random() * 20
        }
      }
    }

    // Blinking, unhurried: a slow close, a moment with her eyes shut, a gentle open. Now and
    // then a softer second blink follows, the way someone does when they are thinking warmly.
    if (this.blinks && motion && activity !== 'asleep' && BLINKS_FROM.has(want)) {
      this.nextBlink -= dt
      if (this.nextBlink <= 0) {
        const second = this.secondBlink
        this.shut = second ? BLINK.close + BLINK.hold * 0.5 : BLINK.close + BLINK.hold
        this.secondBlink = !second && Math.random() < 0.18
        this.nextBlink = this.secondBlink ? BLINK.close + BLINK.hold + BLINK.open + 0.25 : 3.5 + Math.random() * 4
      }
    }
    if (this.shut > 0) {
      this.shut -= dt
      if (activity !== 'asleep') want = at('blinking')
    }

    if (want !== this.to) {
      const blink = want === at('blinking') || this.to === at('blinking')
      if (this.t >= 0.5) this.from = this.to
      this.to = want
      this.t = 0
      this.duration = !motion ? 0.001 : !blink || activity === 'asleep' ? 0.45 : want === at('blinking') ? BLINK.close : BLINK.open
    }
    if (this.t < 1) {
      this.t = Math.min(1, this.t + dt / this.duration)
      if (this.t >= 1) this.from = this.to
    }
  }
}
