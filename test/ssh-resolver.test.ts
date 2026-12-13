import { beforeEach, expect, it, vi } from 'vitest'
import type { Run, Worktree } from '../src/types'

vi.mock('node:fs/promises', () => ({ readFile: vi.fn() }))
import { readFile } from 'node:fs/promises'
import { PrResolver } from '../src/pr-resolver'

const read = vi.mocked(readFile)
const worktree: Worktree = { id: 'remote', path: "/home/user/repo's tree", hostId: 'ssh:target', branch: 'feature' }
const pr = {
  number: 2,
  title: 'Remote',
  state: 'OPEN' as const,
  url: 'https://github.com/a/b/pull/2',
  isDraft: false,
  author: { login: 'bob', name: 'Bob' },
  additions: 15,
  deletions: 3,
  changedFiles: 2,
  labels: [{ name: 'backend', color: '0052cc' }],
  reviewers: [],
  checks: { passed: 0, failed: 0, pending: 0, total: 0 },
  commitCount: 0,
  commits: [],
  commentCount: 0,
  assignees: []
}
const signal = new AbortController().signal

beforeEach(() => {
  read.mockReset()
  read.mockResolvedValue(JSON.stringify({ 'ssh:target': { destination: 'user@host', port: 2222 } }))
})

it('resolves a remote PR using one noninteractive SSH command with a safely quoted path', async () => {
  const run = vi.fn<Run>().mockResolvedValue(`GH_JSON:${JSON.stringify(pr)}\n`)
  expect(await new PrResolver(run).resolve(worktree, signal)).toEqual({ kind: 'found', pr })
  expect(run).toHaveBeenCalledOnce()
  const [command, args] = run.mock.calls[0]
  expect(command).toBe('ssh')
  expect(args).toContain('BatchMode=yes')
  expect(args).toContain('2222')
  expect(args.at(-1)).toContain("'\\''")
})

it('falls back to local gh after the remote reports origin', async () => {
  const run = vi.fn<Run>().mockResolvedValueOnce('ORIGIN_URL:git@github.com:a/b.git\n')
    .mockResolvedValueOnce(JSON.stringify([{ number: pr.number, state: pr.state }]))
    .mockResolvedValueOnce(JSON.stringify(pr))
  expect(await new PrResolver(run).resolve(worktree, signal)).toEqual({ kind: 'found', pr })
  expect(run.mock.calls.map(call => call[0])).toEqual(['ssh', 'gh', 'gh'])
})

it('does not guess a destination for an unmapped paired server', async () => {
  const run = vi.fn<Run>().mockResolvedValue(JSON.stringify({ result: { hosts: [] } }))
  read.mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }))
  await expect(new PrResolver(run).resolve({ ...worktree, hostId: 'runtime:other' }, signal)).rejects.toThrow('No hay destino SSH verificable')
  expect(run.mock.calls.map(call => call[0])).not.toContain('ssh')
})
