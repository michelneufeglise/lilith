import { useEffect, useRef } from 'react'
import type { ChatMessage, ToolActivity } from '@shared/types'
import { Markdown } from './Markdown'

function describeTool(name: string): string {
  const known: Record<string, string> = {
    'memory · recall': 'Searched her memory',
    'memory · remember': 'Saved a memory',
    'memory · list memories': 'Looked through her memories',
    'memory · forget': 'Forgot a memory',
    WebSearch: 'Searched the web',
    web_search: 'Searched the web',
    WebFetch: 'Read a web page',
    web_fetch: 'Read a web page',
    ToolSearch: 'Looked for the right tool'
  }
  return known[name] ?? `Used ${name}`
}

interface Props {
  messages: ChatMessage[]
  live: { id: string; text: string; tools: ToolActivity[] } | null
  thinking: boolean
}

export function Transcript({ messages, live, thinking }: Props) {
  const endRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, live?.text, live?.tools.length])

  if (!messages.length && !live) {
    return (
      <div className="transcript transcript-empty">
        <p className="lilith-line">I'm here. Say something whenever you like.</p>
      </div>
    )
  }

  return (
    <div className="transcript" role="log" aria-live="polite">
      {messages.map((m) =>
        m.role === 'user' ? (
          <p key={m.id} className="user-line">
            {m.text}
          </p>
        ) : (
          <div key={m.id} className="lilith-line">
            <Markdown text={m.text} />
          </div>
        )
      )}
      {live && (
        <div className="lilith-line live">
          {live.tools.map((t) => (
            <p key={t.id} className={`tool-line tool-${t.status}`}>
              {describeTool(t.name)}
              {t.status === 'denied' ? ' (you declined)' : ''}
            </p>
          ))}
          {live.text ? <Markdown text={live.text} /> : thinking && <p className="thinking-dots" aria-label="Lilith is thinking" />}
        </div>
      )}
      <div ref={endRef} />
    </div>
  )
}
