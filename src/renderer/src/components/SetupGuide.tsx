import { useState } from 'react'
import type { AppStatus } from '@shared/types'
import { bridge } from '../bridge'

export function ApiKeyForm({ onStatus, onError }: { onStatus: (s: AppStatus) => void; onError: (m: string) => void }) {
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  return (
    <form
      className="key-form"
      onSubmit={(e) => {
        e.preventDefault()
        setSaving(true)
        bridge
          .setApiKey(key)
          .then((s) => {
            setKey('')
            onStatus(s)
          })
          .catch((err: unknown) => onError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)))
          .finally(() => setSaving(false))
      }}
    >
      <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" aria-label="Claude API key" autoComplete="off" spellCheck={false} />
      <button type="submit" className="ember-button" disabled={!key.trim() || saving}>
        Save key
      </button>
    </form>
  )
}

export function SetupGuide({ onStatus, onError }: { onStatus: (s: AppStatus) => void; onError: (m: string) => void }) {
  return (
    <div className="setup">
      <h2>Wake Lilith up</h2>
      <p>She runs on Claude Opus 5.5, paid from the API credits included with your Max plan.</p>
      <ol>
        <li>
          On claude.ai in a browser, open <strong>Settings › Billing</strong> and link your plan's API credits to a Claude Console organization.
        </li>
        <li>
          In that organization at <a href="https://platform.claude.com/keys/api-keys" target="_blank" rel="noreferrer">platform.claude.com</a>, create an API key for Lilith.
        </li>
        <li>Paste it below. It is encrypted in your macOS Keychain and only ever sent to Anthropic.</li>
      </ol>
      <ApiKeyForm onStatus={onStatus} onError={onError} />
      <p className="hint">Leave the Console without a payment method. Then, if the month's credits run out, Lilith simply pauses until they refill.</p>
    </div>
  )
}
