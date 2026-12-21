// VRM avatar stage: loads your own .vrm character (e.g. made in VRoid Studio) and
// brings it to life with mood expressions, blinking, breathing, gaze and a talking mouth.

import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm'
import type { Mood } from '@shared/types'
import { MOOD_COLORS, type Activity } from './moods'

/** Mood -> VRM preset expression weights. */
const MOOD_EXPRESSIONS: Partial<Record<Mood, Partial<Record<string, number>>>> = {
  neutral: {},
  happy: { happy: 0.75 },
  thinking: { relaxed: 0.25 },
  curious: { surprised: 0.3, happy: 0.15 },
  concerned: { sad: 0.35 },
  sad: { sad: 0.7 },
  excited: { happy: 0.6, surprised: 0.35 },
  playful: { happy: 0.5, relaxed: 0.2 },
  wondering: { relaxed: 0.3, surprised: 0.1 },
  surprised: { surprised: 0.8 },
  loving: { happy: 0.6, relaxed: 0.35 },
  shy: { happy: 0.3, relaxed: 0.4 },
  sleepy: { relaxed: 0.7 },
  annoyed: { angry: 0.45 },
  angry: { angry: 0.8 },
  afraid: { surprised: 0.5, sad: 0.3 },
  awestruck: { surprised: 0.7, happy: 0.2 },
  tearful: { sad: 0.85 },
  pained: { sad: 0.6, angry: 0.2 },
  peaceful: { relaxed: 0.8 },
  proud: { happy: 0.45 },
  disgusted: { angry: 0.4, sad: 0.2 },
  bored: { relaxed: 0.5 },
  confused: { surprised: 0.25, sad: 0.15 },
  determined: { angry: 0.25 },
  skeptical: { angry: 0.15 },
  suspicious: { angry: 0.2 },
  guarded: { sad: 0.1 }
}
const EXPRESSIONS = ['happy', 'sad', 'relaxed', 'surprised', 'angry']
const MOUTH = ['aa', 'ih', 'ou', 'ee', 'oh']

export class VrmStage {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(28, 1, 0.1, 20)
  private clock = new THREE.Clock()
  private frame = 0
  private vrm: VRM | null = null
  private lookTarget = new THREE.Object3D()
  private rimLight = new THREE.DirectionalLight('#C9B6FF', 1.6)
  private mood: Mood = 'neutral'
  private activity: Activity = 'idle'
  private weights: Record<string, number> = {}
  private nextBlink = 2
  private blinkT = -1
  private speech = 0
  private mouthShape = 'aa'
  private level = 0
  private lastPeak = 0
  private levelSource: (() => number) | null = null
  private pointer = new THREE.Vector2()

  private headY = 1.38
  private headZ = 0

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly getFocus: () => DOMRect | null
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.setClearColor(0x000000, 0)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace

    this.camera.position.set(0, 1.38, 1.9)
    this.camera.lookAt(0, 1.3, 0)
    this.camera.add(this.lookTarget)
    this.scene.add(this.camera)

    this.scene.add(new THREE.HemisphereLight('#E8E0FF', '#1C1530', 1.4))
    const key = new THREE.DirectionalLight('#FFF4EC', 1.8)
    key.position.set(0.6, 1.8, 1.4)
    this.scene.add(key)
    this.rimLight.position.set(-1, 1.6, -1.2)
    this.scene.add(this.rimLight)

    window.addEventListener('pointermove', this.onPointer)
    this.resize()
    this.loop()
  }

  async load(data: ArrayBuffer): Promise<void> {
    const loader = new GLTFLoader()
    loader.register((parser) => new VRMLoaderPlugin(parser))
    const gltf = await loader.parseAsync(data, '')
    const vrm = gltf.userData.vrm as VRM | undefined
    if (!vrm) throw new Error('That file is not a VRM avatar.')
    VRMUtils.removeUnnecessaryVertices(gltf.scene)
    VRMUtils.combineSkeletons(gltf.scene)
    VRMUtils.rotateVRM0(vrm)
    vrm.scene.traverse((o) => (o.frustumCulled = false))
    if (vrm.lookAt) vrm.lookAt.target = this.lookTarget

    // Arms down from the T-pose.
    const h = vrm.humanoid
    h.getNormalizedBoneNode('leftUpperArm')?.rotation.set(0, 0, 1.2)
    h.getNormalizedBoneNode('rightUpperArm')?.rotation.set(0, 0, -1.2)
    h.getNormalizedBoneNode('leftLowerArm')?.rotation.set(0, 0, 0.15)
    h.getNormalizedBoneNode('rightLowerArm')?.rotation.set(0, 0, -0.15)

    // Frame the head and shoulders.
    const head = h.getNormalizedBoneNode('head')
    if (head) {
      const p = head.getWorldPosition(new THREE.Vector3())
      this.headY = p.y
      this.headZ = p.z
    }
    this.frameCamera()

    if (this.vrm) {
      this.scene.remove(this.vrm.scene)
      VRMUtils.deepDispose(this.vrm.scene)
    }
    this.vrm = vrm
    this.scene.add(vrm.scene)
  }

  setMood(mood: Mood): void {
    this.mood = mood
    this.rimLight.color.set(MOOD_COLORS[mood]?.[1] ?? '#C9B6FF')
  }

  setActivity(activity: Activity): void {
    this.activity = activity
  }

  kick(amount = 0.5): void {
    this.speech = Math.min(1, this.speech + amount)
    this.mouthShape = MOUTH[Math.floor(Math.random() * MOUTH.length)]
  }

  /** Live audio level (0..1) of her voice; drives the lip-sync. */
  setLevelSource(source: (() => number) | null): void {
    this.levelSource = source
  }

  private onPointer = (e: PointerEvent) => {
    this.pointer.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1)
  }

  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (!w || !h) return
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.frameCamera()
  }

  /** Head-and-shoulders framing, centred on the presence area. */
  private frameCamera(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas
    if (!w || !h) return
    this.camera.position.set(0, this.headY + 0.02, this.headZ + 1.25)
    this.camera.lookAt(0, this.headY - 0.06, this.headZ)
    const focus = this.getFocus()
    if (focus) this.camera.setViewOffset(w, h, w / 2 - (focus.left + focus.width / 2), h / 2 - (focus.top + focus.height / 2), w, h)
    this.camera.updateProjectionMatrix()
  }

  private loop = () => {
    this.frame = requestAnimationFrame(this.loop)
    const dt = Math.min(this.clock.getDelta(), 0.1)
    const t = this.clock.elapsedTime
    const vrm = this.vrm
    if (vrm) {
      const em = vrm.expressionManager
      const ease = 1 - Math.exp(-dt * 4)

      // Mood expression, eased.
      const target = MOOD_EXPRESSIONS[this.mood] ?? {}
      for (const name of EXPRESSIONS) {
        const v = (this.weights[name] ?? 0) + ((target[name] ?? 0) - (this.weights[name] ?? 0)) * ease
        this.weights[name] = v
        em?.setValue(name, v)
      }

      // Blinking (slower and heavier when asleep).
      this.nextBlink -= dt
      if (this.nextBlink <= 0 && this.blinkT < 0) this.blinkT = 0
      if (this.blinkT >= 0) {
        this.blinkT += dt
        const b = Math.sin(Math.min(this.blinkT / 0.16, 1) * Math.PI)
        em?.setValue('blink', b)
        if (this.blinkT > 0.16) {
          this.blinkT = -1
          this.nextBlink = 2 + Math.random() * 4
        }
      }
      if (this.activity === 'asleep') em?.setValue('blink', 0.9)

      // Talking mouth: her real voice level when she speaks aloud, else streamed text.
      this.speech *= Math.exp(-dt * 5)
      const heard = this.activity === 'speaking' ? (this.levelSource?.() ?? 0) : 0
      this.level += (heard - this.level) * (heard > this.level ? 0.6 : 0.25)
      let open: number
      if (this.level > 0.02) {
        // New syllable: pick another vowel shape on each fresh peak.
        if (heard > 0.25 && t - this.lastPeak > 0.12) {
          this.lastPeak = t
          this.mouthShape = MOUTH[Math.floor(Math.random() * MOUTH.length)]
        }
        open = Math.min(0.85, this.level * 1.1)
      } else {
        open = this.activity === 'speaking' ? Math.min(0.8, this.speech * (0.6 + 0.4 * Math.sin(t * 22))) : 0
      }
      for (const m of MOUTH) em?.setValue(m, m === this.mouthShape ? open : 0)

      // Breathing and a slight idle sway.
      const chest = vrm.humanoid.getNormalizedBoneNode('chest') ?? vrm.humanoid.getNormalizedBoneNode('spine')
      if (chest) chest.rotation.x = Math.sin(t * 1.3) * 0.02
      const neck = vrm.humanoid.getNormalizedBoneNode('neck')
      if (neck) {
        neck.rotation.y = Math.sin(t * 0.35) * 0.04 + (this.activity === 'thinking' ? 0.12 : 0)
        neck.rotation.z = this.activity === 'thinking' ? 0.06 : Math.sin(t * 0.27) * 0.02
      }

      // Gaze follows your pointer.
      this.lookTarget.position.set(this.pointer.x * 0.6, this.pointer.y * 0.4, -1)

      vrm.update(dt)
    }
    this.renderer.render(this.scene, this.camera)
  }

  dispose(): void {
    cancelAnimationFrame(this.frame)
    window.removeEventListener('pointermove', this.onPointer)
    if (this.vrm) VRMUtils.deepDispose(this.vrm.scene)
    this.renderer.dispose()
  }
}
