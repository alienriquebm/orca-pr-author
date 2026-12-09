import { expect, it } from 'vitest'
import { formatError, formatLoading, formatResult } from '../src/format'
import type { PrInfo, Worktree } from '../src/types'

const worktree: Worktree = { id: '1', path: '/repo', hostId: 'local', branch: 'feature' }
const pr: PrInfo = {
  number: 12,
  title: 'Title',
  state: 'OPEN',
  url: 'https://github.com/a/b/pull/12',
  isDraft: false,
  author: { login: 'app/renovate', name: 'Renovate' },
  additions: 10,
  deletions: 4,
  changedFiles: 2,
  labels: [],
  reviewers: [],
  checks: { passed: 0, failed: 0, pending: 0, total: 0 },
  commitCount: 1,
  commits: [],
  commentCount: 0,
  assignees: []
}

it('formats author name and branch, falling back to login when name is empty', () => {
  expect(formatResult({ kind: 'found', pr: { ...pr, isDraft: true } }, worktree)).toMatchObject({
    text: 'Renovate - feature',
    visible: true,
    tooltip: expect.stringContaining('Status: DRAFT')
  })
  expect(formatResult({ kind: 'found', pr: { ...pr, state: 'MERGED', author: { login: 'dependabot[bot]', name: '' } } }, worktree)).toMatchObject({
    text: 'dependabot[bot] - feature',
    visible: true,
    tooltip: expect.stringContaining('Status: MERGED')
  })
})

it('hides status bar when there is no author, no PR, loading, or error', () => {
  expect(formatResult({ kind: 'none' }, worktree)).toEqual({ visible: false })
  expect(formatResult({ kind: 'found', pr: { ...pr, author: { login: '', name: '' } } }, worktree)).toEqual({ visible: false })
  expect(formatError(new Error('timeout'))).toEqual({ visible: false })
  expect(formatLoading('feature')).toEqual({ visible: false })
})
