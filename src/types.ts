export type Worktree = {
  id: string
  path: string
  branch: string
  hostId: string
  linkedPrUrl?: string
  remoteUrl?: string
}

export type PrLabel = {
  name: string
  color: string
  description?: string
}

export type PrInfo = {
  number: number
  title: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  url: string
  isDraft: boolean
  author: { login: string; name: string }
  additions: number
  deletions: number
  changedFiles: number
  labels: PrLabel[]
  baseRefName?: string
}

export type Result = { kind: 'found'; pr: PrInfo } | { kind: 'none' }

export type PanelState =
  | { status: 'loading'; worktree?: Worktree | null }
  | { status: 'empty'; worktree: Worktree | null }
  | { status: 'error'; worktree: Worktree | null; message: string }
  | { status: 'found'; worktree: Worktree; pr: PrInfo }

export type Run = (
  file: string,
  args: string[],
  options: { cwd?: string; signal: AbortSignal }
) => Promise<string>
