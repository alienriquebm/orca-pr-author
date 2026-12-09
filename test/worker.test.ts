import { expect, it, vi } from 'vitest'
import { Controller } from '../src/worker'
import type { Result, Worktree } from '../src/types'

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
  finishA({ kind: 'found', pr: { number: 1, title: 'Old', state: 'OPEN', url: 'url', isDraft: false, author: { login: 'old', name: '' } } })
  await first
  expect(update.mock.calls.flat().some(value => JSON.stringify(value).includes('old'))).toBe(false)
  expect(update).toHaveBeenLastCalledWith({ visible: false })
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
  controller.dispose()
})
