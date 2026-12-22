import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Attachment, ListenState } from '@shared/types'

interface Props {
  /** She is writing a reply. */
  busy: boolean
  /** She is reading a reply aloud. */
  speaking: boolean
  disabled: boolean
  /** Files waiting to go with the next message. */
  files: Attachment[]
  onAttach: () => void
  onRemoveFile: (path: string) => void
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

export function Composer({ busy, speaking, disabled, files, onAttach, onRemoveFile, onSend, onStop, onTyping, listen, heard, micDisabledReason, onMic, getMicLevel }: Props) {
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
    if ((!value && !files.length) || busy || disabled || listening) return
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

  // Stop shows while she writes, and while she talks until you start typing something new.
  const showStop = busy || (speaking && !text.trim())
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
      {files.length > 0 && (
        <ul className="attachments" aria-label="Files to send">
          {files.map((f) => (
            <li key={f.path} className="attachment-chip" title={f.path}>
              <span>{f.name}</span>
              <button type="button" onClick={() => onRemoveFile(f.path)} aria-label={`Remove ${f.name}`}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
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
          type="button"
          className="icon-button"
          disabled={disabled || listening}
          onClick={onAttach}
          title="Attach files (or drop them here)"
          aria-label="Attach files"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M20 11.5 12.4 19a5 5 0 0 1-7.1-7.1l8-8a3.4 3.4 0 0 1 4.8 4.8l-8 8a1.7 1.7 0 0 1-2.4-2.4l7.3-7.3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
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
        {showStop ? (
          <button type="button" className="send-button stop-button" onClick={onStop} title={busy ? 'Stop her reply' : 'Stop her talking'}>
            <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
              <rect x="1" y="1" width="10" height="10" rx="1.5" fill="currentColor" />
            </svg>
            Stop
          </button>
        ) : (
          <button type="submit" className="send-button" disabled={disabled || listening || (!text.trim() && !files.length)}>
            Send
          </button>
        )}
      </div>
    </form>
  )
}
