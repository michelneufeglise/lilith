import { app } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathIn } from './store'

/**
 * In the packaged app the SDK's native Claude binary is unpacked next to app.asar
 * (a binary inside the archive can't be started). In development the SDK finds it itself.
 */
export function claudeExecutable(): { pathToClaudeCodeExecutable?: string } {
  if (!app.isPackaged) return {}
  return { pathToClaudeCodeExecutable: join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', '@anthropic-ai', `claude-agent-sdk-darwin-${process.arch}`, 'claude') }
}

/**
 * The environment for every Claude Agent SDK process Lilith starts: only your Console
 * API key, an isolated config folder, and nothing inherited that could make it use
 * another credential or your Claude Code setup.
 */
export function isolatedEnv(apiKey: string): Record<string, string | undefined> {
  const claudeConfig = pathIn('claude')
  mkdirSync(claudeConfig, { recursive: true })
  const env: Record<string, string | undefined> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_') || k.startsWith('ANTHROPIC_') || k === 'CLAUDE_CONFIG_DIR') continue
    env[k] = v
  }
  return Object.assign(env, {
    ANTHROPIC_API_KEY: apiKey,
    CLAUDE_CONFIG_DIR: claudeConfig,
    CLAUDE_AGENT_SDK_CLIENT_APP: `lilith/${app.getVersion()}`,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1'
  })
}

export function workspaceDir(): string {
  const dir = pathIn('workspace')
  mkdirSync(dir, { recursive: true })
  return dir
}
