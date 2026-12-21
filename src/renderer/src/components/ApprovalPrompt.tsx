import type { ApprovalRequest } from '@shared/types'

function label(req: ApprovalRequest): string {
  const m = /^mcp__(.+?)__(.+)$/.exec(req.toolName)
  if (m) return `${m[2].replace(/_/g, ' ')} (${m[1]})`
  return req.toolName
}

export function ApprovalPrompt({ request, onAnswer }: { request: ApprovalRequest; onAnswer: (allow: boolean) => void }) {
  const preview = JSON.stringify(request.input, null, 2)
  return (
    <section className="approval" role="alertdialog" aria-labelledby="approval-title">
      <h2 id="approval-title">Lilith wants to {label(request)}</h2>
      <pre className="approval-input">{preview.length > 1200 ? preview.slice(0, 1200) + '\n…' : preview}</pre>
      <div className="approval-actions">
        <button className="quiet-button" onClick={() => onAnswer(false)}>
          Don't allow
        </button>
        <button className="ember-button" onClick={() => onAnswer(true)} autoFocus>
          Allow once
        </button>
      </div>
    </section>
  )
}
