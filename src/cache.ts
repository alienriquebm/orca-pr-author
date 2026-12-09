import type { Result, Worktree } from './types'

export const cacheKey = (worktree: Worktree): string =>
  JSON.stringify([worktree.hostId, worktree.path, worktree.branch])

export class Cache {
  private readonly entries = new Map<string, { value: Result; expires: number }>()

  get(key: string): { value: Result; isStale: boolean } | undefined {
    const entry = this.entries.get(key)
    return entry && { value: entry.value, isStale: Date.now() >= entry.expires }
  }

  set(key: string, value: Result): void {
    this.entries.set(key, { value, expires: Date.now() + (value.kind === 'found' ? 60_000 : 30_000) })
  }

  invalidate(key: string): void { this.entries.delete(key) }
}
