import type { OrcaWorkerApi } from 'orca/worker'
import './protocol'
import { Cache, cacheKey } from './cache'
import { copyToClipboard, run } from './exec-utils'
import { formatError, formatResult, HIDDEN } from './format'
import type { Display } from './format'
import { PrResolver } from './pr-resolver'
import type { PanelState, Result, Worktree } from './types'
import { readWorktree } from './worktree-context'

function toPanelState(result: Result, worktree: Worktree): PanelState {
  return result.kind === 'found'
    ? { status: 'found', worktree, pr: result.pr }
    : { status: 'empty', worktree }
}

export class Controller {
  private readonly cache = new Cache()
  private seq = 0
  private abort?: AbortController
  private updates: Promise<void> = Promise.resolve()
  private activeKey?: string
  private initialized = false
  private state: PanelState = { status: 'loading' }

  constructor(
    private readonly read: (signal: AbortSignal) => Promise<Worktree | null>,
    private readonly resolve: (worktree: Worktree, signal: AbortSignal) => Promise<Result>,
    private readonly update: (display: Display) => Promise<void>,
    private readonly log: (message: string) => void,
    private readonly onState?: (state: PanelState) => void
  ) {}

  getState(): PanelState {
    return this.state
  }

  private setState(state: PanelState): void {
    this.state = state
    this.onState?.(state)
  }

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
    if (!this.initialized) {
      this.initialized = true
      await this.publish(seq, HIDDEN)
    }
    let worktree: Worktree | null = null
    try {
      worktree = await this.read(signal)
      if (seq !== this.seq) return
      if (!worktree) {
        this.activeKey = undefined
        this.setState({ status: 'empty', worktree: null })
        await this.publish(seq, HIDDEN)
        return
      }
      const key = cacheKey(worktree)
      const changedWorktree = key !== this.activeKey
      if (force) this.cache.invalidate(key)
      const cached = this.cache.get(key)
      if (cached) {
        const display = formatResult(cached.value, worktree)
        this.activeKey = display.visible ? key : undefined
        this.setState(toPanelState(cached.value, worktree))
        await this.publish(seq, display)
        if (!cached.isStale || seq !== this.seq) return
      } else if (changedWorktree) {
        this.setState({ status: 'loading', worktree })
        if (this.activeKey !== undefined) {
          this.activeKey = undefined
          await this.publish(seq, HIDDEN)
        }
      }
      const result = await this.resolve(worktree, signal)
      if (seq !== this.seq) return
      this.cache.set(key, result)
      const display = formatResult(result, worktree)
      this.activeKey = display.visible ? key : undefined
      this.setState(toPanelState(result, worktree))
      await this.publish(seq, display)
    } catch (error) {
      if (seq !== this.seq || signal.aborted) return
      const message = error instanceof Error ? error.message : String(error)
      this.log(`PR lookup: ${message}`)
      this.activeKey = undefined
      this.setState({ status: 'error', worktree, message })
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
    message => orca.log(message),
    state => { orca.panels.post('pr.updated', state) }
  )
  const getHandler = orca.panels.handle('pr.get', () => controller.getState())
  const refreshHandler = orca.panels.handle('pr.refresh', async () => {
    await controller.refresh(true)
    return controller.getState()
  })
  const copyHandler = orca.panels.handle('pr.copy', async input => {
    const text = typeof input?.text === 'string' ? input.text : ''
    if (!text) return { ok: false }
    try {
      await copyToClipboard(text)
      return { ok: true }
    } catch (error) {
      orca.log(`Clipboard: ${error instanceof Error ? error.message : String(error)}`)
      return { ok: false }
    }
  })
  const command = orca.commands.register('pr-author.refresh', () => { void controller.refresh(true) })
  const subscription = orca.events.on('workspace.changed', () => { void controller.refresh() })
  const timer = setInterval(() => { void controller.refresh() }, 120_000)
  void controller.refresh()
  dispose = () => {
    controller.dispose()
    clearInterval(timer)
    subscription.dispose()
    command.dispose()
    getHandler.dispose()
    refreshHandler.dispose()
    copyHandler.dispose()
  }
}

export function deactivate(): void {
  dispose?.()
  dispose = undefined
}
