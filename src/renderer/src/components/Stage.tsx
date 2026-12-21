import { useEffect, useRef, useState } from 'react'
import type { AvatarMode, Mood } from '@shared/types'
import { bridge, isPreview } from '../bridge'
import type { Activity } from '../stage/moods'
import { CharcoalStage } from '../stage/charcoal'
import { VrmStage } from '../stage/vrm'

interface Props {
  mode: AvatarMode
  mood: Mood
  activity: Activity
  /** Increments for each chunk of speech, to animate her voice. */
  pulse: number
  /** Changes when a new avatar file is chosen. */
  avatarVersion: number
  onAvatarError: (message: string) => void
  /** Live audio level (0..1): her voice while speaking, yours while listening. */
  getLevel: () => number
}

type AnyStage = CharcoalStage | VrmStage

export function Stage({ mode, mood, activity, pulse, avatarVersion, onAvatarError, getLevel }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stageRef = useRef<AnyStage | null>(null)
  const [fallback, setFallback] = useState(false)
  const useVrm = mode === 'vrm' && !fallback

  useEffect(() => {
    setFallback(false)
  }, [avatarVersion, mode])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let disposed = false
    let stage: AnyStage
    const getFocus = () => document.querySelector('.presence')?.getBoundingClientRect() ?? null
    if (useVrm) {
      const vrm = new VrmStage(canvas, getFocus)
      stage = vrm
      void bridge
        .loadAvatar()
        .then((data) => {
          if (disposed) return
          if (!data) throw new Error('No avatar chosen yet. Choose a .vrm file in Settings.')
          return vrm.load(data)
        })
        .catch((err: unknown) => {
          if (disposed) return
          onAvatarError(err instanceof Error ? err.message : String(err))
          setFallback(true)
        })
    } else {
      stage = new CharcoalStage(canvas, getFocus)
    }
    stageRef.current = stage
    // Design preview: try expressions from the console, e.g. __stage.setMood('angry').
    if (isPreview) (window as unknown as { __stage: AnyStage }).__stage = stage
    const observer = new ResizeObserver(() => stage.resize())
    observer.observe(canvas)
    const presence = document.querySelector('.presence')
    if (presence) observer.observe(presence)
    return () => {
      disposed = true
      observer.disconnect()
      stage.dispose()
      stageRef.current = null
    }
    // A new canvas per stage type keeps WebGL contexts clean.
  }, [useVrm, avatarVersion, onAvatarError])

  useEffect(() => stageRef.current?.setMood(mood), [mood, useVrm, avatarVersion])
  useEffect(() => stageRef.current?.setActivity(activity), [activity, useVrm, avatarVersion])
  useEffect(() => stageRef.current?.setLevelSource(getLevel), [getLevel, useVrm, avatarVersion])
  useEffect(() => {
    if (pulse) stageRef.current?.kick(0.35)
  }, [pulse])
  // In the side panel, she leans a little towards your cursor wherever it is on screen.
  useEffect(
    () =>
      bridge.onEvent((e) => {
        if (e.type === 'cursor' && stageRef.current instanceof CharcoalStage) stageRef.current.setCursor(e.dx, e.dy)
      }),
    []
  )

  return <canvas key={`${useVrm ? 'vrm' : 'orb'}-${avatarVersion}`} ref={canvasRef} className="stage-canvas" aria-hidden="true" />
}
