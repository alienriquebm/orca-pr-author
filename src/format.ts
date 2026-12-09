import type { Result, Worktree } from './types'

export type Display = { text?: string; tooltip?: string; tone?: 'neutral' | 'warning'; visible: boolean }

export const HIDDEN: Display = { visible: false }

export function formatResult(result: Result, worktree: Worktree): Display {
  if (result.kind === 'none') return HIDDEN
  const pr = result.pr
  const login = pr.author.login.replace(/^app\//, '').trim()
  const name = pr.author.name.trim()
  const displayName = name || login
  if (!displayName) return HIDDEN
  const handle = login ? `@${login}` : ''
  const authorDetail = name && handle ? `${name} (${handle})` : (name || handle)
  return {
    text: `${displayName} - ${worktree.branch}`,
    tone: 'neutral',
    visible: true,
    tooltip: `PR #${pr.number}: ${pr.title}\nAutor: ${authorDetail}\nEstado: ${pr.isDraft ? 'DRAFT' : pr.state}\nRama: ${worktree.branch} (${worktree.hostId})\nClic para actualizar`
  }
}

export function formatError(_error: unknown): Display {
  return HIDDEN
}

export function formatLoading(_branch: string): Display {
  return HIDDEN
}
