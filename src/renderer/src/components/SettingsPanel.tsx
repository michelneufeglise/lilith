import { useState } from 'react'
import { KOKORO_VOICES, type AppStatus, type Effort, type Settings, type SpeakReplies, type VoiceStatus } from '@shared/types'
import { bridge } from '../bridge'
import { ApiKeyForm } from './SetupGuide'
import { LocalModelPicker } from './LocalModelPicker'

interface Props {
  status: AppStatus
  onClose: () => void
  onStatus: (s: AppStatus) => void
  onAvatarChosen: () => void
  onError: (message: string) => void
}

export const EFFORTS: { value: Effort; label: string; hint: string }[] = [
  { value: 'low', label: 'Light', hint: 'Quick and cheapest. Right for everyday chat.' },
  { value: 'medium', label: 'Balanced', hint: 'More careful on harder questions.' },
  { value: 'high', label: 'Deep', hint: 'Thinks longest. Uses credits fastest.' }
]

export const SPEAK: { value: SpeakReplies; label: string; hint: string }[] = [
  { value: 'voice', label: 'When I talk', hint: 'She answers out loud when you spoke to her, and quietly when you typed.' },
  { value: 'always', label: 'Always', hint: 'She reads every reply aloud.' },
  { value: 'never', label: 'Never', hint: 'Replies stay on screen only.' }
]

/** Languages to offer before the recognizer has reported its own list. */
export const FALLBACK_LOCALES = ['en-US', 'en-GB', 'nl-NL', 'de-DE', 'fr-FR', 'es-ES', 'it-IT']

export const languageName = (tag: string): string => {
  try {
    return new Intl.DisplayNames(undefined, { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}

function voiceNote(v: VoiceStatus): string | null {
  if (v.tts === 'loading') return v.ttsProgress !== undefined && v.ttsProgress < 1 ? `Downloading her voice, ${Math.round(v.ttsProgress * 100)}%. This happens once.` : 'Waking her voice…'
  if (v.tts === 'error') return v.ttsError ?? 'Her voice could not start.'
  return null
}

function listenNote(v: VoiceStatus): string | null {
  if (v.stt === 'preparing') return `Installing Apple's speech model for this language${v.sttProgress ? `, ${Math.round(v.sttProgress * 100)}%` : ''}.`
  if (v.sttError) return v.sttError
  return null
}

export function SettingsPanel({ status, onClose, onStatus, onAvatarChosen, onError }: Props) {
  const s = status.settings
  const [name, setName] = useState(s.userName)
  const [budget, setBudget] = useState(String(s.monthlyBudgetUsd))
  const [idle, setIdle] = useState(String(s.idleResetHours))

  const update = async (patch: Partial<Settings>) => {
    try {
      onStatus(await bridge.updateSettings(patch))
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
    }
  }

  const run = (fn: () => Promise<unknown>) => () => {
    void fn().catch((err: unknown) => onError(err instanceof Error ? err.message : String(err)))
  }

  return (
    <aside className="settings" aria-label="Settings">
      <header className="settings-head">
        <h2>Settings</h2>
        <button className="quiet-button" onClick={onClose}>
          Done
        </button>
      </header>

      <section>
        <h3>You</h3>
        <label className="field">
          <span>Your name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name !== s.userName && void update({ userName: name })} placeholder="What Lilith calls you" />
        </label>
      </section>

      <section>
        <h3>How hard she thinks</h3>
        <div className="segmented" role="radiogroup" aria-label="Effort">
          {EFFORTS.map((e) => (
            <button key={e.value} role="radio" aria-checked={s.effort === e.value} className={s.effort === e.value ? 'on' : ''} onClick={() => void update({ effort: e.value })}>
              {e.label}
            </button>
          ))}
        </div>
        <p className="hint">{EFFORTS.find((e) => e.value === s.effort)?.hint}</p>
      </section>

      <section>
        <h3>Spending</h3>
        <label className="field">
          <span>Monthly limit in USD</span>
          <input inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} onBlur={() => Number(budget) >= 0 && void update({ monthlyBudgetUsd: Number(budget) })} />
        </label>
        <p className="hint">
          Lilith stops before she passes this. Your Max plan includes $100 of API credits a month; with no payment method on your Console account, nothing beyond that can be charged.
        </p>
        <label className="field">
          <span>Start a fresh conversation after this many idle hours</span>
          <input inputMode="numeric" value={idle} onChange={(e) => setIdle(e.target.value)} onBlur={() => Number(idle) >= 0 && void update({ idleResetHours: Number(idle) })} />
        </label>
        <p className="hint">Shorter conversations cost less. Her memory carries over either way. 0 keeps one conversation forever.</p>
      </section>

      <section>
        <h3>Appearance</h3>
        <div className="segmented" role="radiogroup" aria-label="Avatar">
          <button role="radio" aria-checked={s.avatarMode === 'orb'} className={s.avatarMode === 'orb' ? 'on' : ''} onClick={() => void update({ avatarMode: 'orb' })}>
            Drawing
          </button>
          <button role="radio" aria-checked={s.avatarMode === 'vrm'} className={s.avatarMode === 'vrm' ? 'on' : ''} onClick={() => void update({ avatarMode: 'vrm' })}>
            Character
          </button>
        </div>
        <button
          className="quiet-button wide"
          onClick={run(async () => {
            if (await bridge.pickAvatar()) {
              onStatus(await bridge.getStatus())
              onAvatarChosen()
            }
          })}
        >
          Choose a VRM character…
        </button>
        <p className="hint">Design your own Lilith in VRoid Studio (free) and export her as a .vrm file.</p>
        <p className="field-label" id="sphere-label">Side panel</p>
        <div className="segmented" role="radiogroup" aria-labelledby="sphere-label">
          <button role="radio" aria-checked={s.showSphere} className={s.showSphere ? 'on' : ''} onClick={() => void update({ showSphere: true })}>
            Show
          </button>
          <button role="radio" aria-checked={!s.showSphere} className={!s.showSphere ? 'on' : ''} onClick={() => void update({ showSphere: false })}>
            Hide
          </button>
        </div>
        <p className="field-label" id="takeover-label">Her drawing while she's busy</p>
        <div className="segmented" role="radiogroup" aria-labelledby="takeover-label">
          <button role="radio" aria-checked={s.galaxyTakeover} className={s.galaxyTakeover ? 'on' : ''} onClick={() => void update({ galaxyTakeover: true })}>
            Fill the screen
          </button>
          <button role="radio" aria-checked={!s.galaxyTakeover} className={!s.galaxyTakeover ? 'on' : ''} onClick={() => void update({ galaxyTakeover: false })}>
            Stay small
          </button>
        </div>
        <p className="hint">Her panel stays on the right of your screen, above your other windows. Click her drawing to talk, drag the panel's left edge to make it wider, right-click her for more. ⌃⌥ Space talks to her from anywhere.</p>
      </section>

      <section>
        <h3>Projects</h3>
        <p className="field-label" id="code-label">When she changes a file</p>
        <div className="segmented" role="radiogroup" aria-labelledby="code-label">
          <button role="radio" aria-checked={s.showChangesInCode} className={s.showChangesInCode ? 'on' : ''} onClick={() => void update({ showChangesInCode: true })}>
            Show in VS Code
          </button>
          <button role="radio" aria-checked={!s.showChangesInCode} className={!s.showChangesInCode ? 'on' : ''} onClick={() => void update({ showChangesInCode: false })}>
            Don't open
          </button>
        </div>
        <p className="hint">In a project, each change she makes brings Visual Studio Code forward with the project and every changed or new file open, the one she just changed in front. Pick a project with the folder button at the top.</p>
      </section>

      <section>
        <h3>Voice</h3>
        <p className="field-label" id="speak-label">Speak replies</p>
        <div className="segmented" role="radiogroup" aria-labelledby="speak-label">
          {SPEAK.map((o) => (
            <button key={o.value} role="radio" aria-checked={s.speakReplies === o.value} className={s.speakReplies === o.value ? 'on' : ''} onClick={() => void update({ speakReplies: o.value })}>
              {o.label}
            </button>
          ))}
        </div>
        <p className="hint">{SPEAK.find((o) => o.value === s.speakReplies)?.hint}</p>
        <label className="field">
          <span>Her voice</span>
          <select value={s.ttsVoice} onChange={(e) => void update({ ttsVoice: e.target.value })}>
            {(['American', 'British'] as const).map((accent) => (
              <optgroup key={accent} label={accent}>
                {KOKORO_VOICES.filter((v) => v.accent === accent).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}, {v.gender}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Speed, {s.ttsSpeed.toFixed(2)}×</span>
          <input type="range" min={0.7} max={1.4} step={0.05} defaultValue={s.ttsSpeed} onPointerUp={(e) => void update({ ttsSpeed: Number(e.currentTarget.value) })} onKeyUp={(e) => void update({ ttsSpeed: Number(e.currentTarget.value) })} />
        </label>
        <button
          className="quiet-button wide"
          onClick={() => void bridge.voiceCommand({ type: 'say', text: `Hello${s.userName ? `, ${s.userName.split(' ')[0]}` : ''}. This is how I sound.` })}
        >
          Hear her
        </button>
        {voiceNote(status.voice) && <p className={`hint ${status.voice.tts === 'error' ? 'warn' : ''}`}>{voiceNote(status.voice)}</p>}
        <label className="field">
          <span>Language you speak to her in</span>
          <select value={s.listenLocale} onChange={(e) => void update({ listenLocale: e.target.value })}>
            {(status.voice.locales.length ? status.voice.locales : FALLBACK_LOCALES).map((tag) => (
              <option key={tag} value={tag}>
                {languageName(tag)} ({tag})
              </option>
            ))}
          </select>
        </label>
        {listenNote(status.voice) && <p className={`hint ${status.voice.stt === 'preparing' ? '' : 'warn'}`}>{listenNote(status.voice)}</p>}
        <p className="hint">Her voice (Kokoro) and listening (Apple's on-device speech recognition) both run on this Mac. No audio leaves it, and neither costs credits. She speaks English; she can listen in any language above.</p>
      </section>

      <section>
        <h3>Memory</h3>
        <p className="stat-line">
          {status.memory.facts} saved facts, {status.memory.episodes} remembered exchanges
        </p>
        {status.memory.error && <p className="hint warn">{status.memory.error} Start Ollama and run: ollama pull nomic-embed-text</p>}
        <button className="quiet-button wide" onClick={run(async () => onStatus(await bridge.newConversation()))}>
          Start a new conversation
        </button>
      </section>

      <section>
        <h3>Her mind</h3>
        {status.graph.ok ? (
          <p className="stat-line">
            {status.graph.entities} people, places and things, {status.graph.relations} connections. {status.graph.traits} traits, shaped by {status.graph.conversations}{' '}
            {status.graph.conversations === 1 ? 'conversation' : 'conversations'}.
          </p>
        ) : (
          <p className="hint warn">{status.graph.error ?? 'Her knowledge graph is offline.'}</p>
        )}
        <button className="quiet-button wide" onClick={run(async () => onStatus(await bridge.openGraph()))}>
          {status.graph.ok ? 'Explore in Neo4j Browser' : 'Try connecting again'}
        </button>
        <p className="hint">Her knowledge graph lives in Neo4j on this Mac. After each conversation she reflects once and her traits shift a little; that reflection uses a cent or two of credits.</p>
      </section>

      <section>
        <h3>Tools</h3>
        {status.mcpServers.length ? (
          <ul className="server-list">
            {status.mcpServers.map((srv) => (
              <li key={srv.name}>
                <span className={`dot ${srv.enabled ? 'dot-on' : ''}`} aria-hidden="true" />
                {srv.name}
                <span className="hint-inline">{srv.enabled ? (srv.autoApprove.includes('*') ? 'runs without asking' : `${srv.autoApprove.length} tools run without asking`) : 'off'}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">No extra tools yet.</p>
        )}
        <div className="button-row">
          <button className="quiet-button" onClick={run(() => bridge.openMcpConfig())}>
            Edit tools file
          </button>
          <button className="quiet-button" onClick={run(async () => onStatus(await bridge.reloadMcpConfig()))}>
            Reload tools
          </button>
        </div>
        <p className="hint">Memory and web search are built in. Anything that changes things outside Lilith asks you first.</p>
      </section>

      <section>
        <h3>Local model</h3>
        <LocalModelPicker status={status} update={(patch) => void update(patch)} />
      </section>

      <section>
        <h3>Claude API key</h3>
        {status.hasApiKey ? (
          <>
            <p className="stat-line">Saved in your Keychain. Model: {status.model}</p>
            <button className="quiet-button wide" onClick={run(async () => onStatus(await bridge.clearApiKey()))}>
              Remove key
            </button>
          </>
        ) : (
          <ApiKeyForm onStatus={onStatus} onError={onError} />
        )}
      </section>

      <section>
        <h3>Setup</h3>
        <button className="quiet-button wide" onClick={() => void update({ setupDone: false }).then(onClose)}>
          Run the setup wizard again
        </button>
      </section>
    </aside>
  )
}
