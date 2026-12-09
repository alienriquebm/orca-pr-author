import type { OrcaWorkerApi } from 'orca/worker'
import { run as defaultRun } from './exec-utils'
import type { Run, Worktree } from './types'

interface EnvHost { id: string; name: string }

interface EnvWorktreeRow {
  id: string
  repoId?: string
  path: string
  branch?: string | null
  displayName?: string
  projectId?: string | null
  linkedWorkItem?: { provider?: string; type?: string; url?: string } | null
  linkedItems?: { provider?: string; type?: string; url?: string }[] | null
  linkedTaskSourceContext?: {
    providerIdentity?: { provider?: string; owner?: string; repo?: string } | null
  } | null
}

function stripRefsHeads(branch: string | null | undefined): string {
  return typeof branch === 'string' ? branch.replace(/^refs\/heads\//, '') : ''
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null
}

function extractLinkedPrUrl(row: EnvWorktreeRow): string | undefined {
  const candidates = [
    ...(row.linkedWorkItem ? [row.linkedWorkItem] : []),
    ...(Array.isArray(row.linkedItems) ? row.linkedItems : [])
  ]
  for (const item of candidates) {
    if (item?.provider === 'github' && item.type === 'pr' && typeof item.url === 'string' && item.url) {
      return item.url
    }
  }
  return undefined
}

function extractRemoteFromWorktree(row: EnvWorktreeRow): string | undefined {
  if (typeof row.projectId === 'string') {
    const match = /^github:([^/\s]+\/[^/\s]+)$/.exec(row.projectId.trim())
    if (match) return `https://github.com/${match[1]}.git`
  }
  const identity = row.linkedTaskSourceContext?.providerIdentity
  if (identity?.provider === 'github' && typeof identity.owner === 'string' && typeof identity.repo === 'string' &&
      identity.owner && identity.repo) {
    return `https://github.com/${identity.owner}/${identity.repo}.git`
  }
  return undefined
}

async function listEnvironments(run: Run, signal: AbortSignal): Promise<EnvHost[]> {
  const output = await run(process.env.ORCA_CLI_COMMAND || 'orca', ['host', 'list', '--json'], { signal })
  const parsed = asRecord(JSON.parse(output))
  const result = asRecord(parsed?.result)
  if (!Array.isArray(result?.hosts)) return []
  return result.hosts.flatMap((entry: unknown): EnvHost[] => {
    const host = asRecord(entry)
    if (host?.kind === 'environment' && typeof host.id === 'string' && host.id) {
      return [{ id: host.id, name: typeof host.name === 'string' ? host.name : host.id }]
    }
    return []
  })
}

async function resolveRepoRemote(run: Run, envId: string, repoId: string, signal: AbortSignal): Promise<string | undefined> {
  const output = await run(process.env.ORCA_CLI_COMMAND || 'orca', ['repo', 'list', '--environment', envId, '--json'], { signal })
  const parsed = asRecord(JSON.parse(output))
  const result = asRecord(parsed?.result)
  if (!Array.isArray(result?.repos)) return undefined
  for (const entry of result.repos) {
    const repo = asRecord(entry)
    if (repo?.id !== repoId) continue
    const identity = asRecord(repo.gitRemoteIdentity)
    if (typeof identity?.remoteUrl === 'string' && identity.remoteUrl.trim()) {
      return identity.remoteUrl.trim()
    }
    if (typeof identity?.canonicalKey === 'string' && identity.canonicalKey.trim()) {
      return `https://${identity.canonicalKey.trim()}.git`
    }
  }
  return undefined
}

async function readFromEnvironments(
  context: { workspaceId?: string; branch: string; displayName: string },
  run: Run,
  signal: AbortSignal
): Promise<{ worktree: Worktree | null; ambiguous: boolean }> {
  const envs = await listEnvironments(run, signal)
  if (!envs.length) return { worktree: null, ambiguous: false }

  const cli = process.env.ORCA_CLI_COMMAND || 'orca'
  const matches: { env: EnvHost; row: EnvWorktreeRow }[] = []

  for (const env of envs) {
    if (signal.aborted) throw new Error('Aborted')
    let output: string
    try {
      output = await run(cli, ['worktree', 'list', '--environment', env.id, '--limit', '500', '--json'], { signal })
    } catch (error) {
      if (signal.aborted) throw error
      continue
    }
    const parsed = asRecord(JSON.parse(output))
    const result = asRecord(parsed?.result)
    if (!Array.isArray(result?.worktrees)) continue
    const rows = result.worktrees.filter((item: unknown): item is EnvWorktreeRow => {
      const rec = asRecord(item)
      return !!rec && typeof rec.id === 'string' && typeof rec.path === 'string'
    })
    const exact = context.workspaceId ? rows.filter(row => row.id === context.workspaceId) : []
    const found = exact.length ? exact
      : rows.filter(row => row.displayName === context.displayName && stripRefsHeads(row.branch) === context.branch)
    for (const row of found) matches.push({ env, row })
  }

  if (matches.length !== 1) return { worktree: null, ambiguous: matches.length > 1 }
  const { env, row } = matches[0]
  const branch = stripRefsHeads(row.branch)
  if (!row.path || !branch || branch === 'HEAD') return { worktree: null, ambiguous: false }
  if (branch !== context.branch) throw new Error('La rama del workspace está cambiando')

  const linkedPrUrl = extractLinkedPrUrl(row)
  let remoteUrl = extractRemoteFromWorktree(row)
  if (!remoteUrl && row.repoId) {
    try {
      remoteUrl = await resolveRepoRemote(run, env.id, row.repoId, signal)
    } catch (error) {
      if (signal.aborted) throw error
    }
  }

  return {
    worktree: {
      id: row.id,
      path: row.path,
      branch,
      hostId: `runtime:${env.id}`,
      ...(linkedPrUrl ? { linkedPrUrl } : {}),
      ...(remoteUrl ? { remoteUrl } : {})
    },
    ambiguous: false
  }
}

export async function readWorktree(
  orca: OrcaWorkerApi,
  run: Run = defaultRun,
  signal: AbortSignal = new AbortController().signal
): Promise<Worktree | null> {
  const context = await orca.host.call('workspace.readContext')
  if (!context?.branch || context.branch === 'HEAD') return null
  const { workspaces, truncated } = await orca.host.call('workspace.list')
  const exact = context.workspaceId ? workspaces.filter(row => row.id === context.workspaceId) : []
  const matches = exact.length ? exact
    : workspaces.filter(row => row.name === context.displayName && row.branch === context.branch)
  if (matches.length === 1) {
    const row = matches[0]
    if (row.kind !== 'worktree' || !row.path || !row.branch || row.branch === 'HEAD') return null
    if (row.branch !== context.branch) throw new Error('La rama del workspace está cambiando')
    return { id: row.id, path: row.path, branch: row.branch, hostId: row.hostId ?? 'local' }
  }
  if (matches.length === 0) {
    const envMatch = await readFromEnvironments(context, run, signal)
    if (envMatch.worktree) return envMatch.worktree
    if (envMatch.ambiguous) {
      throw new Error('No se pudo identificar de forma inequívoca el workspace activo')
    }
  }
  if (truncated || matches.length > 1 || context.workspaceId) {
    throw new Error('No se pudo identificar de forma inequívoca el workspace activo')
  }
  return null
}
