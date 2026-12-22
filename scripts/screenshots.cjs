// Takes the screenshots in docs/screenshots from the built renderer (npm run build first),
// off-screen, with the design preview's sample conversation (no API key, no data of yours).
// Usage: npx electron scripts/screenshots.cjs, then python3 scripts/compose-screenshots.py
// Writes raw captures to docs/screenshots/raw (not committed); the compose script arranges them.

const { app, BrowserWindow } = require('electron')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const root = join(__dirname, '..')
const page = join(root, 'out/renderer/index.html')
const raw = join(root, 'docs/screenshots/raw')
const SCALE = 2
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function open(hash, width, height) {
  const win = new BrowserWindow({
    width: width * SCALE,
    height: height * SCALE,
    show: false,
    backgroundColor: '#ded9d4',
    webPreferences: { offscreen: true, contextIsolation: true, sandbox: true }
  })
  win.webContents.setFrameRate(30)
  await (hash ? win.loadFile(page, { hash }) : win.loadFile(page)).catch((err) => console.log('load:', err.message.slice(0, 80)))
  // Lay the page out at its real size and draw it at twice the pixels, like a Retina screen.
  win.webContents.setZoomFactor(SCALE)
  await sleep(2500)
  return win
}

const js = (win, code) => win.webContents.executeJavaScript(code)
const save = async (win, name, rect) => {
  const img = await win.webContents.capturePage(rect)
  writeFileSync(join(raw, `${name}.png`), img.toPNG())
  console.log('saved', name, img.getSize())
}

/** Waits until her face has settled on one drawing (not mid-blink or mid-change). */
const settle = (win, expression) =>
  js(win, `new Promise((done) => { const want = ${expression}; const t0 = performance.now(); const id = setInterval(() => {
    const f = window.__stage.face
    if ((f.to === want && f.from === want && f.t >= 1) || performance.now() - t0 > 8000) { clearInterval(id); setTimeout(done, 120) }
  }, 20) })`)

const EXPRESSIONS = ['open', 'blinking', 'listening', 'thinking', 'guarded', 'empathic', 'curious', 'tired', 'surprised', 'angry', 'sad', 'amused', 'skeptical', 'dreaming', 'afraid', 'proud', 'suspicious', 'tearful', 'determined', 'disgusted', 'bored', 'peaceful', 'confused', 'ashamed', 'energetic', 'sly', 'pained', 'awestruck']
const at = (e) => EXPRESSIONS.indexOf(e)

app.whenReady().then(async () => {
  mkdirSync(raw, { recursive: true })

  // Her panel, with the sample conversation (she is in a happy mood: her amused drawing).
  const panel = await open('orb', 440, 900)
  await js(panel, `document.querySelector('.preview-flag')?.remove(); 1`)
  await settle(panel, at('amused'))
  await save(panel, 'panel')

  // A row of moods, cut from the panel's drawing.
  const rect = await js(panel, `(() => { document.querySelector('.mood-label').style.visibility = 'hidden'; const r = document.querySelector('.presence').getBoundingClientRect(); return { x: Math.round(r.x * ${SCALE}), y: Math.round((r.y + 14) * ${SCALE}), width: Math.round(r.width * ${SCALE}), height: Math.round((r.height - 34) * ${SCALE}) } })()`)
  for (const [mood, activity, expression] of [
    ['neutral', 'idle', 'curious'],
    ['happy', 'idle', 'amused'],
    ['surprised', 'idle', 'surprised'],
    ['neutral', 'thinking', 'thinking'],
    ['sad', 'idle', 'sad'],
    ['angry', 'idle', 'angry'],
    ['playful', 'idle', 'sly'],
    ['awestruck', 'idle', 'awestruck']
  ]) {
    await js(panel, `__stage.setMood('${mood}'); __stage.setActivity('${activity}'); 1`)
    await settle(panel, at(expression))
    await sleep(activity === 'thinking' ? 1800 : 300)
    await save(panel, `mood-${expression}`, rect)
  }
  panel.destroy()

  // The conversation window.
  const chat = await open('', 1180, 740)
  await js(chat, `document.querySelector('.preview-flag')?.remove(); 1`)
  await sleep(500)
  await save(chat, 'window')
  chat.destroy()

  app.quit()
})
