import type { OrcaWorkerApi } from 'orca/worker'
import { Cache, cacheKey } from './cache'
import { run } from './exec-utils'
import { formatError, formatResult, HIDDEN } from './format'
import type { Display } from './format'
import { PrResolver } from './pr-resolver'
import type { Result, Worktree } from './types'
import { readWorktree } from './worktree-context'

export class Controller {
  private readonly cache = new Cache()
  private seq = 0
  private abort?: AbortController
  private updates: Promise<void> = Promise.resolve()

  constructor(
    private readonly read: (signal: AbortSignal) => Promise<Worktree | null>,
    private readonly resolve: (worktree: Worktree, signal: AbortSignal) => Promise<Result>,
    private readonly update: (display: Display) => Promise<void>,
    private readonly log: (message: string) => void
  ) {}

  private publish(seq: number, display: Display): Promise<void> {
    this.updates = this.updates.then(async () => {
      if (seq === this.seq) await this.update(display)
    }).catch(error => this.log(`Status bar: ${String(error)}`))
    return this.updates
  }

  async refresh(force = false): Promise<void> {
    const seq = ++this.seq
    this.abort?.abort()
    this.abort = new AbortController()
    const signal = this.abort.signal
    await this.publish(seq, HIDDEN)
    try {
      const worktree = await this.read(signal)
      if (seq !== this.seq || !worktree) return
      const key = cacheKey(worktree)
      if (force) this.cache.invalidate(key)
      const cached = this.cache.get(key)
      if (cached) {
        await this.publish(seq, formatResult(cached.value, worktree))
        if (!cached.isStale || seq !== this.seq) return
      }
      const result = await this.resolve(worktree, signal)
      if (seq !== this.seq) return
      this.cache.set(key, result)
      await this.publish(seq, formatResult(result, worktree))
    } catch (error) {
      if (seq !== this.seq || signal.aborted) return
      this.log(`PR lookup: ${error instanceof Error ? error.message : String(error)}`)
      await this.publish(seq, formatError(error))
    }
  }

  dispose(): void {
    ++this.seq
    this.abort?.abort()
  }
}

let dispose: (() => void) | undefined

export default function activate(orca: OrcaWorkerApi): void {
  const resolver = new PrResolver(run)
  const controller = new Controller(
    signal => readWorktree(orca, run, signal),
    (worktree, signal) => resolver.resolve(worktree, signal),
    async display => { await orca.host.call('statusBar.update', { id: 'pr-author-status', ...display }) },
    message => orca.log(message)
  )
  const command = orca.commands.register('pr-author.refresh', () => { void controller.refresh(true) })
  const subscription = orca.events.on('workspace.changed', () => { void controller.refresh() })
  const timer = setInterval(() => { void controller.refresh() }, 120_000)
  void controller.refresh()
  dispose = () => {
    controller.dispose()
    clearInterval(timer)
    subscription.dispose()
    command.dispose()
  }
}

export function deactivate(): void {
  dispose?.()
  dispose = undefined
}
