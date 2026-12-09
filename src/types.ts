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

export type PrPerson = {
  login: string
  name: string
}

export type PrReviewer = {
  login: string
  name: string
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'PENDING'
}

export type PrChecksSummary = {
  passed: number
  failed: number
  pending: number
  total: number
}

export type PrCommit = {
  oid: string
  messageHeadline: string
  committedDate?: string
  author?: PrPerson
}

export type PrInfo = {
  number: number
  title: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  url: string
  isDraft: boolean
  author: PrPerson
  additions: number
  deletions: number
  changedFiles: number
  labels: PrLabel[]
  baseRefName?: string
  reviewDecision?: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED'
  reviewers: PrReviewer[]
  mergeable?: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN'
  mergeStateStatus?: string
  checks: PrChecksSummary
  createdAt?: string
  updatedAt?: string
  commitCount: number
  commits: PrCommit[]
  commentCount: number
  assignees: PrPerson[]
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
