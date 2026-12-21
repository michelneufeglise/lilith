// Lilith is the artist's drawing of her, shown as drawn, and animated with the artist's own
// expression sheet: 28 drawings of the same face (see expressions.ts). She blinks, looks up
// to think, turns attentive while you talk, and shows each mood with the drawing made for
// it, one drawing smudging into the next. Around that she only breathes, leans in to listen,
// leans towards your cursor, presses the charcoal darker with her voice, fades while she
// sleeps, and a faint red bleeds into the smudges while she thinks (a hint of her mood's
// colour while she talks).

import * as THREE from 'three'
import type { Mood } from '@shared/types'
import { colorsFor, type Activity } from './moods'
import { FACE_ASPECT, FACE_GLSL, FaceMotion, atlasUrl, expressionFor } from './expressions'
import grainUrl from '../assets/paper-grain.png'

/** Paper and charcoal, shared with the stylesheet. */
export const PAPER = '#ded9d4'
export const CHARCOAL = '#121112'

const VERT = /* glsl */ `void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }`

/** GLSL shared with the takeover: value noise. */
export const NOISE_GLSL = /* glsl */ `
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm2(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a * vnoise(p); p *= 2.07; a *= 0.5; } return s; }`

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uAtlas; uniform sampler2D uGrain;
uniform vec3 uRect;        // the drawing's centre (device px, from bottom-left) and width
uniform float uAspect; uniform vec2 uOffset; uniform float uScale;
uniform float uFrom; uniform float uTo; uniform float uMix;
uniform float uPress; uniform float uFade; uniform float uTime;
uniform vec3 uPaper; uniform vec3 uCoal; uniform vec3 uTint; uniform float uTintAmt;
${NOISE_GLSL}
${FACE_GLSL}
void main(){
  vec2 fc = gl_FragCoord.xy;
  float tooth = texture2D(uGrain, fc / 512.0).r;
  float D = uRect.z;
  vec2 base = (fc - uRect.xy) / vec2(D, D / uAspect);       // the drawing's place, fixed
  vec2 uv = base / uScale + 0.5 + uOffset;                  // the drawing, breathing and leaning
  float ink = faceBetween(uAtlas, uv, uFrom, uTo, uMix, fbm2(base * 14.0) * 0.7 + tooth * 0.3);
  ink *= 0.9 + 0.2 * tooth;                                 // the paper's tooth, at screen size
  // Her voice presses the charcoal harder; asleep, the drawing fades back into the paper.
  ink = clamp(pow(ink, 1.0 - 0.3 * uPress) * (1.0 + 0.15 * uPress), 0.0, 1.0) * uFade;

  // A faint colour bleeding into the smudges (red while she thinks).
  float bleed = uTintAmt * smoothstep(0.1, 0.42, ink) * (1.0 - smoothstep(0.75, 1.0, ink)) * (0.55 + 0.45 * fbm2(base * 4.0 + uTime * 0.04));
  vec3 coal = mix(uCoal, uTint * 0.55, bleed * 0.8);
  // Charcoal straight onto the page: the paper behind shows through where there is none.
  gl_FragColor = vec4(coal * ink, ink);
}`

interface Look {
  /** Times a second the lines shift a hair, like redrawn frames. */
  boil: number
  /** Colour bleeding into the smudges. */
  tint: number
  /** Leaning in (scale of the drawing). */
  lean: number
}

const LOOK: Record<Activity, Look> = {
  asleep: { boil: 0.7, tint: 0, lean: 0.985 },
  idle: { boil: 2.5, tint: 0, lean: 1 },
  listening: { boil: 4, tint: 0.2, lean: 1.035 },
  thinking: { boil: 6, tint: 0.38, lean: 1.01 },
  speaking: { boil: 5, tint: 0.28, lean: 1.02 }
}

export class CharcoalStage {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private material: THREE.ShaderMaterial
  private quad: THREE.Mesh
  private textures: THREE.Texture[] = []
  private clock = new THREE.Clock()
  private frame = 0
  private activity: Activity = 'idle'
  private mood: Mood = 'neutral'
  private face = new FaceMotion()
  private tint = new THREE.Color()
  private tintTarget = new THREE.Color()
  private pulse = 0
  private level = 0
  private levelSource: (() => number) | null = null
  private boilClock = 0
  private jitter = new THREE.Vector2()
  private cursor = new THREE.Vector2()
  private lean = new THREE.Vector2()
  private scale = 1
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly getFocus: () => DOMRect | null
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, premultipliedAlpha: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setClearColor(0x000000, 0)

    const load = (url: string, repeat: boolean) => {
      const tex = new THREE.TextureLoader().load(url)
      tex.colorSpace = THREE.NoColorSpace
      tex.generateMipmaps = false
      tex.minFilter = THREE.LinearFilter
      if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping
      this.textures.push(tex)
      return tex
    }

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.NoBlending,
      uniforms: {
        uAtlas: { value: load(atlasUrl, false) },
        uGrain: { value: load(grainUrl, true) },
        uRect: { value: new THREE.Vector3(0, 0, 1) },
        uAspect: { value: FACE_ASPECT },
        uOffset: { value: new THREE.Vector2() },
        uScale: { value: 1 },
        uFrom: { value: 0 },
        uTo: { value: 0 },
        uMix: { value: 1 },
        uPress: { value: 0 },
        uFade: { value: 1 },
        uTime: { value: 0 },
        uPaper: { value: new THREE.Color(PAPER) },
        uCoal: { value: new THREE.Color(CHARCOAL) },
        uTint: { value: this.tint },
        uTintAmt: { value: 0 }
      }
    })
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material)
    this.quad.frustumCulled = false
    this.scene.add(this.quad)
    this.retarget()
    this.tint.copy(this.tintTarget)

    this.resize()
    this.loop()
  }

  setMood(mood: Mood): void {
    this.mood = mood
    this.retarget()
  }

  setActivity(activity: Activity): void {
    if (activity !== this.activity) this.kick(0.25)
    this.activity = activity
    this.retarget()
  }

  private retarget(): void {
    // Only a hint of colour: the deeper of her two colours, never a glow.
    this.tintTarget.set(colorsFor(this.activity, this.mood)[0])
  }

  /** A burst of energy, e.g. for each chunk of streamed text. */
  kick(amount = 0.5): void {
    this.pulse = Math.min(1, this.pulse + amount)
  }

  /** Where your cursor is, relative to her in screen pixels; she leans a little towards it. */
  setCursor(dx: number, dy: number): void {
    this.cursor.set(dx, dy)
  }

  /** Live audio level (0..1) of her voice or yours. */
  setLevelSource(source: (() => number) | null): void {
    this.levelSource = source
  }

  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (!w || !h) return
    this.renderer.setSize(w, h, false)
    this.place()
  }

  /** Fits the drawing into the focus area (or the whole canvas). */
  private place(): void {
    const box = this.canvas.getBoundingClientRect()
    const focus = this.getFocus() ?? box
    const dpr = this.renderer.getPixelRatio()
    const cx = focus.left - box.left + focus.width / 2
    const cy = box.height - (focus.top - box.top + focus.height / 2)
    const width = Math.min(focus.width * 0.95, focus.height * FACE_ASPECT)
    ;(this.material.uniforms.uRect.value as THREE.Vector3).set(cx * dpr, cy * dpr, width * dpr)
  }

  private loop = () => {
    this.frame = requestAnimationFrame(this.loop)
    const dt = Math.min(this.clock.getDelta(), 0.1)
    const t = this.clock.elapsedTime
    const u = this.material.uniforms
    const look = LOOK[this.activity]
    const ease = 1 - Math.exp(-dt * 2.5)
    const motion = this.reducedMotion ? 0 : 1

    this.pulse *= Math.exp(-dt * 3)
    const heard = this.levelSource?.() ?? 0
    // Fast attack, slower release, like a VU meter.
    this.level += (heard - this.level) * (heard > this.level ? 0.55 : 0.12)
    const energy = Math.max(this.pulse, this.level)

    // Her expression: which of the drawings, and how far into the next one.
    this.face.update(dt, expressionFor(this.activity, this.mood), this.activity, motion)
    u.uFrom.value = this.face.from
    u.uTo.value = this.face.to
    u.uMix.value = this.face.t

    // The lines shift a hair a few times a second, the way redrawn frames never land quite the same.
    this.boilClock += dt * (look.boil + energy * 4) * motion
    if (this.boilClock >= 1) {
      this.boilClock %= 1
      this.jitter.set((Math.random() - 0.5) * 0.0014, (Math.random() - 0.5) * 0.0014)
    }

    // Leaning towards your cursor (a few pixels at most) and breathing.
    const d = this.cursor.length()
    const reach = d > 1 ? (Math.min(1, d / 900) * 0.008) / d : 0
    this.lean.x += (this.cursor.x * reach * motion - this.lean.x) * ease
    this.lean.y += (-this.cursor.y * reach * motion - this.lean.y) * ease
    const breath = 1 + Math.sin(t * 1.1) * 0.004 * motion
    this.scale += (look.lean * breath + energy * 0.012 * motion - this.scale) * Math.max(ease, 0.2)
    ;(u.uOffset.value as THREE.Vector2).set(-this.lean.x + this.jitter.x, -this.lean.y + this.jitter.y)
    u.uScale.value = this.scale

    u.uTime.value = t * motion
    u.uPress.value += (this.level - (u.uPress.value as number)) * 0.4
    u.uFade.value += ((this.activity === 'asleep' ? 0.6 : 1) - (u.uFade.value as number)) * ease
    u.uTintAmt.value += (look.tint * (1 + energy * 0.6) - (u.uTintAmt.value as number)) * ease
    this.tint.lerp(this.tintTarget, ease)
    this.renderer.render(this.scene, this.camera)
  }

  dispose(): void {
    cancelAnimationFrame(this.frame)
    this.quad.geometry.dispose()
    this.material.dispose()
    for (const t of this.textures) t.dispose()
    this.renderer.dispose()
  }
}
