import { useEffect, useRef, useState } from 'react'
import type { AppStatus } from '@shared/types'
import { bridge } from '../bridge'

interface Props {
  status: AppStatus
  disabled: boolean
  onStatus: (status: AppStatus) => void
  onError: (message: string) => void
}

/**
 * The folder button in the top bar: pick the project you and Lilith are working on.
 * Each project keeps its own conversation; "Just us" is the everyday one.
 */
export function ProjectsMenu({ status, disabled, onStatus, onError }: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const active = status.projects.find((p) => p.id === status.activeProjectId) ?? null

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', close)
    }
  }, [open])

  const run = (action: () => Promise<AppStatus>) => {
    setOpen(false)
    action().then(onStatus, (err: unknown) => onError(err instanceof Error ? err.message : String(err)))
  }

  return (
    <div className="projects" ref={ref}>
      <button
        className={`quiet-button projects-button ${active ? 'has-project' : ''}`}
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        title={active ? `Working on ${active.name} (${active.path})` : 'Work on a project together'}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
        <span className="projects-name">{active ? active.name : 'Projects'}</span>
      </button>
      {open && (
        <div className="projects-menu" role="menu">
          <button role="menuitemradio" aria-checked={!active} className="projects-item" onClick={() => run(() => bridge.switchProject(null))}>
            <span className="projects-check">{active ? '' : '✓'}</span>
            <span className="projects-label">
              Just us
              <small>Your everyday conversation</small>
            </span>
          </button>
          {status.projects.map((p) => (
            <div key={p.id} className="projects-row">
              <button role="menuitemradio" aria-checked={p.id === active?.id} className="projects-item" onClick={() => run(() => bridge.switchProject(p.id))} title={p.path}>
                <span className="projects-check">{p.id === active?.id ? '✓' : ''}</span>
                <span className="projects-label">
                  {p.name}
                  <small>{p.path.replace(/^\/Users\/[^/]+/, '~')}</small>
                </span>
              </button>
              <button className="projects-remove" onClick={() => run(() => bridge.removeProject(p.id))} aria-label={`Remove ${p.name} from the list`} title="Remove from the list (the folder stays)">
                ×
              </button>
            </div>
          ))}
          <button role="menuitem" className="projects-item projects-add" onClick={() => run(() => bridge.addProject())}>
            <span className="projects-check">+</span>
            <span className="projects-label">Add a project folder…</span>
          </button>
        </div>
      )}
    </div>
  )
}
