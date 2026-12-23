import { BrowserWindow, Menu, Tray, app, dialog, globalShortcut, ipcMain, nativeImage, screen, session, shell, type MenuItemConstructorOptions } from 'electron'
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { AppStatus, GraphStatus, LocalStatus, LilithEvent, MemoryStats, Presence, Settings, VoiceCommand, VoiceState } from '@shared/types'
import { Brain, MODEL } from './brain'
import { localStatus } from './local-model'
import { commandFolder, terminal } from './terminal'
import { KnowledgeGraph, readGraphConfig } from './graph/graph'
import { Reflector } from './graph/reflect'
import { ensureMcpConfig } from './mcp-config'
import { embeddingsAvailable } from './memory/embeddings'
import { MemoryStore } from './memory/store'
import { dimMusic, restoreMusicNow } from './mac/dim-music'
import { Voice } from './voice'
import { activeProject, clearApiKey, getSpend, loadApiKey, loadHistory, loadProjects, loadSettings, pathIn, readJson, saveApiKey, saveProjects, saveSettings, writeJson } from './store'

const here = fileURLToPath(new URL('.', import.meta.url))

app.setName('Lilith')
// Optional separate data folder (handy for testing without touching your real memory).
if (process.env.LILITH_DATA_DIR) app.setPath('userData', process.env.LILITH_DATA_DIR)

// One Lilith at a time: opening her again shows the conversation instead.
if (!process.env.LILITH_SMOKE && !app.requestSingleInstanceLock()) {
  app.exit(0)
}
app.on('second-instance', () => showChat())

/** Smoke test: LILITH_SMOKE="message" sends one message at startup, logs events, then quits. */
const SMOKE = process.env.LILITH_SMOKE
/** With LILITH_SMOKE_VOICE="text" the smoke test speaks that text instead of messaging Claude. */
const SMOKE_VOICE = process.env.LILITH_SMOKE_VOICE

/** Talk to Lilith from anywhere. */
const TALK_SHORTCUT = 'Control+Alt+Space'
/** Her side panel: docked to the right edge of the screen, full height; you choose its width. */
const PANEL_WIDTH = { min: 340, start: 440, max: 760 }
const PANEL_STATE_FILE = 'panel-window.json'

/** The conversation window (optional; opened from the menu bar). */
let chatWin: BrowserWindow | null = null
/** Her side panel. It also hosts her voice, so it exists even while hidden. */
let orbWin: BrowserWindow | null = null
/** The full-screen galaxy behind her while she listens, thinks or speaks. Never takes the mouse. */
let galaxyWin: BrowserWindow | null = null
let galaxyHide: ReturnType<typeof setTimeout> | undefined
let presence: Presence = { activity: 'idle', mood: 'neutral', level: 0 }
let tray: Tray | null = null
let quitting = false
let voiceState: VoiceState = { listen: 'off', heard: '', speaking: false, notice: null }
/** Spotify is turned down (see updateMusic). */
let musicDown = false
let musicUp: ReturnType<typeof setTimeout> | undefined

/**
 * Spotify steps back while the microphone is on and while she speaks, and stays down while
 * she thinks between the two, so it does not swell up between your question and her answer.
 * It comes back a moment after she is done, not between her sentences.
 */
function updateMusic(): void {
  if (SMOKE) return // test runs leave your music alone
  const busy = voiceState.listen !== 'off' || voiceState.speaking || (musicDown && presence.activity === 'thinking')
  if (busy) {
    clearTimeout(musicUp)
    musicUp = undefined
    if (!musicDown) {
      musicDown = true
      dimMusic(true)
    }
  } else if (musicDown && !musicUp) {
    musicUp = setTimeout(() => {
      musicUp = undefined
      musicDown = false
      dimMusic(false)
    }, 1200)
  }
}
let memoryStats: MemoryStats = { facts: 0, episodes: 0, embeddingsOk: false }

const memory = new MemoryStore(pathIn('memory'))
const graph = new KnowledgeGraph(readGraphConfig(pathIn('neo4j.json')))
let graphStatus: GraphStatus = { ok: false, entities: 0, relations: 0, traits: 0, conversations: 0 }
let localState: LocalStatus = { running: false, models: [] }

async function refreshLocal(fresh = false): Promise<void> {
  localState = await localStatus(fresh)
}

const emit = (event: LilithEvent) => {
  if (SMOKE) {
    console.log('[smoke:event]', JSON.stringify(event).slice(0, 400))
    if (event.type === (SMOKE_VOICE ? 'tts-done' : 'turn-end')) setTimeout(() => app.quit(), 1500)
  }
  for (const w of windows()) w.webContents.send('lilith:event', event)
}

const windows = (): BrowserWindow[] => [chatWin, orbWin].filter((w): w is BrowserWindow => !!w && !w.isDestroyed())
const isOurs = (wc: Electron.WebContents | null | undefined) => !!wc && windows().some((w) => w.webContents === wc)

async function refreshMemoryStats(): Promise<void> {
  try {
    const [counts, embeddingsOk] = await Promise.all([memory.stats(), embeddingsAvailable()])
    memoryStats = { ...counts, embeddingsOk, error: embeddingsOk ? undefined : 'Ollama with nomic-embed-text is not reachable, so memory search is off.' }
  } catch (err) {
    memoryStats = { facts: 0, episodes: 0, embeddingsOk: false, error: err instanceof Error ? err.message : String(err) }
  }
}

const reflector = new Reflector(memory, graph, () => void brain.refreshCharacter().then(pushStatus))
const brain = new Brain(memory, graph, reflector, emit, () => void pushStatus())
terminal.onEvent(emit)

/** Connects to Neo4j (again). Lilith works without it, just without her graph. */
async function openGraph(): Promise<void> {
  try {
    await graph.open(loadSettings().userName)
    await brain.refreshCharacter()
    void reflector.drain()
  } catch (err) {
    graphStatus = { ok: false, entities: 0, relations: 0, traits: 0, conversations: 0, error: graphError(err) }
  }
}

function graphError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  if (/neo4j\.json/.test(msg)) return 'No Neo4j settings yet (neo4j.json in her data folder).'
  if (/ECONNREFUSED|Could not perform discovery|ServiceUnavailable|connect/i.test(msg)) return 'Neo4j is not running. Start it with: brew services start neo4j'
  if (/auth|credentials|Unauthorized/i.test(msg)) return 'Neo4j rejected the password in neo4j.json.'
  return msg
}

async function refreshGraphStats(): Promise<void> {
  if (!graph.available) return
  try {
    graphStatus = await graph.stats()
  } catch (err) {
    graphStatus = { ...graphStatus, ok: false, error: graphError(err) }
  }
}

const voice = new Voice(emit, (chunk) => {
  if (SMOKE) console.log('[smoke:audio]', chunk.id, chunk.sampleRate, chunk.samples.length)
  if (orbWin && !orbWin.isDestroyed()) orbWin.webContents.send('lilith:audio', chunk)
})

function status(): AppStatus {
  const settings = loadSettings()
  const hasApiKey = Boolean(loadApiKey())
  return {
    hasApiKey,
    canAnswer: hasApiKey || (settings.localMode !== 'off' && Boolean(settings.localModel)),
    local: localState,
    busy: brain.busy,
    sessionId: brain.currentSessionId,
    model: MODEL,
    spend: getSpend(settings.monthlyBudgetUsd),
    settings,
    memory: memoryStats,
    mcpServers: brain.mcpStatus.status,
    voice: voice.status,
    graph: graphStatus,
    projects: loadProjects().projects,
    activeProjectId: loadProjects().activeId
  }
}

async function pushStatus(): Promise<void> {
  if (!brain.busy) await Promise.all([refreshMemoryStats(), refreshGraphStats(), refreshLocal()])
  emit({ type: 'status', status: status() })
}

const preload = () => join(here, '../preload/index.cjs')

function loadRenderer(w: BrowserWindow, hash = ''): void {
  // Open external links in the default browser, never inside Lilith.
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  w.webContents.on('will-navigate', (event, url) => {
    if (url !== w.webContents.getURL()) event.preventDefault()
  })
  if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}${hash ? `#${hash}` : ''}`)
  else void w.loadFile(join(here, '../renderer/index.html'), hash ? { hash } : undefined)
}

/** The conversation window. Closing it only hides it; Lilith stays in the menu bar. */
function showChat(openSettings = false): void {
  if (!chatWin || chatWin.isDestroyed()) {
    chatWin = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 900,
      minHeight: 600,
      title: 'Lilith',
      backgroundColor: '#07060c',
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 18, y: 18 },
      show: false,
      webPreferences: { preload: preload(), contextIsolation: true, nodeIntegration: false, sandbox: true }
    })
    const w = chatWin
    w.once('ready-to-show', () => {
      w.show()
      if (openSettings) w.webContents.send('lilith:event', { type: 'open-settings' } satisfies LilithEvent)
    })
    w.on('close', (e) => {
      if (quitting) return
      e.preventDefault()
      w.hide()
    })
    w.on('hide', () => void app.dock?.hide())
    w.on('show', () => void app.dock?.show())
    loadRenderer(w)
    return
  }
  chatWin.show()
  chatWin.focus()
  if (openSettings) chatWin.webContents.send('lilith:event', { type: 'open-settings' } satisfies LilithEvent)
}

/** Where the panel goes: the right edge of the screen it is on, from the menu bar to the Dock. */
function panelBounds(width?: number): Electron.Rectangle {
  const saved = readJson<{ width?: number }>(PANEL_STATE_FILE, {})
  const w = Math.round(Math.min(PANEL_WIDTH.max, Math.max(PANEL_WIDTH.min, width ?? saved.width ?? PANEL_WIDTH.start)))
  const area = orbWin && !orbWin.isDestroyed() ? screen.getDisplayMatching(orbWin.getBounds()).workArea : screen.getPrimaryDisplay().workArea
  return { x: area.x + area.width - w, y: area.y, width: w, height: area.height }
}

/** Where her drawing sits inside the panel (window px): the takeover spreads out from there. */
function drawingCentre(): { x: number; y: number } {
  const [w] = orbWin!.getSize()
  return { x: w / 2, y: 52 + ((0.95 * w) / 1.766 + 40) / 2 }
}

/** Her side panel: docked to the right of the screen, above your other windows and on every Space. */
function createOrb(): void {
  orbWin = new BrowserWindow({
    ...panelBounds(),
    minWidth: PANEL_WIDTH.min,
    maxWidth: PANEL_WIDTH.max,
    frame: false,
    backgroundColor: '#ded9d4',
    hasShadow: true,
    resizable: true,
    movable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    title: 'Lilith',
    webPreferences: {
      preload: preload(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Her voice runs here, also while the panel is hidden.
      backgroundThrottling: false
    }
  })
  const w = orbWin
  // One step above the takeover.
  w.setAlwaysOnTop(true, 'floating', 1)
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  w.once('ready-to-show', () => {
    if (loadSettings().showSphere) w.showInactive()
  })
  // Drag its left edge to make it wider or narrower; it stays docked to the right.
  w.on('resize', () => {
    const b = w.getBounds()
    const want = panelBounds(b.width)
    if (b.x !== want.x || b.y !== want.y || b.height !== want.height || b.width !== want.width) w.setBounds(want)
  })
  w.on('resized', () => {
    writeJson(PANEL_STATE_FILE, { width: w.getBounds().width })
    updateGalaxy()
  })
  w.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    setSphereVisible(false)
  })
  loadRenderer(w, 'orb')
}

/** Screens added, removed or rearranged, or the Dock moved: dock the panel again. */
function redockPanel(): void {
  if (orbWin && !orbWin.isDestroyed()) orbWin.setBounds(panelBounds(orbWin.getBounds().width))
}

/** She leans towards your cursor anywhere on screen, so she gets told where it is. */
let lastCursor = ''
function trackCursor(): void {
  setInterval(() => {
    if (!orbWin || orbWin.isDestroyed() || !orbWin.isVisible()) return
    const c = screen.getCursorScreenPoint()
    const [ox, oy] = orbWin.getPosition()
    const at = drawingCentre()
    const dx = c.x - (ox + at.x)
    const dy = c.y - (oy + at.y)
    const key = `${dx},${dy}`
    if (key === lastCursor) return
    lastCursor = key
    orbWin.webContents.send('lilith:event', { type: 'cursor', dx, dy } satisfies LilithEvent)
  }, 50)
}

function setSphereVisible(show: boolean): void {
  saveSettings({ showSphere: show })
  if (orbWin && !orbWin.isDestroyed()) {
    if (show) orbWin.showInactive()
    else orbWin.hide()
  }
  if (!show) hideGalaxy(0)
  updateTray()
  void pushStatus()
}

function createGalaxy(): void {
  galaxyWin = new BrowserWindow({
    ...screen.getPrimaryDisplay().workArea,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    title: 'Lilith galaxy',
    webPreferences: { preload: preload(), contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  const w = galaxyWin
  w.setAlwaysOnTop(true, 'floating', 0)
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  w.setIgnoreMouseEvents(true)
  w.on('close', (e) => {
    if (!quitting) e.preventDefault()
  })
  loadRenderer(w, 'galaxy')
}

function hideGalaxy(delay: number): void {
  clearTimeout(galaxyHide)
  galaxyHide = setTimeout(() => {
    if (galaxyWin && !galaxyWin.isDestroyed() && presence.activity !== 'listening' && presence.activity !== 'thinking' && presence.activity !== 'speaking') galaxyWin.hide()
  }, delay)
}

/** Passes her state and where her drawing is to the takeover, and shows or hides it. */
function updateGalaxy(): void {
  if (!galaxyWin || galaxyWin.isDestroyed() || !orbWin || orbWin.isDestroyed()) return
  const busy = presence.activity === 'listening' || presence.activity === 'thinking' || presence.activity === 'speaking'
  const wanted = busy && orbWin.isVisible() && loadSettings().galaxyTakeover
  const [ox, oy] = orbWin.getPosition()
  const at = drawingCentre()
  const centre = { x: ox + at.x, y: oy + at.y }
  const area = screen.getDisplayNearestPoint(centre).workArea
  if (wanted) {
    clearTimeout(galaxyHide)
    const b = galaxyWin.getBounds()
    if (b.x !== area.x || b.y !== area.y || b.width !== area.width || b.height !== area.height) galaxyWin.setBounds(area)
    if (!galaxyWin.isVisible()) galaxyWin.showInactive()
  }
  const sent: Presence = wanted ? presence : { ...presence, activity: 'idle' }
  galaxyWin.webContents.send('lilith:event', { type: 'presence', presence: sent, cx: centre.x - area.x, cy: centre.y - area.y } satisfies LilithEvent)
  // Let it pull back before hiding the window.
  if (!wanted && galaxyWin.isVisible()) hideGalaxy(2500)
}

function voiceCommand(command: VoiceCommand): void {
  emit({ type: 'voice-command', command })
}

function talk(): void {
  if (!loadApiKey()) return showChat()
  voiceCommand({ type: 'toggle' })
}

function menuItems(): MenuItemConstructorOptions[] {
  const sphere = loadSettings().showSphere
  return [
    { label: voiceState.listen === 'on' ? 'Done talking' : 'Talk to Lilith', accelerator: TALK_SHORTCUT, registerAccelerator: false, click: talk },
    { label: 'Open conversation', click: () => showChat() },
    { label: sphere ? 'Hide her panel' : 'Show her panel', click: () => setSphereVisible(!sphere) },
    { type: 'separator' },
    {
      label: 'Her mind in Neo4j Browser',
      click: () => {
        void (async () => {
          if (!graph.available) await openGraph()
          if (graph.available) await shell.openExternal('http://localhost:7474/browser/')
          else showChat(true)
        })()
      }
    },
    { label: 'Settings…', click: () => showChat(true) },
    { type: 'separator' },
    {
      label: 'Quit Lilith',
      accelerator: 'Command+Q',
      click: () => {
        quitting = true
        app.quit()
      }
    }
  ]
}

function trayIcon(): Electron.NativeImage {
  const image = nativeImage.createFromPath(join(app.getAppPath(), 'resources', 'trayTemplate.png'))
  image.setTemplateImage(true)
  return image
}

function updateTray(): void {
  if (!tray) {
    tray = new Tray(trayIcon())
    tray.setToolTip('Lilith')
  }
  tray.setContextMenu(Menu.buildFromTemplate(menuItems()))
}

function registerIpc(): void {
  ipcMain.handle('lilith:getStatus', async () => {
    await Promise.all([refreshMemoryStats(), refreshGraphStats(), refreshLocal(true)])
    return status()
  })
  ipcMain.handle('lilith:getHistory', () => loadHistory())
  ipcMain.handle('lilith:send', (_e, text: string, files?: unknown) =>
    brain.send(String(text), Array.isArray(files) ? files.filter((f): f is string => typeof f === 'string') : [])
  )
  ipcMain.handle('lilith:pickFiles', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options = { title: 'Attach files for Lilith', properties: ['openFile', 'multiSelections'] as Array<'openFile' | 'multiSelections'> }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return result.canceled ? [] : result.filePaths.map((path) => ({ name: basename(path), path }))
  })
  ipcMain.handle('lilith:addProject', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options = { title: 'Choose a project folder to work on with Lilith', buttonLabel: 'Work on this folder', properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const path = result.filePaths[0]
    if (result.canceled || !path) return status()
    const state = loadProjects()
    let project = state.projects.find((p) => p.path === path)
    if (!project) {
      project = { id: randomUUID().slice(0, 8), name: basename(path) || path, path }
      state.projects.push(project)
    }
    if (state.activeId !== project.id) {
      saveProjects({ ...state, activeId: project.id })
      await brain.projectChanged()
    } else saveProjects(state)
    return status()
  })
  ipcMain.handle('lilith:switchProject', async (_e, id: unknown) => {
    const state = loadProjects()
    const next = typeof id === 'string' && state.projects.some((p) => p.id === id) ? id : null
    if (next !== state.activeId) {
      saveProjects({ ...state, activeId: next })
      await brain.projectChanged()
    }
    return status()
  })
  ipcMain.handle('lilith:removeProject', async (_e, id: unknown) => {
    const state = loadProjects()
    const wasActive = state.activeId === id
    saveProjects({ projects: state.projects.filter((p) => p.id !== id), activeId: wasActive ? null : state.activeId })
    if (wasActive) await brain.projectChanged()
    return status()
  })
  ipcMain.handle('lilith:getTerminal', () => terminal.list())
  ipcMain.handle('lilith:runCommand', (_e, command: unknown) => {
    const text = typeof command === 'string' ? command.trim() : ''
    if (!text || text.length > 4000) return
    void terminal.run(text, commandFolder(activeProject()?.path), 'you', 600_000)
  })
  ipcMain.handle('lilith:killCommand', (_e, id: unknown) => terminal.kill(String(id)))
  ipcMain.handle('lilith:clearTerminal', () => terminal.clear())
  ipcMain.handle('lilith:interrupt', () => brain.interrupt())
  ipcMain.handle('lilith:newConversation', async () => {
    await brain.newConversation()
    return status()
  })
  ipcMain.handle('lilith:answerApproval', (_e, id: string, allow: boolean) => brain.answerApproval(String(id), Boolean(allow)))
  ipcMain.handle('lilith:setApiKey', async (_e, key: string) => {
    const trimmed = String(key).trim()
    if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(trimmed)) throw new Error('That does not look like a Claude API key (it should start with sk-ant-).')
    saveApiKey(trimmed)
    await brain.stop()
    return status()
  })
  ipcMain.handle('lilith:clearApiKey', async () => {
    clearApiKey()
    await brain.stop()
    return status()
  })
  ipcMain.handle('lilith:updateSettings', async (_e, patch: Partial<Settings>) => {
    const before = loadSettings()
    const after = saveSettings(sanitizeSettings(patch))
    // Effort and name are part of the session's setup: restart it (the conversation resumes).
    if (before.effort !== after.effort || before.userName !== after.userName) await brain.stop()
    if (before.listenLocale !== after.listenLocale) voice.localeChanged()
    if (before.userName !== after.userName && graph.available) await graph.open(after.userName).catch(() => undefined)
    if (before.speakReplies === 'never' && after.speakReplies !== 'never') voice.warm()
    if (before.showSphere !== after.showSphere) setSphereVisible(after.showSphere)
    // Every window follows (e.g. the setup wizard closes everywhere once it's done).
    emit({ type: 'status', status: status() })
    return status()
  })
  ipcMain.handle('lilith:openGraph', async () => {
    if (!graph.available) await openGraph()
    await refreshGraphStats()
    if (graph.available) await shell.openExternal('http://localhost:7474/browser/')
    return status()
  })
  ipcMain.handle('lilith:openMcpConfig', async () => {
    await shell.openPath(ensureMcpConfig())
  })
  ipcMain.handle('lilith:reloadMcpConfig', async () => {
    await brain.reloadMcp()
    return status()
  })
  ipcMain.handle('lilith:pickAvatar', async () => {
    if (!chatWin) return false
    const result = await dialog.showOpenDialog(chatWin, {
      title: 'Choose a VRM avatar',
      filters: [{ name: 'VRM avatar', extensions: ['vrm'] }],
      properties: ['openFile']
    })
    if (result.canceled || !result.filePaths[0]) return false
    copyFileSync(result.filePaths[0], pathIn('avatar.vrm'))
    saveSettings({ avatarMode: 'vrm' })
    void pushStatus()
    return true
  })
  ipcMain.handle('lilith:speak', (_e, id: string, text: string) => voice.speak(String(id), String(text)))
  ipcMain.handle('lilith:stopSpeaking', () => voice.stopSpeaking())
  ipcMain.handle('lilith:listenStart', () => voice.listenStart())
  ipcMain.handle('lilith:listenStop', () => voice.listenStop())
  ipcMain.handle('lilith:listenCancel', () => voice.listenCancel())
  ipcMain.on('lilith:mic', (e, chunk: unknown) => {
    if (isOurs(e.sender) && ArrayBuffer.isView(chunk)) voice.mic(chunk)
  })
  ipcMain.handle('lilith:voiceCommand', (_e, command: VoiceCommand) => {
    if (['toggle', 'cancel', 'stop-speaking'].includes(command?.type)) voiceCommand({ type: command.type } as VoiceCommand)
    else if (command?.type === 'say' && typeof command.text === 'string') voiceCommand({ type: 'say', text: command.text.slice(0, 300) })
  })
  ipcMain.on('lilith:voiceState', (e, state: VoiceState) => {
    if (e.sender !== orbWin?.webContents) return
    const listenChanged = state.listen !== voiceState.listen
    voiceState = state
    emit({ type: 'voice-state', state })
    if (listenChanged) updateTray()
    updateMusic()
  })
  ipcMain.handle('lilith:getVoiceState', () => voiceState)
  ipcMain.handle('lilith:showConversation', (_e, openSettings?: boolean) => showChat(Boolean(openSettings)))
  ipcMain.on('lilith:orbPresence', (e, p: Presence) => {
    if (!orbWin || e.sender !== orbWin.webContents || !p || typeof p.activity !== 'string') return
    presence = { activity: p.activity, mood: p.mood, level: Math.min(1, Math.max(0, Number(p.level) || 0)) }
    updateGalaxy()
    updateMusic()
  })
  ipcMain.on('lilith:orbMenu', () => {
    if (orbWin) Menu.buildFromTemplate(menuItems()).popup({ window: orbWin })
  })
  ipcMain.handle('lilith:loadAvatar', () => {
    const file = pathIn('avatar.vrm')
    if (!existsSync(file)) return null
    const buf = readFileSync(file)
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  })
}

function sanitizeSettings(patch: Partial<Settings>): Partial<Settings> {
  const out: Partial<Settings> = {}
  if (patch.effort && ['low', 'medium', 'high'].includes(patch.effort)) out.effort = patch.effort
  if (typeof patch.monthlyBudgetUsd === 'number' && patch.monthlyBudgetUsd >= 0) out.monthlyBudgetUsd = Math.min(patch.monthlyBudgetUsd, 10_000)
  if (typeof patch.idleResetHours === 'number' && patch.idleResetHours >= 0) out.idleResetHours = Math.min(patch.idleResetHours, 24 * 30)
  if (patch.avatarMode === 'orb' || patch.avatarMode === 'vrm') out.avatarMode = patch.avatarMode
  if (typeof patch.userName === 'string') out.userName = patch.userName.slice(0, 80)
  if (patch.speakReplies && ['voice', 'always', 'never'].includes(patch.speakReplies)) out.speakReplies = patch.speakReplies
  if (typeof patch.ttsVoice === 'string' && /^[ab][fm]_[a-z]+$/.test(patch.ttsVoice)) out.ttsVoice = patch.ttsVoice
  if (typeof patch.ttsSpeed === 'number' && Number.isFinite(patch.ttsSpeed)) out.ttsSpeed = Math.min(1.4, Math.max(0.7, patch.ttsSpeed))
  if (typeof patch.listenLocale === 'string' && /^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})*$/.test(patch.listenLocale)) out.listenLocale = patch.listenLocale
  if (typeof patch.showSphere === 'boolean') out.showSphere = patch.showSphere
  if (typeof patch.galaxyTakeover === 'boolean') out.galaxyTakeover = patch.galaxyTakeover
  if (typeof patch.showChangesInCode === 'boolean') out.showChangesInCode = patch.showChangesInCode
  if (typeof patch.localModel === 'string' && /^[\w./:@+-]{0,120}$/.test(patch.localModel)) out.localModel = patch.localModel
  if (patch.localMode && ['off', 'fallback', 'always'].includes(patch.localMode)) out.localMode = patch.localMode
  if (typeof patch.setupDone === 'boolean') out.setupDone = patch.setupDone
  return out
}

app.whenReady().then(async () => {
  ensureMcpConfig()
  try {
    await memory.open()
  } catch (err) {
    console.error('Memory failed to open:', err)
  }
  await openGraph()
  await Promise.all([refreshMemoryStats(), refreshGraphStats()])
  // The microphone is only for Lilith's own window; nothing else may ask.
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const audioOnly = permission === 'media' && 'mediaTypes' in details && (details.mediaTypes ?? []).every((t) => t === 'audio')
    callback(isOurs(wc) && audioOnly)
  })
  session.defaultSession.setPermissionCheckHandler((wc, permission) => permission === 'media' && isOurs(wc))
  registerIpc()
  createGalaxy()
  createOrb()
  screen.on('display-added', redockPanel)
  screen.on('display-removed', redockPanel)
  screen.on('display-metrics-changed', redockPanel)
  trackCursor()
  updateTray()
  if (!globalShortcut.register(TALK_SHORTCUT, talk)) console.error(`[lilith] could not register ${TALK_SHORTCUT}; another app is using it`)
  // Lilith lives in the menu bar; the conversation window opens on first run or on request.
  if (!loadApiKey() || SMOKE || process.env.ELECTRON_RENDERER_URL) showChat()
  else void app.dock?.hide()
  voice.initStt()
  if (loadSettings().speakReplies !== 'never') voice.warm()
  if (SMOKE) {
    console.log('[smoke:status]', JSON.stringify(status()))
    chatWin?.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        void chatWin?.webContents
          .executeJavaScript(`[typeof window.lilith, document.querySelector('.wordmark')?.textContent, !!document.querySelector('canvas.stage-canvas'), document.querySelector('.conversation') ? 'ui' : 'no-ui'].join('|')`)
          .then((r) => console.log('[smoke:renderer]', r))
        void orbWin?.webContents
          .executeJavaScript(`[document.documentElement.className, !!document.querySelector('canvas.stage-canvas'), getComputedStyle(document.body).backgroundColor].join('|')`)
          .then((r) => console.log('[smoke:orb]', r, orbWin?.isVisible() ? 'visible' : 'hidden', JSON.stringify(orbWin?.getBounds())))
        // LILITH_SMOKE_PRESENCE=thinking pretends she is busy, to capture the takeover galaxy.
        const busy = process.env.LILITH_SMOKE_PRESENCE as Presence['activity'] | undefined
        if (busy && process.env.LILITH_SMOKE_CAPTURE) {
          presence = { activity: busy, mood: 'happy', level: 0.4 }
          updateGalaxy()
          setTimeout(() => {
            console.log('[smoke:galaxy]', galaxyWin?.isVisible() ? 'visible' : 'hidden', JSON.stringify(galaxyWin?.getBounds()))
            void galaxyWin?.webContents.capturePage().then((img) => writeFileSync(`${process.env.LILITH_SMOKE_CAPTURE}-galaxy.png`, img.toPNG()))
          }, 3000)
        }
        if (process.env.LILITH_SMOKE_CAPTURE)
          void orbWin?.webContents.capturePage().then((img) => {
            writeFileSync(process.env.LILITH_SMOKE_CAPTURE!, img.toPNG())
            console.log('[smoke:capture]', process.env.LILITH_SMOKE_CAPTURE)
          })
      }, 2500)
    })
    for (const w of windows())
      w.webContents.on('console-message', (e) => {
        if (e.level === 'error') console.log('[smoke:renderer-error]', e.message)
      })
    if (SMOKE_VOICE) setTimeout(() => voice.speak('smoke-1', SMOKE_VOICE), 1000)
    else
      setTimeout(() => brain.send(SMOKE, process.env.LILITH_SMOKE_FILES?.split(":").filter(Boolean)).catch((err: unknown) => {
        console.log('[smoke:send-error]', err instanceof Error ? err.message : String(err))
        app.quit()
      }), 2500)
    setTimeout(() => app.quit(), 90_000)
  }
  app.on('activate', () => showChat())
})

// She stays in the menu bar when windows close.
app.on('window-all-closed', () => undefined)

app.on('will-quit', () => globalShortcut.unregisterAll())

app.on('before-quit', () => {
  quitting = true
  restoreMusicNow()
  terminal.killAll(undefined, 'Lilith quit.')
  void brain.stop()
  voice.dispose()
  void graph.close()
})
