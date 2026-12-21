// The full-screen takeover window (#galaxy). It never takes the mouse; the floating sphere
// tells it, through the main process, what she is doing and where she is.

import { useEffect, useRef } from 'react'
import { bridge, isPreview } from './bridge'
import { GalaxyField } from './stage/galaxyField'

export function GalaxyScreen() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const field = new GalaxyField(canvas)
    // Design preview: drive it from the console, e.g. __field.update('thinking', 'neutral', 0, 1700, 180).
    if (isPreview) (window as unknown as { __field: GalaxyField }).__field = field
    const onResize = () => field.resize()
    window.addEventListener('resize', onResize)
    const off = bridge.onEvent((e) => {
      if (e.type === 'presence') field.update(e.presence.activity, e.presence.mood, e.presence.level, e.cx, e.cy)
    })
    return () => {
      off()
      window.removeEventListener('resize', onResize)
      field.dispose()
    }
  }, [])

  return <canvas ref={canvasRef} className="galaxy-screen" aria-hidden="true" />
}
