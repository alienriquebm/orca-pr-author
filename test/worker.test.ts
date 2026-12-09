import { expect, it, vi } from 'vitest'
import type { Display } from '../src/format'
import { Controller } from '../src/worker'
import type { Result, Worktree } from '../src/types'

const samplePr = (overrides: Partial<Extract<Result, { kind: 'found' }>['pr']> = {}) => ({
  number: 1,
  title: 'PR',
  state: 'OPEN' as const,
  url: 'https://github.com/a/b/pull/1',
  isDraft: false,
  author: { login: 'alice', name: 'Alice' },
  additions: 12,
  deletions: 3,
  changedFiles: 2,
  labels: [{ name: 'enhancement', color: 'a2eeef' }],
  baseRefName: 'main',
  reviewers: [],
  checks: { passed: 0, failed: 0, pending: 0, total: 0 },
  commitCount: 1,
  commits: [],
  commentCount: 0,
  assignees: [],
  ...overrides
})

it('cancels the old lookup and never publishes its late result', async () => {
  const a: Worktree = { id: 'a', path: '/a', hostId: 'local', branch: 'a' }
  const b: Worktree = { ...a, id: 'b', path: '/b', branch: 'b' }
  let selected = a
  let finishA: (result: Result) => void = () => {}
  let oldSignal: AbortSignal | undefined
  const lookup = vi.fn((worktree: Worktree, signal: AbortSignal): Promise<Result> => {
    if (worktree.id === 'a') {
      oldSignal = signal
      return new Promise(resolve => { finishA = resolve })
    }
    return Promise.resolve({ kind: 'none' })
  })
  const update = vi.fn(async () => {})
  const controller = new Controller(async () => selected, lookup, update, () => {})
  const first = controller.refresh()
  await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(1))
  selected = b
  await controller.refresh()
  expect(oldSignal?.aborted).toBe(true)
  finishA({ kind: 'found', pr: samplePr({ title: 'Old', author: { login: 'old', name: '' } }) })
  await first
  expect(update.mock.calls.flat().some(value => JSON.stringify(value).includes('old'))).toBe(false)
  expect(update).toHaveBeenLastCalledWith({ visible: false })
  expect(controller.getState()).toEqual({ status: 'empty', worktree: b })
  controller.dispose()
})

it('hides status bar when lookup fails', async () => {
  const worktree: Worktree = { id: 'a', path: '/a', hostId: 'local', branch: 'feature' }
  const update = vi.fn(async () => {})
  const log = vi.fn()
  const controller = new Controller(
    async () => worktree,
    async () => { throw new Error('gh failed') },
    update,
    log
  )
  await controller.refresh()
  expect(update).toHaveBeenLastCalledWith({ visible: false })
  expect(log).toHaveBeenCalledWith('PR lookup: gh failed')
  expect(controller.getState()).toEqual({ status: 'error', worktree, message: 'gh failed' })
  controller.dispose()
})

it('does not flicker hidden when refreshing the same worktree', async () => {
  const worktree: Worktree = { id: 'a', path: '/a', hostId: 'local', branch: 'feature' }
  const found: Result = { kind: 'found', pr: samplePr({ number: 7 }) }
  const update = vi.fn(async (_display: Display) => {})
  const states: unknown[] = []
  const controller = new Controller(async () => worktree, async () => found, update, () => {}, state => states.push(state))
  await controller.refresh()
  update.mockClear()

  await controller.refresh()
  await controller.refresh(true)

  expect(update.mock.calls.some(([display]) => display.visible === false)).toBe(false)
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'Alice - feature', visible: true }))
  expect(controller.getState()).toEqual({ status: 'found', worktree, pr: found.pr })
  expect(states.length).toBeGreaterThan(0)
  controller.dispose()
})

it('hides previous author immediately when switching to an uncached worktree', async () => {
  const a: Worktree = { id: 'a', path: '/a', hostId: 'local', branch: 'a' }
  const b: Worktree = { id: 'b', path: '/b', hostId: 'local', branch: 'b' }
  let selected = a
  let finishB: (result: Result) => void = () => {}
  const update = vi.fn(async () => {})
  const controller = new Controller(
    async () => selected,
    worktree => {
      if (worktree.id === 'a') {
        return Promise.resolve({ kind: 'found', pr: samplePr({ title: 'A' }) })
      }
      return new Promise(resolve => { finishB = resolve })
    },
    update,
    () => {}
  )
  await controller.refresh()
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'Alice - a', visible: true }))

  selected = b
  const pending = controller.refresh()
  await vi.waitFor(() => expect(update).toHaveBeenLastCalledWith({ visible: false }))
  finishB({ kind: 'found', pr: samplePr({ number: 2, title: 'B', author: { login: 'bob', name: 'Bob' } }) })
  await pending
  expect(update).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'Bob - b', visible: true }))
  controller.dispose()
})
