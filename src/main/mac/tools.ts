// Lilith's hands on the Mac ("mac" MCP server): open apps and links, and control Spotify.
// No shell is involved: commands run through execFile with checked arguments.

import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { shell } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { z } from 'zod'
import { existsSync, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { activeProject, loadProjects } from '../store'
import { commandFolder, shortPath, terminal } from '../terminal'
import { showChangesInCode } from './vscode'

const run = promisify(execFile)
const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }] })
const fail = (err: unknown) => ({ ...text(err instanceof Error ? err.message : String(err)), isError: true })

/** These run without asking. run_command is left out on purpose: every command needs your OK. */
export const MAC_TOOL_NAMES = ['open_app', 'open_link', 'spotify', 'show_changes', 'read_terminal'].map((n) => `mcp__mac__${n}`)
export const RUN_COMMAND = 'mcp__mac__run_command'

/** The folder a command will run in: the one asked for, or the project, or home. */
export function commandCwd(folder?: unknown): string {
  return typeof folder === 'string' && folder.trim() ? folder.trim() : commandFolder(activeProject()?.path)
}

export const describeCwd = (folder?: unknown): string => shortPath(commandCwd(folder))

const osa = async (script: string): Promise<string> => (await run('osascript', ['-e', script], { timeout: 10_000 })).stdout.trim()

/** spotify:track:…, open.spotify.com/track/… → spotify:track:… */
export function spotifyUri(input: string): string | null {
  const s = input.trim()
  const uri = /^spotify:(track|album|playlist|artist|episode|show):[A-Za-z0-9]{10,40}$/.exec(s)
  if (uri) return s
  const url = /^https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist|artist|episode|show)\/([A-Za-z0-9]{10,40})/.exec(s)
  return url ? `spotify:${url[1]}:${url[2]}` : null
}

async function spotify(action: string, uri?: string, volume?: number, query?: string): Promise<string> {
  const tell = (cmd: string) => osa(`tell application "Spotify" to ${cmd}`)
  switch (action) {
    case 'play':
      if (uri) {
        const u = spotifyUri(uri)
        if (!u) throw new Error('That is not a Spotify link or URI. Find the open.spotify.com link with a web search first.')
        await run('open', ['-g', '-a', 'Spotify'])
        await tell(`play track "${u}"`)
        return `Playing ${u}.`
      }
      await tell('play')
      return 'Playing.'
    case 'pause':
      await tell('pause')
      return 'Paused.'
    case 'next':
      await tell('next track')
      return 'Skipped to the next track.'
    case 'previous':
      await tell('previous track')
      return 'Back to the previous track.'
    case 'volume': {
      const v = Math.round(Math.min(100, Math.max(0, volume ?? 50)))
      await tell(`set sound volume to ${v}`)
      return `Volume ${v}.`
    }
    case 'now_playing': {
      const out = await osa(
        'tell application "Spotify" to if player state is playing then return (name of current track) & " by " & (artist of current track) & " (" & (album of current track) & ")" else return "nothing playing"'
      )
      return out
    }
    case 'search': {
      if (!query?.trim()) throw new Error('Give something to search for.')
      await shell.openExternal(`spotify:search:${encodeURIComponent(query.trim())}`)
      return 'Opened the search in Spotify. Your person can pick a result there.'
    }
    default:
      throw new Error(`Unknown Spotify action ${action}`)
  }
}

export function createMacServer() {
  return createSdkMcpServer({
    name: 'mac',
    version: '1.0.0',
    tools: [
      tool(
        'open_app',
        'Open (or bring to the front) an app on this Mac by name, e.g. "Spotify", "Calendar", "Safari", "Notes".',
        { name: z.string().min(1).max(60).regex(/^[\p{L}\p{N} .&'()+-]+$/u, 'Plain app name only') },
        async ({ name }) => {
          try {
            await run('open', ['-a', name], { timeout: 10_000 })
            return text(`Opened ${name}.`)
          } catch {
            return fail(`Couldn't find an app called ${name} on this Mac.`)
          }
        },
        { annotations: { title: 'Open an app', readOnlyHint: false, destructiveHint: false } }
      ),
      tool(
        'open_link',
        'Open a web page (https) in the default browser, or a Spotify link in Spotify.',
        { url: z.string().url() },
        async ({ url }) => {
          try {
            if (!/^https:\/\//.test(url) && !/^spotify:/.test(url)) throw new Error('Only https and Spotify links can be opened.')
            await shell.openExternal(url)
            return text(`Opened ${url}.`)
          } catch (err) {
            return fail(err)
          }
        },
        { annotations: { title: 'Open a link', readOnlyHint: false, destructiveHint: false } }
      ),
      tool(
        'spotify',
        'Control the Spotify app. To play a specific song, album, artist or playlist: find its open.spotify.com link with a web search, then call play with that link as uri. Without uri, play resumes.',
        {
          action: z.enum(['play', 'pause', 'next', 'previous', 'volume', 'now_playing', 'search']),
          uri: z.string().optional().describe('open.spotify.com link or spotify: URI, for play'),
          volume: z.number().min(0).max(100).optional(),
          query: z.string().optional().describe('for search: opens Spotify search for this')
        },
        async ({ action, uri, volume, query }) => {
          try {
            return text(await spotify(action, uri, volume, query))
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err)
            if (/-1743|not allowed|not authori[sz]ed/i.test(msg)) return fail('macOS blocked control of Spotify. Allow Lilith under System Settings › Privacy & Security › Automation.')
            if (/-600|isn.t running|Application can.t be found/i.test(msg)) return fail('Spotify is not installed or did not start.')
            return fail(msg)
          }
        },
        { annotations: { title: 'Control Spotify', readOnlyHint: false, destructiveHint: false } }
      ),
      tool(
        'show_changes',
        "Open a project in Visual Studio Code with every file git sees as changed or new open in a tab. Without project, the project you're working on now. Use it when your person wants to see or review changes.",
        { project: z.string().max(120).optional().describe('Name of one of your projects; leave out for the current one') },
        async ({ project }) => {
          const { projects } = loadProjects()
          const wanted = project?.trim().toLowerCase()
          const target = wanted ? projects.find((p) => p.name.toLowerCase() === wanted) ?? projects.find((p) => p.name.toLowerCase().includes(wanted)) : activeProject()
          if (!target) {
            return fail(
              wanted
                ? `There is no project called ${project}. Your projects: ${projects.map((p) => p.name).join(', ') || 'none yet'}.`
                : 'You are not working on a project right now. Your person can pick one from the folder button at the top.'
            )
          }
          try {
            const opened = await showChangesInCode(target.path)
            return text(opened ? `Opened ${target.name} in VS Code with ${opened} changed file${opened === 1 ? '' : 's'}.` : `Opened ${target.name} in VS Code. Git shows no changes there.`)
          } catch (err) {
            return fail(err)
          }
        },
        { annotations: { title: 'Show changes in VS Code', readOnlyHint: true, destructiveHint: false } }
      ),
      tool(
        'run_command',
        'Run a shell command (zsh, your person\'s login shell) on this Mac and get its output and exit code. Your person sees it live on the terminal screen and approves every command first. It runs in the project folder you are working on, or their home folder; set folder to run it elsewhere. Commands get no input, so never run anything interactive (editors, pagers, prompts, sudo); add flags like --yes or --no-pager instead. Prefer one clear command over chains of many.',
        {
          command: z.string().min(1).max(4000),
          folder: z.string().max(1000).optional().describe('Absolute path of the folder to run it in; leave out for the project (or home) folder'),
          timeout_seconds: z.number().int().min(1).max(600).optional().describe('Stop it after this long (default 120, at most 600)')
        },
        async ({ command, folder, timeout_seconds }) => {
          const cwd = commandCwd(folder)
          if (!isAbsolute(cwd) || !existsSync(cwd) || !statSync(cwd).isDirectory()) return fail(`There is no folder ${cwd}.`)
          const result = await terminal.run(command, cwd, 'lilith', (timeout_seconds ?? 120) * 1000)
          const head = result.note ? `${result.note} ` : ''
          const code = result.exitCode === null ? 'no exit code' : `exit code ${result.exitCode}`
          const body = `${head}(${code}, in ${shortPath(cwd)})\n${result.output.trimEnd() || '(no output)'}`
          return result.exitCode === 0 ? text(body) : { ...text(body), isError: true }
        },
        { annotations: { title: 'Run a command', readOnlyHint: false, destructiveHint: true, openWorldHint: true } }
      ),
      tool(
        'read_terminal',
        'Read the terminal screen: the last few commands (yours and the ones your person typed there themselves) with their output.',
        { count: z.number().int().min(1).max(10).optional().describe('How many recent commands, default 3') },
        async ({ count }) => text(terminal.recent(count ?? 3)),
        { annotations: { title: 'Read the terminal', readOnlyHint: true, destructiveHint: false } }
      )
    ]
  })
}
