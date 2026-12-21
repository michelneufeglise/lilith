// Your own MCP tools live in ~/Library/Application Support/Lilith/mcp-servers.json.
// Edit it from the app (Settings -> Open MCP config), then press Reload.

import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import type { McpServerStatus } from '@shared/types'
import { pathIn } from './store'

interface ServerEntry {
  enabled?: boolean
  /** stdio servers */
  command?: string
  args?: string[]
  env?: Record<string, string>
  /** remote servers */
  type?: 'stdio' | 'http' | 'sse'
  url?: string
  headers?: Record<string, string>
  /** Tool names (without the mcp__server__ prefix) that run without asking you. "*" = all. */
  autoApprove?: string[]
}

interface McpFile {
  servers: Record<string, ServerEntry>
}

export const MCP_CONFIG_FILE = 'mcp-servers.json'

const RESERVED = new Set(['memory', 'graph', 'mac'])

const EXAMPLE: McpFile & { _help: string[] } = {
  _help: [
    'Add MCP servers under "servers". Set "enabled": true to turn one on, then press Reload in Lilith\'s settings.',
    'stdio server: { "command": "npx", "args": ["-y", "<package>", ...], "env": {} }',
    'remote server: { "type": "http", "url": "https://...", "headers": {} }',
    '"autoApprove" lists tool names that may run without asking you; everything else asks first. Use ["*"] only for read-only servers you trust.',
    'Only install MCP servers from sources you trust: they run on your Mac with your permissions.'
  ],
  servers: {
    filesystem: {
      enabled: false,
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-filesystem', `${homedir()}/Documents`],
      autoApprove: ['read_text_file', 'read_multiple_files', 'list_directory', 'directory_tree', 'search_files', 'get_file_info', 'list_allowed_directories']
    }
  }
}

export function ensureMcpConfig(): string {
  const file = pathIn(MCP_CONFIG_FILE)
  if (!existsSync(file)) writeFileSync(file, JSON.stringify(EXAMPLE, null, 2))
  return file
}

export interface LoadedMcp {
  servers: Record<string, McpServerConfig>
  /** Fully-qualified tool names that skip the approval prompt. */
  autoApproved: string[]
  /** Server names whose every tool is auto-approved. */
  trustedServers: string[]
  status: McpServerStatus[]
  error?: string
}

export function loadMcpConfig(): LoadedMcp {
  const result: LoadedMcp = { servers: {}, autoApproved: [], trustedServers: [], status: [] }
  let parsed: McpFile
  try {
    parsed = JSON.parse(readFileSync(ensureMcpConfig(), 'utf8')) as McpFile
  } catch (err) {
    result.error = `mcp-servers.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`
    return result
  }
  for (const [name, entry] of Object.entries(parsed.servers ?? {})) {
    const autoApprove = entry.autoApprove ?? []
    const enabled = entry.enabled !== false && !RESERVED.has(name) && /^[a-zA-Z0-9_-]+$/.test(name)
    result.status.push({ name, enabled, autoApprove })
    if (!enabled) continue
    if (entry.type === 'http' || entry.type === 'sse') {
      if (!entry.url) continue
      result.servers[name] = { type: entry.type, url: entry.url, headers: entry.headers }
    } else {
      if (!entry.command) continue
      result.servers[name] = { type: 'stdio', command: entry.command, args: entry.args ?? [], env: entry.env }
    }
    if (autoApprove.includes('*')) result.trustedServers.push(name)
    else result.autoApproved.push(...autoApprove.map((t) => `mcp__${name}__${t}`))
  }
  return result
}
