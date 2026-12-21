// While you talk with Lilith, Spotify steps back: it fades down to a quarter of its volume
// while the microphone is on and while she speaks (see updateMusic in ../index.ts), then fades
// back up. Only if Spotify is already open and playing (it is never launched for this), and if
// you changed the volume yourself in the meantime, that is left alone. Uses AppleScript through
// execFile, like her Spotify tool, so it needs the same one-time "control Spotify" permission.

import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const osa = async (script: string): Promise<string> => (await run('osascript', ['-e', script], { timeout: 8_000 })).stdout.trim()

/** How far down: a quarter of the volume it was playing at. */
const DIM_TO = 0.25

let dimmed: { before: number; at: number } | null = null
let queue: Promise<void> = Promise.resolve()

/** Dim Spotify (true) or bring it back (false). Calls are handled in order. */
export function dimMusic(on: boolean): void {
  queue = queue
    .then(() => (on ? dim() : restore()))
    .catch((err: unknown) => console.error('[lilith] dimming Spotify:', err instanceof Error ? err.message : err))
}

async function dim(): Promise<void> {
  if (dimmed) return
  const out = await osa(`if application "Spotify" is running then
  tell application "Spotify"
    if player state is not playing then return "-1"
    set v to sound volume
    set t to round (v * ${DIM_TO})
    repeat with i from 1 to 8
      set sound volume to (v - (v - t) * i / 8) as integer
      delay 0.03
    end repeat
    return (v as text) & "," & ((sound volume) as text)
  end tell
end if
return "-1"`)
  const [before, at] = out.split(',').map(Number)
  if (Number.isInteger(before) && before >= 0 && Number.isInteger(at)) dimmed = { before, at }
}

/** The AppleScript that fades back up, unless the volume was changed by hand in the meantime. */
const restoreScript = ({ before, at }: { before: number; at: number }, steps: number) => `if application "Spotify" is running then
  tell application "Spotify"
    set c to sound volume
    if c > ${at + 2} or c < ${at - 2} then return "changed"
    repeat with i from 1 to ${steps}
      set sound volume to (c + (${before} - c) * i / ${steps}) as integer
      delay 0.04
    end repeat
    return "restored"
  end tell
end if
return "closed"`

async function restore(): Promise<void> {
  if (!dimmed) return
  const was = dimmed
  dimmed = null
  await osa(restoreScript(was, 12))
}

/** On quit: put the volume back straight away, without fading. */
export function restoreMusicNow(): void {
  if (!dimmed) return
  try {
    execFileSync('osascript', ['-e', restoreScript(dimmed, 1)], { timeout: 3_000 })
  } catch {
    // Spotify closed or busy: nothing to put back.
  }
  dimmed = null
}
