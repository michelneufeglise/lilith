// Shows a project's changes in Visual Studio Code: the project folder (its window, if it is
// already open), with every file that git sees as changed or new open in a tab, and the file
// she just changed in front, side by side with its last committed version so you see exactly
// what she changed. Uses VS Code's own command-line tool, without a shell.

import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** Most files opened at once, so a big change doesn't bury you in tabs. */
const MAX_FILES = 20

const CODE_CANDIDATES = [
  ...(process.env.LILITH_VSCODE ? [process.env.LILITH_VSCODE] : []),
  '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code',
  join(homedir(), 'Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'),
  '/usr/local/bin/code',
  '/opt/homebrew/bin/code'
]
const GIT_CANDIDATES = ['/usr/bin/git', '/opt/homebrew/bin/git', '/usr/local/bin/git']

const firstExisting = (paths: string[]): string | null => paths.find((p) => existsSync(p)) ?? null

export const vscodeInstalled = (): boolean => firstExisting(CODE_CANDIDATES) !== null

/** An environment without Electron's own variables, which would confuse VS Code's launcher. */
export function cleanEnv(): NodeJS.ProcessEnv {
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
  const before = focused ? await lastCommitted(focused) : null
  // The last file given is the one VS Code shows in front. A file git knows goes in front as a
  // diff instead (below); a new one is simply opened last.
  const files = focused && !before ? [...changed, focused] : changed
  await run(code, [folder, ...files], { timeout: 20_000, env: cleanEnv() })
  if (focused && before) await run(code, ['--reuse-window', '--diff', before, focused], { timeout: 20_000, env: cleanEnv() })
  return files.length + (before ? 1 : 0)
}

/** Copies of files as they were at the last commit, for the left side of a diff. */
const BEFORE_DIR = join(tmpdir(), 'lilith-before')

/**
 * Writes `file` as it was at the last commit to a read-only copy named "Name (last commit).ext"
 * (so the diff's title says which side is which) and returns its path, or null when git doesn't
 * have it (a new file, or not a git project).
 */
export async function lastCommitted(file: string): Promise<string | null> {
  const git = firstExisting(GIT_CANDIDATES)
  if (!git) return null
  let content: Buffer
  try {
    // HEAD:./name is resolved from the file's own folder, wherever the repository's root is.
    const out = await run(git, ['-C', dirname(file), 'show', `HEAD:./${basename(file)}`], { timeout: 10_000, env: cleanEnv(), maxBuffer: 32 * 1024 * 1024, encoding: 'buffer' })
    content = out.stdout
  } catch {
    return null
  }
  pruneBefore()
  const dir = join(BEFORE_DIR, randomUUID().slice(0, 8))
  mkdirSync(dir, { recursive: true })
  const ext = extname(file)
  const copy = join(dir, `${basename(file, ext)} (last commit)${ext}`)
  writeFileSync(copy, content)
  chmodSync(copy, 0o444)
  return copy
}

/** Drops copies older than a day. */
function pruneBefore(): void {
  try {
    const dayAgo = Date.now() - 86_400_000
    for (const name of readdirSync(BEFORE_DIR)) {
      const dir = join(BEFORE_DIR, name)
      if (statSync(dir).mtimeMs < dayAgo) rmSync(dir, { recursive: true, force: true })
    }
  } catch {
    // Nothing there yet.
  }
}
