import { afterEach, expect, it, vi } from 'vitest'
import { Cache } from '../src/cache'

afterEach(() => vi.useRealTimers())

it('keeps negative entries stale after 30 seconds and supports invalidation', () => {
  vi.useFakeTimers()
  const cache = new Cache()
  cache.set('key', { kind: 'none' })
  expect(cache.get('key')).toEqual({ value: { kind: 'none' }, isStale: false })
  vi.advanceTimersByTime(30_000)
  expect(cache.get('key')).toEqual({ value: { kind: 'none' }, isStale: true })
  cache.invalidate('key')
  expect(cache.get('key')).toBeUndefined()
})
