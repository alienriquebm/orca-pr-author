import { expect, it, vi } from 'vitest'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Run } from '../src/types'
import { readWorktree } from '../src/worktree-context'

function mockOrca(
  context: { workspaceId?: string; branch: string; displayName: string; terminals: [] } | null,
  workspaces: unknown[] = []
): OrcaWorkerApi {
  return {
    host: {
      call: vi.fn(async (method: string) => {
        if (method === 'workspace.readContext') return context
        if (method === 'workspace.list') return { workspaces, truncated: false }
        throw new Error(`Unexpected host method: ${method}`)
      })
    }
  } as unknown as OrcaWorkerApi
}

it('resolves a worktree hosted on a paired Orca environment with linked PR metadata', async () => {
  const orca = mockOrca({
    workspaceId: 'repo-1::/home/user/wt',
    branch: 'feat/test',
    displayName: 'Test PR',
    terminals: []
  })
  const run = vi.fn<Run>()
    .mockResolvedValueOnce(JSON.stringify({
      result: {
        hosts: [
          { kind: 'local', id: 'local', name: 'this machine' },
          { kind: 'environment', id: 'env-123', name: 'devsrv01' }
        ]
      }
    }))
    .mockResolvedValueOnce(JSON.stringify({
      result: {
        worktrees: [
          {
            id: 'repo-1::/home/user/wt',
            repoId: 'repo-1',
            path: '/home/user/wt',
            branch: 'refs/heads/feat/test',
            displayName: 'Test PR',
            projectId: 'github:org/repo',
            linkedWorkItem: {
              provider: 'github',
              type: 'pr',
              url: 'https://github.com/org/repo/pull/42'
            }
          }
        ]
      }
    }))

  const worktree = await readWorktree(orca, run, new AbortController().signal)
  expect(worktree).toEqual({
    id: 'repo-1::/home/user/wt',
    path: '/home/user/wt',
    branch: 'feat/test',
    hostId: 'runtime:env-123',
    linkedPrUrl: 'https://github.com/org/repo/pull/42',
    remoteUrl: 'https://github.com/org/repo.git'
  })
  expect(run).toHaveBeenCalledTimes(2)
})

it('resolves remoteUrl via orca repo list when a paired environment worktree has no projectId', async () => {
  const orca = mockOrca({
    workspaceId: 'repo-2::/home/user/main',
    branch: 'devel',
    displayName: 'devel',
    terminals: []
  })
  const run = vi.fn<Run>()
    .mockResolvedValueOnce(JSON.stringify({
      result: { hosts: [{ kind: 'environment', id: 'env-123', name: 'devsrv01' }] }
    }))
    .mockResolvedValueOnce(JSON.stringify({
      result: {
        worktrees: [
          {
            id: 'repo-2::/home/user/main',
            repoId: 'repo-2',
            path: '/home/user/main',
            branch: 'refs/heads/devel',
            displayName: 'devel'
          }
        ]
      }
    }))
    .mockResolvedValueOnce(JSON.stringify({
      result: {
        repos: [
          {
            id: 'repo-2',
            gitRemoteIdentity: {
              canonicalKey: 'github.com/org/other',
              remoteUrl: 'git@github.com:org/other.git'
            }
          }
        ]
      }
    }))

  const worktree = await readWorktree(orca, run, new AbortController().signal)
  expect(worktree).toEqual({
    id: 'repo-2::/home/user/main',
    path: '/home/user/main',
    branch: 'devel',
    hostId: 'runtime:env-123',
    remoteUrl: 'git@github.com:org/other.git'
  })
  expect(run).toHaveBeenCalledTimes(3)
})
