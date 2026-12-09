export interface Worktree {
  id: string
  path: string
  branch: string
  hostId: string
  linkedPrUrl?: string
  remoteUrl?: string
}

export interface PrInfo {
  number: number
  title: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  url: string
  isDraft: boolean
  author: { login: string; name: string }
}

export type Result = { kind: 'found'; pr: PrInfo } | { kind: 'none' }

export type Run = (
  file: string,
  args: string[],
  options: { cwd?: string; signal: AbortSignal }
) => Promise<string>
