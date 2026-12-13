import { expect, it, vi } from 'vitest'
import { PrResolver } from '../src/pr-resolver'
import type { Run, Worktree } from '../src/types'

const worktree: Worktree = { id: '1', path: '/repo', hostId: 'local', branch: 'feature' }
const rawPr = {
  number: 1,
  title: 'Title',
  state: 'OPEN' as const,
  url: 'https://github.com/a/b/pull/1',
  isDraft: false,
  author: { login: 'alice', name: 'Alice' },
  additions: 42,
  deletions: 7,
  changedFiles: 3,
  labels: [{ name: 'bug', color: 'd73a4a', description: 'Something is broken' }],
  baseRefName: 'main',
  reviewDecision: 'APPROVED' as const,
  latestReviews: [{ author: { login: 'carol', name: 'Carol' }, state: 'APPROVED' }],
  reviewRequests: [{ login: 'dave', name: 'Dave' }],
  mergeable: 'MERGEABLE' as const,
  mergeStateStatus: 'CLEAN',
  statusCheckRollup: [
    { status: 'COMPLETED', conclusion: 'SUCCESS' },
    { status: 'COMPLETED', conclusion: 'FAILURE' },
    { status: 'IN_PROGRESS', conclusion: '' }
  ],
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-09T12:00:00Z',
  commits: [
    {
      oid: '1111111aaaa',
      messageHeadline: 'feat: initial commit',
      committedDate: '2026-12-01T10:00:00Z',
      authors: [{ login: 'alice', name: 'Alice' }]
    },
    {
      oid: '2222222bbbb',
      messageHeadline: 'fix: handle edge case',
      committedDate: '2026-12-02T15:30:00Z',
      authors: [{ login: 'alice', name: 'Alice' }]
    }
  ],
  comments: [{ id: 'c1' }],
  assignees: [{ login: 'alice', name: 'Alice' }]
}

const pr = {
  number: 1,
  title: 'Title',
  state: 'OPEN' as const,
  url: 'https://github.com/a/b/pull/1',
  isDraft: false,
  author: { login: 'alice', name: 'Alice' },
  additions: 42,
  deletions: 7,
  changedFiles: 3,
  labels: [{ name: 'bug', color: 'd73a4a', description: 'Something is broken' }],
  baseRefName: 'main',
  reviewDecision: 'APPROVED' as const,
  reviewers: [
    { login: 'carol', name: 'Carol', state: 'APPROVED' as const },
    { login: 'dave', name: 'Dave', state: 'PENDING' as const }
  ],
  mergeable: 'MERGEABLE' as const,
  mergeStateStatus: 'CLEAN',
  checks: { passed: 1, failed: 1, pending: 1, total: 3 },
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-09T12:00:00Z',
  commitCount: 2,
  commits: [
    {
      oid: '2222222bbbb',
      messageHeadline: 'fix: handle edge case',
      committedDate: '2026-12-02T15:30:00Z',
      author: { login: 'alice', name: 'Alice' }
    },
    {
      oid: '1111111aaaa',
      messageHeadline: 'feat: initial commit',
      committedDate: '2026-12-01T10:00:00Z',
      author: { login: 'alice', name: 'Alice' }
    }
  ],
  commentCount: 1,
  assignees: [{ login: 'alice', name: 'Alice' }]
}
const signal = new AbortController().signal

it('resolves a local PR directly', async () => {
  const run = vi.fn<Run>().mockResolvedValue(JSON.stringify(rawPr))
  expect(await new PrResolver(run).resolve(worktree, signal)).toEqual({ kind: 'found', pr })
  expect(run).toHaveBeenCalledOnce()
})

it('falls back to origin and prefers open PRs', async () => {
  const run = vi.fn<Run>().mockRejectedValueOnce(new Error('no upstream'))
    .mockResolvedValueOnce('git@github.com:a/b.git\n')
    .mockResolvedValueOnce(JSON.stringify([{ number: 99, state: 'CLOSED' }, { number: 1, state: 'OPEN' }]))
    .mockResolvedValueOnce(JSON.stringify(rawPr))
  expect(await new PrResolver(run).resolve(worktree, signal)).toEqual({ kind: 'found', pr })
  expect(run.mock.calls[2][1]).toContain('a/b')
  expect(run.mock.calls[2][1]).toContain('number,state')
  expect(run.mock.calls[3][1]).toEqual(expect.arrayContaining(['pr', 'view', '1', '--repo', 'a/b']))
})

it('surfaces errors rather than treating failed queries as no PR', async () => {
  const run = vi.fn<Run>().mockRejectedValueOnce(new Error('no PR'))
    .mockResolvedValueOnce('git@github.com:a/b.git')
    .mockRejectedValueOnce(new Error('not authenticated'))
  await expect(new PrResolver(run).resolve(worktree, signal)).rejects.toThrow('not authenticated')
})

it('does not silently hide invalid gh output behind a fallback', async () => {
  const run = vi.fn<Run>().mockResolvedValue('invalid json')
  await expect(new PrResolver(run).resolve(worktree, signal)).rejects.toThrow()
  expect(run).toHaveBeenCalledOnce()
})

it('resolves a paired environment PR via linkedPrUrl without SSH', async () => {
  const run = vi.fn<Run>().mockResolvedValue(JSON.stringify(rawPr))
  const remote: Worktree = {
    id: 'remote-1',
    path: '/home/user/wt',
    hostId: 'runtime:env-1',
    branch: 'feature',
    linkedPrUrl: 'https://github.com/a/b/pull/1',
    remoteUrl: 'https://github.com/a/b.git'
  }
  expect(await new PrResolver(run).resolve(remote, signal)).toEqual({ kind: 'found', pr })
  expect(run).toHaveBeenCalledOnce()
  expect(run.mock.calls[0][0]).toBe('gh')
  expect(run.mock.calls[0][1]).toContain('https://github.com/a/b/pull/1')
})

it('resolves a paired environment PR via remoteUrl and branch without SSH', async () => {
  const run = vi.fn<Run>()
    .mockResolvedValueOnce(JSON.stringify([{ number: 1, state: 'OPEN' }]))
    .mockResolvedValueOnce(JSON.stringify(rawPr))
  const remote: Worktree = {
    id: 'remote-2',
    path: '/home/user/wt',
    hostId: 'runtime:env-1',
    branch: 'feature',
    remoteUrl: 'git@github.com:a/b.git'
  }
  expect(await new PrResolver(run).resolve(remote, signal)).toEqual({ kind: 'found', pr })
  expect(run).toHaveBeenCalledTimes(2)
  expect(run.mock.calls[0][0]).toBe('gh')
  expect(run.mock.calls[0][1]).toContain('a/b')
  expect(run.mock.calls[0][1]).toContain('feature')
  expect(run.mock.calls[0][1]).toContain('number,state')
  expect(run.mock.calls[1][1]).toEqual(expect.arrayContaining(['pr', 'view', '1', '--repo', 'a/b']))
})

it('returns none when gh pr list finds no matching PRs', async () => {
  const run = vi.fn<Run>()
    .mockResolvedValueOnce(JSON.stringify([]))
    .mockResolvedValueOnce(JSON.stringify([]))
  const remote: Worktree = {
    id: 'remote-3',
    path: '/home/user/wt',
    hostId: 'runtime:env-1',
    branch: 'no-pr-branch',
    remoteUrl: 'git@github.com:a/b.git'
  }
  expect(await new PrResolver(run).resolve(remote, signal)).toEqual({ kind: 'none' })
  expect(run).toHaveBeenCalledTimes(2)
})

it('matches an Orca-renamed branch against the slugified PR title', async () => {
  const run = vi.fn<Run>()
    .mockResolvedValueOnce(JSON.stringify([]))
    .mockResolvedValueOnce(JSON.stringify([
      { number: 164, state: 'OPEN', headRefName: 'fix/surveys-add-edit', title: '[de-1420] fix(surveys): insert' },
      { number: 163, state: 'OPEN', headRefName: 'refactor/de-1566/death-drawers', title: '[DE-1566] - Refactor: Patient Details - Death Drawers' }
    ]))
    .mockResolvedValueOnce(JSON.stringify({ ...rawPr, number: 163 }))
  const remote: Worktree = {
    id: 'remote-4',
    path: '/home/user/wt',
    hostId: 'runtime:env-1',
    branch: 'alienriquebm/de-1566-refactor-patient-details-death-drawers',
    remoteUrl: 'https://github.com/digheontech/1link-ehr.git'
  }
  const result = await new PrResolver(run).resolve(remote, signal)
  expect(result.kind === 'found' && result.pr.number).toBe(163)
  expect(run.mock.calls[2][1]).toEqual(expect.arrayContaining(['pr', 'view', '163', '--repo', 'digheontech/1link-ehr']))
})

it('matches a PR case-insensitively by headRefName or uniquely by ticket key', async () => {
  const run = vi.fn<Run>()
    .mockResolvedValueOnce(JSON.stringify([]))
    .mockResolvedValueOnce(JSON.stringify([
      { number: 161, state: 'OPEN', headRefName: 'fix/DE-1365/encounter-vital-signs', title: '[DE-1365] fix: vital signs' }
    ]))
    .mockResolvedValueOnce(JSON.stringify({ ...rawPr, number: 161 }))
  const remote: Worktree = {
    id: 'remote-5',
    path: '/home/user/wt',
    hostId: 'runtime:env-1',
    branch: 'alienriquebm/de-1365-vital-signs',
    remoteUrl: 'https://github.com/digheontech/1link-ehr.git'
  }
  const result = await new PrResolver(run).resolve(remote, signal)
  expect(result.kind === 'found' && result.pr.number).toBe(161)
})

it('does not guess when multiple open PRs share the same ticket key', async () => {
  const run = vi.fn<Run>()
    .mockResolvedValueOnce(JSON.stringify([]))
    .mockResolvedValueOnce(JSON.stringify([
      { number: 159, state: 'OPEN', headRefName: 'feat/de-1476/monthly-report', title: 'feat: DE-1476 monthly report' },
      { number: 154, state: 'OPEN', headRefName: 'feat/de-1476/deadlines', title: '[DE-1476] deadlines' }
    ]))
  const remote: Worktree = {
    id: 'remote-6',
    path: '/home/user/wt',
    hostId: 'runtime:env-1',
    branch: 'alienriquebm/de-1476-work',
    remoteUrl: 'https://github.com/digheontech/1link-ehr.git'
  }
  expect(await new PrResolver(run).resolve(remote, signal)).toEqual({ kind: 'none' })
})

it('infers CHANGES_REQUESTED from latestReviews when reviewDecision is empty or REVIEW_REQUIRED', async () => {
  const withoutDecision = {
    ...rawPr,
    reviewDecision: '',
    latestReviews: [{ author: { login: 'bob', name: 'Bob' }, state: 'CHANGES_REQUESTED' }]
  }
  const runEmpty = vi.fn<Run>().mockResolvedValue(JSON.stringify(withoutDecision))
  const resEmpty = await new PrResolver(runEmpty).resolve(worktree, signal)
  expect(resEmpty.kind === 'found' && resEmpty.pr.reviewDecision).toBe('CHANGES_REQUESTED')

  const withReviewRequired = {
    ...withoutDecision,
    reviewDecision: 'REVIEW_REQUIRED'
  }
  const runRequired = vi.fn<Run>().mockResolvedValue(JSON.stringify(withReviewRequired))
  const resRequired = await new PrResolver(runRequired).resolve(worktree, signal)
  expect(resRequired.kind === 'found' && resRequired.pr.reviewDecision).toBe('CHANGES_REQUESTED')
})
