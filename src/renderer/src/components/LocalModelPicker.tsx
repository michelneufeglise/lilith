import type { AppStatus, LocalMode, Settings } from '@shared/types'

const MODES: { value: LocalMode; label: string; hint: string }[] = [
  { value: 'fallback', label: 'When Opus can\'t', hint: 'Opus answers. When it can\'t (no credits, offline, budget used up) her local model takes over.' },
  { value: 'always', label: 'Always', hint: 'Her local model answers everything: free and private, but smaller, and without tools, web or projects.' },
  { value: 'off', label: 'Never', hint: 'Only Opus answers. If it can\'t, she tells you why.' }
]

interface Props {
  status: AppStatus
  update: (patch: Partial<Settings>) => void
}

/** Choose her local Ollama model and when it answers. Used in Settings and in the setup wizard. */
export function LocalModelPicker({ status, update }: Props) {
  const s = status.settings
  const { running, models } = status.local
  const options = s.localModel && !models.includes(s.localModel) ? [s.localModel, ...models] : models
  const mode = MODES.find((m) => m.value === s.localMode) ?? MODES[0]

  if (!running && !s.localModel) {
    return (
      <p className="hint">
        Ollama isn't running on this Mac. Install and start it (<code>brew install ollama</code>, then <code>brew services start ollama</code>), pull a chat model such as{' '}
        <code>ollama pull gemma4:12b</code>, and come back here.
      </p>
    )
  }

  return (
    <>
      <label className="field">
        <span>Local model</span>
        <select value={s.localModel} onChange={(e) => update({ localModel: e.target.value })}>
          <option value="">None</option>
          {options.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </label>
      {!running && <p className="hint warn">Ollama isn't running right now, so her local model can't answer until it is.</p>}
      <p className="field-label" id="local-mode-label">
        When it answers
      </p>
      <div className="segmented" role="radiogroup" aria-labelledby="local-mode-label">
        {MODES.map((m) => (
          <button key={m.value} role="radio" aria-checked={s.localMode === m.value} className={s.localMode === m.value ? 'on' : ''} disabled={!s.localModel} onClick={() => update({ localMode: m.value })}>
            {m.label}
          </button>
        ))}
      </div>
      <p className="hint">{s.localModel ? mode.hint : 'Pick a model to give her a local mind. It knows your memories and her character, but has no tools.'}</p>
    </>
  )
}
