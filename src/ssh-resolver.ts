import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { shellQuotePosix } from './exec-utils'
import type { Run, Worktree } from './types'

interface HostRow { id: string; kind: string; name: string }
interface HostConfig { destination: string; port?: number; identityFile?: string }
const configPath = join(homedir(), '.config', 'orca-pr-author', 'hosts.json')

async function optionalFile(path: string): Promise<string | undefined> {
  try { return await readFile(path, 'utf8') } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  }
}

function parseConfig(text: string, id: string): HostConfig | undefined {
  const data: unknown = JSON.parse(text)
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('El mapa de hosts debe ser un objeto JSON')
  const entry: unknown = Object.entries(data).find(([key]) => key === id)?.[1]
  if (entry === undefined) return undefined
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Configuración SSH inválida para ${id}`)
  const record = Object.fromEntries(Object.entries(entry))
  const { destination, port, identityFile } = record
  if (typeof destination !== 'string' || !destination || destination.startsWith('-') || /[\s\0]/.test(destination) ||
      (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) ||
      (identityFile !== undefined && (typeof identityFile !== 'string' || !identityFile))) {
    throw new Error(`Configuración SSH inválida para ${id}`)
  }
  return { destination, port, identityFile }
}

export class SshResolver {
  private hosts: HostRow[] = []
  constructor(private readonly run: Run) {}

  private async target(id: string, signal: AbortSignal): Promise<HostConfig> {
    const config = await optionalFile(configPath)
    const explicit = config && parseConfig(config, id)
    if (explicit) return explicit
    if (id.startsWith('runtime:')) {
      throw new Error(`No hay destino SSH verificable para ${id}; configura ${configPath}`)
    }
    if (!this.hosts.some(host => `ssh:${host.id}` === id)) {
      const output = await this.run(process.env.ORCA_CLI_COMMAND || 'orca', ['host', 'list', '--json'], { signal })
      const result: unknown = JSON.parse(output)
      if (!result || typeof result !== 'object' || !('result' in result) ||
          !result.result || typeof result.result !== 'object' || !('hosts' in result.result) ||
          !Array.isArray(result.result.hosts)) throw new Error('Respuesta inválida de orca host list')
      this.hosts = result.result.hosts.filter((host: unknown): host is HostRow =>
        !!host && typeof host === 'object' && 'id' in host && typeof host.id === 'string' &&
        'name' in host && typeof host.name === 'string' && 'kind' in host && typeof host.kind === 'string')
    }
    const host = this.hosts.find(row => row.kind === 'ssh' && `ssh:${row.id}` === id)
    const sshConfig = await optionalFile(join(homedir(), '.ssh', 'config'))
    const aliases = sshConfig?.split(/\r?\n/).flatMap(line => {
      const match = /^\s*Host\s+([^#]+?)(?:\s*#.*)?$/i.exec(line)
      return match ? match[1].trim().split(/\s+/) : []
    }) ?? []
    if (host && aliases.includes(host.name) && !/[*?!]/.test(host.name) && !host.name.startsWith('-')) {
      return { destination: host.name }
    }
    throw new Error(`No hay destino SSH verificable para ${id}; configura ${configPath}`)
  }

  async resolve(worktree: Worktree, signal: AbortSignal): Promise<string> {
    const target = await this.target(worktree.hostId, signal)
    const args = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5']
    if (target.port) args.push('-p', String(target.port))
    if (target.identityFile) args.push('-i', target.identityFile)
    const script = `export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:$HOME/.local/bin:$HOME/bin"; cd -- ${shellQuotePosix(worktree.path)} || exit 1; if command -v gh >/dev/null 2>&1 && result=$(GH_PROMPT_DISABLED=1 gh pr view --json number,title,state,url,author,isDraft,additions,deletions,changedFiles,labels,baseRefName 2>/dev/null); then printf 'GH_JSON:%s\\n' "$result"; else printf 'ORIGIN_URL:'; git config --get remote.origin.url; fi`
    args.push(target.destination, 'sh', '-c', shellQuotePosix(script))
    return this.run('ssh', args, { signal })
  }
}
