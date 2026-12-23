import { useState } from 'react'
import { KOKORO_VOICES, type AppStatus, type Settings } from '@shared/types'
import { bridge } from '../bridge'
import { LocalModelPicker } from './LocalModelPicker'
import { EFFORTS, FALLBACK_LOCALES, SPEAK, languageName } from './SettingsPanel'
import { ApiKeyForm } from './SetupGuide'

interface Props {
  status: AppStatus
  onStatus: (s: AppStatus) => void
  onError: (message: string) => void
}

const SPOKEN = { voice: 'out loud when you talk to me', always: 'every reply out loud', never: 'on screen only' } as const

const STEPS = ['You', 'Her mind', 'Local model', 'Voice', 'Presence', 'Projects', 'Ready'] as const

/**
 * The first-launch wizard: every choice that matters, one step at a time. Each choice is saved
 * as you make it, so closing halfway loses nothing; Settings has all of it later too.
 */
export function SetupWizard({ status, onStatus, onError }: Props) {
  const [step, setStep] = useState(0)
  const [name, setName] = useState(status.settings.userName)
  const [budget, setBudget] = useState(String(status.settings.monthlyBudgetUsd))
  const s = status.settings

  const update = (patch: Partial<Settings>) =>
    bridge.updateSettings(patch).then(onStatus, (err: unknown) => onError(err instanceof Error ? err.message : String(err)))

  const next = () => {
    if (step === 0 && name.trim() !== s.userName) void update({ userName: name.trim() })
    if (step === 1 && Number(budget) >= 0 && Number(budget) !== s.monthlyBudgetUsd) void update({ monthlyBudgetUsd: Number(budget) })
    setStep((n) => Math.min(n + 1, STEPS.length - 1))
  }
  const finish = () => void update({ setupDone: true })

  const local = s.localMode !== 'off' && s.localModel ? s.localModel : null
  const opus = status.hasApiKey && s.localMode !== 'always'
  const thinker = opus ? 'Claude Opus 5.5' : local ? `${local}, on this Mac` : null
  const backup = opus && local ? `${local} when Opus can't` : 'none'

  return (
    <div className="wizard" role="dialog" aria-modal="true" aria-labelledby="wizard-title">
      <div className="wizard-card">
        <ol className="wizard-steps" aria-label="Setup steps">
          {STEPS.map((label, i) => (
            <li key={label} className={i === step ? 'current' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
              <button type="button" onClick={() => setStep(i)} title={label}>
                <span className="sr-only">{label}</span>
              </button>
            </li>
          ))}
        </ol>
        <p className="wizard-count">
          Step {step + 1} of {STEPS.length}
        </p>

        {step === 0 && (
          <section>
            <h2 id="wizard-title">Hello. I'm Lilith.</h2>
            <p>Let's set me up. It takes a minute, and you can change all of it later in Settings.</p>
            <label className="field">
              <span>What should I call you?</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your first name" autoFocus onKeyDown={(e) => e.key === 'Enter' && next()} />
            </label>
          </section>
        )}

        {step === 1 && (
          <section>
            <h2 id="wizard-title">My mind</h2>
            <p>I think with Claude Opus 5.5, using your own Anthropic API key. With a Max plan its included API credits pay for me.</p>
            {status.hasApiKey ? (
              <p className="stat-line">Your key is saved in your Keychain.</p>
            ) : (
              <>
                <p className="hint">
                  Create a key at <a href="https://platform.claude.com/keys/api-keys" target="_blank" rel="noreferrer">platform.claude.com</a> and paste it here. It is encrypted in your Keychain and only ever sent to Anthropic. No key? You can skip this and use a local model only.
                </p>
                <ApiKeyForm onStatus={onStatus} onError={onError} />
              </>
            )}
            <p className="field-label" id="wiz-effort">How hard I think</p>
            <div className="segmented" role="radiogroup" aria-labelledby="wiz-effort">
              {EFFORTS.map((o) => (
                <button key={o.value} role="radio" aria-checked={s.effort === o.value} className={s.effort === o.value ? 'on' : ''} onClick={() => void update({ effort: o.value })}>
                  {o.label}
                </button>
              ))}
            </div>
            <p className="hint">{EFFORTS.find((o) => o.value === s.effort)?.hint}</p>
            <label className="field">
              <span>Monthly budget (USD)</span>
              <input inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} />
            </label>
            <p className="hint">I stop using Opus once this month's estimated spend reaches it.</p>
          </section>
        )}

        {step === 2 && (
          <section>
            <h2 id="wizard-title">My local mind</h2>
            <p>A model running in Ollama on your Mac: free, private and offline. It knows your memories and who I am, but it's smaller than Opus and has no tools.</p>
            <LocalModelPicker status={status} update={(patch) => void update(patch)} />
          </section>
        )}

        {step === 3 && (
          <section>
            <h2 id="wizard-title">My voice</h2>
            <p className="field-label" id="wiz-speak">When I speak my answers</p>
            <div className="segmented" role="radiogroup" aria-labelledby="wiz-speak">
              {SPEAK.map((o) => (
                <button key={o.value} role="radio" aria-checked={s.speakReplies === o.value} className={s.speakReplies === o.value ? 'on' : ''} onClick={() => void update({ speakReplies: o.value })}>
                  {o.label}
                </button>
              ))}
            </div>
            <p className="hint">{SPEAK.find((o) => o.value === s.speakReplies)?.hint}</p>
            <label className="field">
              <span>My voice</span>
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
            <button className="quiet-button wide" onClick={() => void bridge.voiceCommand({ type: 'say', text: `Hello${name.trim() ? `, ${name.trim().split(' ')[0]}` : ''}. This is how I sound.` })}>
              Hear me
            </button>
            <label className="field">
              <span>The language you speak to me in</span>
              <select value={s.listenLocale} onChange={(e) => void update({ listenLocale: e.target.value })}>
                {(status.voice.locales.length ? status.voice.locales : FALLBACK_LOCALES).map((tag) => (
                  <option key={tag} value={tag}>
                    {languageName(tag)} ({tag})
                  </option>
                ))}
              </select>
            </label>
            <p className="hint">Click my drawing or press ⌃⌥ Space from any app to talk to me. macOS asks once for the microphone.</p>
          </section>
        )}

        {step === 4 && (
          <section>
            <h2 id="wizard-title">Where I live</h2>
            <p className="field-label" id="wiz-panel">My panel on the right of your screen</p>
            <div className="segmented" role="radiogroup" aria-labelledby="wiz-panel">
              <button role="radio" aria-checked={s.showSphere} className={s.showSphere ? 'on' : ''} onClick={() => void update({ showSphere: true })}>
                Show
              </button>
              <button role="radio" aria-checked={!s.showSphere} className={!s.showSphere ? 'on' : ''} onClick={() => void update({ showSphere: false })}>
                Hide
              </button>
            </div>
            <p className="hint">Hidden, I stay in the menu bar; its icon opens our conversation.</p>
            <p className="field-label" id="wiz-takeover">While I'm busy</p>
            <div className="segmented" role="radiogroup" aria-labelledby="wiz-takeover">
              <button role="radio" aria-checked={s.galaxyTakeover} className={s.galaxyTakeover ? 'on' : ''} onClick={() => void update({ galaxyTakeover: true })}>
                Fill the screen
              </button>
              <button role="radio" aria-checked={!s.galaxyTakeover} className={!s.galaxyTakeover ? 'on' : ''} onClick={() => void update({ galaxyTakeover: false })}>
                Stay small
              </button>
            </div>
            <p className="hint">Filling the screen lays my drawing large across your desktop while I listen, think and talk.</p>
          </section>
        )}

        {step === 5 && (
          <section>
            <h2 id="wizard-title">Working together</h2>
            <p>Give me a project folder and I can read it and change files in it, asking you before every change.</p>
            {status.projects.length > 0 && (
              <ul className="wizard-list">
                {status.projects.map((p) => (
                  <li key={p.id} title={p.path}>
                    {p.name}
                  </li>
                ))}
              </ul>
            )}
            <button className="quiet-button wide" onClick={() => bridge.addProject().then(onStatus, (err: unknown) => onError(err instanceof Error ? err.message : String(err)))}>
              Add a project folder…
            </button>
            <p className="field-label" id="wiz-code">When I change a file</p>
            <div className="segmented" role="radiogroup" aria-labelledby="wiz-code">
              <button role="radio" aria-checked={s.showChangesInCode} className={s.showChangesInCode ? 'on' : ''} onClick={() => void update({ showChangesInCode: true })}>
                Show in VS Code
              </button>
              <button role="radio" aria-checked={!s.showChangesInCode} className={!s.showChangesInCode ? 'on' : ''} onClick={() => void update({ showChangesInCode: false })}>
                Don't open
              </button>
            </div>
            <p className="hint">VS Code comes forward with the project and every changed file, the one I just changed in front.</p>
          </section>
        )}

        {step === 6 && (
          <section>
            <h2 id="wizard-title">{thinker ? 'Ready when you are.' : 'Almost there.'}</h2>
            <dl className="wizard-summary">
              <dt>Thinking</dt>
              <dd>{thinker ?? 'nothing yet'}</dd>
              <dt>Backup</dt>
              <dd>{backup}</dd>
              <dt>Voice</dt>
              <dd>
                {KOKORO_VOICES.find((v) => v.id === s.ttsVoice)?.name ?? s.ttsVoice}, {SPOKEN[s.speakReplies]}
              </dd>
              <dt>Projects</dt>
              <dd>{status.projects.length ? status.projects.map((p) => p.name).join(', ') : 'none yet'}</dd>
            </dl>
            {!status.canAnswer && <p className="hint warn">I can't answer yet: add an API key (step 2) or pick a local model (step 3).</p>}
          </section>
        )}

        <div className="wizard-buttons">
          {step > 0 ? (
            <button className="quiet-button" onClick={() => setStep((n) => n - 1)}>
              Back
            </button>
          ) : (
            <button className="quiet-button" onClick={finish} title="Use the defaults; everything is in Settings later">
              Skip setup
            </button>
          )}
          {step < STEPS.length - 1 ? (
            <button className="send-button" onClick={next}>
              Next
            </button>
          ) : (
            <button className="send-button" onClick={finish}>
              {status.canAnswer ? 'Start talking' : 'Finish anyway'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
