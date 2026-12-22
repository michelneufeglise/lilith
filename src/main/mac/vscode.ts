// Shows a project's changes in Visual Studio Code: the project folder (its window, if it is
// already open), with every file that git sees as changed or new open in a tab, and the file
// she just changed in front. Uses VS Code's own command-line tool, without a shell.

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** Most files opened at once, so a big change doesn't bury you in tabs. */
const MAX_FILES = 20

const CODE_CANDIDATES = [
  '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code',
  join(homedir(), 'Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'),
  '/usr/local/bin/code',
  '/opt/homebrew/bin/code'
]
const GIT_CANDIDATES = ['/usr/bin/git', '/opt/homebrew/bin/git', '/usr/local/bin/git']

const firstExisting = (paths: string[]): string | null => paths.find((p) => existsSync(p)) ?? null

export const vscodeInstalled = (): boolean => firstExisting(CODE_CANDIDATES) !== null

/** An environment without Electron's own variables, which would confuse VS Code's launcher. */
function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('ELECTRON_')) env[k] = v
  env.PATH = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', env.PATH].filter(Boolean).join(':')
  return env
}

/** Files git sees as changed, added or new in `folder` (absolute paths; deleted files left out). */
export async function changedFiles(folder: string): Promise<string[]> {
  const git = firstExisting(GIT_CANDIDATES)
  if (!git) return []
  try {
    const { stdout } = await run(git, ['-C', folder, 'status', '--porcelain=v1', '-z', '--untracked-files=all'], { timeout: 10_000, env: cleanEnv(), maxBuffer: 4 * 1024 * 1024 })
    const root = (await run(git, ['-C', folder, 'rev-parse', '--show-toplevel'], { timeout: 10_000, env: cleanEnv() })).stdout.trim()
    const entries = stdout.split('\0')
    const files: string[] = []
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]
      if (entry.length < 4) continue
      const status = entry.slice(0, 2)
      // A rename is followed by its old name, which we skip.
      if (status.includes('R') || status.includes('C')) i++
      if (status.includes('D')) continue
      files.push(resolve(root, entry.slice(3)))
    }
    return files.filter((f) => existsSync(f))
  } catch {
    return [] // not a git repository, or git unavailable
  }
}

/**
 * Opens `folder` in VS Code with its changed files, `focus` (a file she just changed) in front.
 * Returns how many files were opened.
 */
export async function showChangesInCode(folder: string, focus?: string): Promise<number> {
  const code = firstExisting(CODE_CANDIDATES)
  if (!code) throw new Error('Visual Studio Code is not installed (looked in Applications).')
  const inFolder = (f: string) => {
    const rel = relative(folder, f)
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
  }
  const focused = focus && inFolder(resolve(folder, focus)) ? resolve(folder, focus) : null
  const changed = (await changedFiles(folder)).filter((f) => f !== focused).slice(0, MAX_FILES - 1)
  // The last file given is the one VS Code shows in front.
  const files = focused ? [...changed, focused] : changed
  await run(code, [folder, ...files], { timeout: 20_000, env: cleanEnv() })
  return files.length
}
