// What takes over the screen while Lilith listens, thinks or speaks: her drawing itself,
// large, the charcoal laid straight onto your screen (the paper stays clear), with the same
// expression as in her panel. It is drawn outward from her, presses darker with her voice,
// and pulls back when she goes quiet. It lives in its own full-screen window that ignores
// the mouse, and only renders while visible.

import * as THREE from 'three'
import type { Mood, PresenceActivity } from '@shared/types'
import { colorsFor } from './moods'
import { CHARCOAL, NOISE_GLSL } from './charcoal'
import { FACE_ASPECT, FACE_GLSL, FaceMotion, atlasUrl, expressionFor } from './expressions'
import grainUrl from '../assets/paper-grain.png'

const VERT = /* glsl */ `void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }`

const FRAG = /* glsl */ `
uniform sampler2D uAtlas; uniform sampler2D uGrain; uniform float uFrom; uniform float uTo; uniform float uMix;
uniform vec2 uScreen; uniform float uAspect;
uniform float uTime; uniform float uReach; uniform float uLevel;
uniform vec2 uCenter; uniform float uRadius;
uniform vec3 uTint; uniform float uTintAmt; uniform vec3 uCoal;
${NOISE_GLSL}
${FACE_GLSL}
void main(){
  vec2 fc = gl_FragCoord.xy;
  vec2 d = fc - uCenter;
  float r = length(d) / uRadius;
  if (r > 1.05) { gl_FragColor = vec4(0.0); return; }
  // The drawing, as big as the screen is tall and a little more, in the middle of it.
  float h = uScreen.y * 1.15;
  vec2 uv = (fc - uScreen * 0.5) / vec2(h * uAspect, h) + 0.5;
  // Her face as large as this is far softer than the charcoal, so the paper's tooth (at screen
  // size) breaks it up again, the way charcoal catches on paper.
  float tooth = texture2D(uGrain, fc / 512.0).r;
  float ink = faceBetween(uAtlas, uv, uFrom, uTo, uMix, fbm2(uv * 9.0) * 0.7 + tooth * 0.3);
  ink *= 0.72 + 0.56 * tooth;
  ink = clamp(pow(ink, 1.0 - 0.25 * uLevel) * (1.0 + 0.12 * uLevel), 0.0, 1.0);
  // Drawn outward from her, the front ragged like a hand working across the sheet.
  float reach = clamp(uReach * 1.12, 0.0, 1.0);
  float born = smoothstep(reach, reach * 0.85, r + (fbm2(fc * 0.004) - 0.5) * 0.12);
  float alpha = clamp(ink * 0.9 + 0.1 * smoothstep(1.0, 0.3, r), 0.0, 0.92) * born * smoothstep(1.0, 0.6, r);
  float bleed = uTintAmt * (0.45 + 0.55 * fbm2(fc * 0.002 + uTime * 0.03)) * smoothstep(0.08, 0.45, ink);
  vec3 col = mix(uCoal, uTint * 0.62, bleed);
  gl_FragColor = vec4(col * alpha, alpha);
}`

/** How far she takes the screen and how much colour bleeds in. */
const TARGET: Record<PresenceActivity, { reach: number; tint: number }> = {
  asleep: { reach: 0, tint: 0 },
  idle: { reach: 0, tint: 0 },
  listening: { reach: 1, tint: 0.25 },
  thinking: { reach: 1, tint: 0.35 },
  speaking: { reach: 1, tint: 0.3 }
}


export class GalaxyField {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.Camera()
  private material: THREE.ShaderMaterial
  private clock = new THREE.Clock()
  private frame = 0
  private running = false
  private reach = 0
  private level = 0
  private targetLevel = 0
  private activity: PresenceActivity = 'idle'
  private mood: Mood = 'neutral'
  private center = { x: 0, y: 0 }
  private tint = new THREE.Color()
  private face = new FaceMotion(false)
  private atlas: THREE.Texture
  private grain: THREE.Texture
  private readonly scale = 0.5
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, premultipliedAlpha: true, antialias: false })
    this.atlas = new THREE.TextureLoader().load(atlasUrl)
    this.atlas.colorSpace = THREE.NoColorSpace
    this.atlas.generateMipmaps = false
    this.atlas.minFilter = THREE.LinearFilter
    this.grain = new THREE.TextureLoader().load(grainUrl)
    this.grain.colorSpace = THREE.NoColorSpace
    this.grain.wrapS = this.grain.wrapT = THREE.RepeatWrapping
    this.grain.generateMipmaps = false
    this.grain.minFilter = THREE.LinearFilter
    this.renderer.setClearColor(0x000000, 0)
    this.tint.set(colorsFor('idle', 'neutral')[0])
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uReach: { value: 0 },
        uLevel: { value: 0 },
        uAtlas: { value: this.atlas },
        uGrain: { value: this.grain },
        uFrom: { value: 0 },
        uTo: { value: 0 },
        uMix: { value: 1 },
        uScreen: { value: new THREE.Vector2(1, 1) },
        uAspect: { value: FACE_ASPECT },
        uCenter: { value: new THREE.Vector2() },
        uRadius: { value: 100 },
        uPx: { value: 1 },
        uTint: { value: this.tint.clone() },
        uTintAmt: { value: 0 },
        uCoal: { value: new THREE.Color(CHARCOAL) }
      }
    })
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material)
    quad.frustumCulled = false
    this.scene.add(quad)
    this.resize()
  }

  /** Where the sphere is (window CSS px) and what she is doing. */
  update(activity: PresenceActivity, mood: Mood, level: number, cx: number, cy: number): void {
    this.activity = activity
    this.mood = mood
    this.targetLevel = level
    this.center = { x: cx, y: cy }
    this.tint.set(colorsFor(activity, mood)[0])
    if (TARGET[activity].reach > 0 && !this.running) this.start()
  }

  resize(): void {
    const ratio = Math.min(window.devicePixelRatio, 2) * this.scale
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(window.innerWidth, window.innerHeight, false)
    this.material.uniforms.uPx.value = ratio
    ;(this.material.uniforms.uScreen.value as THREE.Vector2).set(window.innerWidth * ratio, window.innerHeight * ratio)
  }

  private start(): void {
    this.running = true
    this.clock.getDelta()
    this.loop()
  }

  private loop = () => {
    const dt = Math.min(this.clock.getDelta(), 0.1)
    const u = this.material.uniforms
    const target = TARGET[this.activity]
    // Spreads out in about a second, pulls back a little slower.
    const rate = target.reach > this.reach ? 1.6 : 1.1
    this.reach += (target.reach - this.reach) * (1 - Math.exp(-dt * rate * 2))
    if (target.reach === 0 && this.reach < 0.004) {
      this.reach = 0
      this.running = false
      this.renderer.clear()
      return
    }
    this.level += (this.targetLevel - this.level) * (this.targetLevel > this.level ? 0.5 : 0.1)
    const motion = this.reducedMotion ? 0 : 1
    const ratio = this.material.uniforms.uPx.value as number
    const w = window.innerWidth
    const h = window.innerHeight
    // "Most of the screen": out to 85% of the way to the farthest corner, breathing.
    const far = Math.max(Math.hypot(this.center.x, this.center.y), Math.hypot(w - this.center.x, this.center.y), Math.hypot(this.center.x, h - this.center.y), Math.hypot(w - this.center.x, h - this.center.y))
    const eased = 1 - Math.pow(1 - this.reach, 3)
    const breath = 1 + Math.sin(this.clock.elapsedTime * 1.25) * 0.025 * motion + this.level * 0.06
    u.uTime.value += dt * motion
    u.uReach.value = this.reach
    u.uLevel.value = this.level
    // The same expression as in her panel (no blinking out here: it would never be in step).
    this.face.update(dt, expressionFor(this.activity, this.mood), this.activity, motion)
    u.uFrom.value = this.face.from
    u.uTo.value = this.face.to
    u.uMix.value = this.face.t
    u.uTintAmt.value += (target.tint * (1 + this.level * 0.6) - (u.uTintAmt.value as number)) * 0.05
    u.uRadius.value = (180 + (far * 0.85 - 180) * eased) * breath * ratio
    ;(u.uCenter.value as THREE.Vector2).set(this.center.x * ratio, (h - this.center.y) * ratio)
    ;(u.uTint.value as THREE.Color).lerp(this.tint, 0.04)
    this.renderer.render(this.scene, this.camera)
    this.frame = requestAnimationFrame(this.loop)
  }

  dispose(): void {
    cancelAnimationFrame(this.frame)
    this.material.dispose()
    this.atlas.dispose()
    this.grain.dispose()
    this.renderer.dispose()
  }
}
