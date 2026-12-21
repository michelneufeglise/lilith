import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { GalaxyScreen } from './GalaxyScreen'
import './styles.css'

// The same page serves three windows: the conversation, #orb (her side panel, docked to
// the right of the screen) and #galaxy (her drawing taking over the screen while she is busy).
const view = location.hash.slice(1)
if (view === 'galaxy') document.documentElement.classList.add('orb-mode')
if (view === 'orb') document.documentElement.classList.add('panel-mode')

createRoot(document.getElementById('root')!).render(
  <StrictMode>{view === 'orb' ? <App panel /> : view === 'galaxy' ? <GalaxyScreen /> : <App />}</StrictMode>
)
