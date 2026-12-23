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
    ToolSearch: 'Looked for the right tool',
    Read: 'Read a file',
    Glob: 'Looked through the folder',
    Grep: 'Searched the files',
    Write: 'Wrote a file',
    Edit: 'Changed a file',
    'mac · run command': 'Ran a command in the terminal',
    'mac · read terminal': 'Read the terminal',
    'mac · show changes': 'Opened the changes in VS Code'
  }
  if (name.startsWith('fallback:')) return `Opus couldn't answer (${name.slice(9).replace(/\.$/, '')}), so her local model is answering`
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
          <div key={m.id} className="user-line">
            <p>{m.text}</p>
            {m.attachments && m.attachments.length > 0 && (
              <ul className="attachments sent">
                {m.attachments.map((a) => (
                  <li key={a.path} className="attachment-chip" title={a.path}>
                    <span>{a.name}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div key={m.id} className="lilith-line">
            <Markdown text={m.text} />
            {m.stopped && <p className="stopped-note">You stopped her here.</p>}
            {m.model && <p className="local-note">Answered locally by {m.model}</p>}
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
