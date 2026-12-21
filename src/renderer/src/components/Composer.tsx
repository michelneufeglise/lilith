import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { ListenState } from '@shared/types'

interface Props {
  busy: boolean
  disabled: boolean
  onSend: (text: string) => void
  onStop: () => void
  onTyping: (typing: boolean) => void
  listen: ListenState
  /** What she has heard so far while listening. */
  heard: string
  micDisabledReason: string | null
  onMic: () => void
  getMicLevel: () => number
}

export function Composer({ busy, disabled, onSend, onStop, onTyping, listen, heard, micDisabledReason, onMic, getMicLevel }: Props) {
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const micRef = useRef<HTMLButtonElement>(null)
  const listening = listen !== 'off'

  // The mic's halo follows your voice.
  useEffect(() => {
    if (listen !== 'on') return
    let frame = 0
    const tick = () => {
      micRef.current?.style.setProperty('--mic-level', getMicLevel().toFixed(3))
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [listen, getMicLevel])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = ''
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [heard, listening])

  const submit = () => {
    const value = text.trim()
    if (!value || busy || disabled || listening) return
    onSend(value)
    setText('')
    onTyping(false)
    requestAnimationFrame(() => {
      if (ref.current) ref.current.style.height = ''
    })
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }

  const micLabel = listen === 'on' ? 'Done talking' : listen === 'finishing' ? 'Finishing…' : listen === 'starting' ? 'Starting to listen…' : 'Talk to Lilith'
  const placeholder = disabled ? 'Add an API key to wake Lilith' : listen === 'starting' ? 'One moment…' : listen === 'on' ? 'Listening…' : 'Talk to Lilith…'

  return (
    <form
      className={`composer ${listening ? 'listening' : ''}`}
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <textarea
        ref={ref}
        rows={1}
        value={listening ? heard : text}
        readOnly={listening}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={listening ? 'What Lilith hears' : 'Message to Lilith'}
        onChange={(e) => {
          setText(e.target.value)
          onTyping(e.target.value.length > 0)
          e.target.style.height = ''
          e.target.style.height = `${Math.min(e.target.scrollHeight, 180)}px`
        }}
        onBlur={() => onTyping(false)}
        onKeyDown={onKeyDown}
      />
      <div className="composer-actions">
        <button
          ref={micRef}
          type="button"
          className={`icon-button ${listen === 'on' ? 'mic-on' : listen === 'off' ? '' : 'mic-finishing'}`}
          disabled={disabled || !!micDisabledReason || listen === 'finishing' || listen === 'starting'}
          onClick={onMic}
          title={micDisabledReason ?? `${micLabel} (⌃⌥ Space from anywhere)${listen === 'on' ? ', Esc to cancel' : ''}`}
          aria-label={micLabel}
          aria-pressed={listen === 'on'}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Zm-7 9a7 7 0 0 0 14 0M12 19v2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
        {busy ? (
          <button type="button" className="send-button" onClick={onStop}>
            Stop
          </button>
        ) : (
          <button type="submit" className="send-button" disabled={disabled || listening || !text.trim()}>
            Send
          </button>
        )}
      </div>
    </form>
  )
}
