import { parseGitUrl, repoArgument } from './git-url'
import { SshResolver } from './ssh-resolver'
import type { PrInfo, PrLabel, Result, Run, Worktree } from './types'

export const prFields = 'number,title,state,url,author,isDraft,additions,deletions,changedFiles,labels,baseRefName'

function parseLabels(value: unknown): PrLabel[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry: unknown): PrLabel[] => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return []
    const rec = Object.fromEntries(Object.entries(entry))
    if (typeof rec.name !== 'string' || !rec.name.trim()) return []
    const rawColor = typeof rec.color === 'string' ? rec.color.replace(/^#/, '').trim() : ''
    const color = /^[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor.toLowerCase() : ''
    const description = typeof rec.description === 'string' && rec.description.trim() ? rec.description.trim() : undefined
    return [{ name: rec.name.trim(), color, ...(description ? { description } : {}) }]
  })
}

function nonNegativeInt(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0
}

function parsePr(value: unknown): PrInfo {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Respuesta de PR inválida')
  const record = Object.fromEntries(Object.entries(value))
  const author = record.author
  if (!Number.isInteger(record.number) || typeof record.title !== 'string' ||
      !['OPEN', 'CLOSED', 'MERGED'].includes(record.state) || typeof record.url !== 'string' ||
      typeof record.isDraft !== 'boolean' || !author || typeof author !== 'object' ||
      (typeof author.login !== 'string' && typeof author.name !== 'string')) {
    throw new Error('Respuesta de PR incompleta')
  }
  const baseRefName = typeof record.baseRefName === 'string' && record.baseRefName.trim()
    ? record.baseRefName.trim()
    : undefined
  return {
    number: record.number,
    title: record.title,
    state: record.state,
    url: record.url,
    isDraft: record.isDraft,
    author: { login: typeof author.login === 'string' ? author.login : '', name: typeof author.name === 'string' ? author.name : '' },
    additions: nonNegativeInt(record.additions),
    deletions: nonNegativeInt(record.deletions),
    changedFiles: nonNegativeInt(record.changedFiles),
    labels: parseLabels(record.labels),
    ...(baseRefName ? { baseRefName } : {})
  }
}

export class PrResolver {
  private readonly ssh: SshResolver
  constructor(private readonly run: Run) { this.ssh = new SshResolver(run) }

  private async list(origin: string, branch: string, signal: AbortSignal): Promise<Result> {
    const repo = repoArgument(parseGitUrl(origin))
    const output = await this.run('gh', ['pr', 'list', '--repo', repo, '--head', branch, '--state', 'all', '--limit', '100', '--json', prFields], { signal })
    const parsed: unknown = JSON.parse(output)
    if (!Array.isArray(parsed)) throw new Error('Respuesta de lista de PR inválida')
    const prs = parsed.map(parsePr)
    const pr = prs.find(item => item.state === 'OPEN') ?? prs[0]
    return pr ? { kind: 'found', pr } : { kind: 'none' }
  }

  async resolve(worktree: Worktree, signal: AbortSignal): Promise<Result> {
    if (worktree.hostId === 'local') {
      let output: string
      try {
        output = await this.run('gh', ['pr', 'view', '--json', prFields], { cwd: worktree.path, signal })
      } catch (error) {
        if (signal.aborted) throw error
        const origin = await this.run('git', ['-C', worktree.path, 'config', '--get', 'remote.origin.url'], { signal })
        return this.list(origin, worktree.branch, signal)
      }
      return { kind: 'found', pr: parsePr(JSON.parse(output)) }
    }
    if (!worktree.hostId.startsWith('ssh:') && !worktree.hostId.startsWith('runtime:')) {
      throw new Error(`Host no compatible: ${worktree.hostId}`)
    }
    if (worktree.linkedPrUrl) {
      let output: string | undefined
      try {
        output = await this.run('gh', ['pr', 'view', worktree.linkedPrUrl, '--json', prFields], { signal })
      } catch (error) {
        if (signal.aborted) throw error
        if (!worktree.remoteUrl) throw error
      }
      if (output !== undefined) return { kind: 'found', pr: parsePr(JSON.parse(output)) }
    }
    if (worktree.remoteUrl) {
      return this.list(worktree.remoteUrl, worktree.branch, signal)
    }
    const output = await this.ssh.resolve(worktree, signal)
    if (output.startsWith('GH_JSON:')) return { kind: 'found', pr: parsePr(JSON.parse(output.slice(8))) }
    if (output.startsWith('ORIGIN_URL:')) return this.list(output.slice(11).trim(), worktree.branch, signal)
    throw new Error('Respuesta SSH inesperada')
  }
}
