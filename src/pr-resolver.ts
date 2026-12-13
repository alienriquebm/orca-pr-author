import { parseGitUrl, repoArgument } from './git-url'
import { SshResolver } from './ssh-resolver'
import type { PrChecksSummary, PrCommit, PrInfo, PrLabel, PrPerson, PrReviewer, Result, Run, Worktree } from './types'

export const prFields = [
  'number', 'title', 'state', 'url', 'author', 'isDraft',
  'additions', 'deletions', 'changedFiles', 'labels', 'baseRefName',
  'reviewDecision', 'latestReviews', 'reviewRequests',
  'mergeable', 'mergeStateStatus', 'statusCheckRollup',
  'createdAt', 'updatedAt', 'commits', 'comments', 'assignees'
].join(',')

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null
}

function parseLabels(value: unknown): PrLabel[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry: unknown): PrLabel[] => {
    const rec = asRecord(entry)
    if (!rec || typeof rec.name !== 'string' || !rec.name.trim()) return []
    const rawColor = typeof rec.color === 'string' ? rec.color.replace(/^#/, '').trim() : ''
    const color = /^[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor.toLowerCase() : ''
    const description = typeof rec.description === 'string' && rec.description.trim() ? rec.description.trim() : undefined
    return [{ name: rec.name.trim(), color, ...(description ? { description } : {}) }]
  })
}

function parsePerson(value: unknown): PrPerson | null {
  const rec = asRecord(value)
  if (!rec) return null
  const login = typeof rec.login === 'string' ? rec.login.trim() : (typeof rec.slug === 'string' ? rec.slug.trim() : '')
  const name = typeof rec.name === 'string' ? rec.name.trim() : ''
  if (!login && !name) return null
  return { login, name }
}

function parsePeople(value: unknown): PrPerson[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry: unknown): PrPerson[] => {
    const person = parsePerson(entry)
    return person ? [person] : []
  })
}

function parseReviewers(latestReviews: unknown, reviewRequests: unknown): PrReviewer[] {
  const byKey = new Map<string, PrReviewer>()
  if (Array.isArray(latestReviews)) {
    for (const entry of latestReviews) {
      const rec = asRecord(entry)
      const person = parsePerson(rec?.author)
      if (!rec || !person) continue
      const rawState = typeof rec.state === 'string' ? rec.state.toUpperCase() : ''
      if (rawState !== 'APPROVED' && rawState !== 'CHANGES_REQUESTED' && rawState !== 'COMMENTED') continue
      const key = (person.login || person.name).toLowerCase()
      byKey.set(key, { ...person, state: rawState })
    }
  }
  if (Array.isArray(reviewRequests)) {
    for (const entry of reviewRequests) {
      const person = parsePerson(entry)
      if (!person) continue
      const key = (person.login || person.name).toLowerCase()
      if (!byKey.has(key)) byKey.set(key, { ...person, state: 'PENDING' })
    }
  }
  const order: Record<PrReviewer['state'], number> = {
    CHANGES_REQUESTED: 0,
    APPROVED: 1,
    PENDING: 2,
    COMMENTED: 3
  }
  return [...byKey.values()].sort((a, b) => order[a.state] - order[b.state])
}

function parseChecks(value: unknown): PrChecksSummary {
  const summary: PrChecksSummary = { passed: 0, failed: 0, pending: 0, total: 0 }
  if (!Array.isArray(value)) return summary
  for (const entry of value) {
    const rec = asRecord(entry)
    if (!rec) continue
    const status = typeof rec.status === 'string' ? rec.status.toUpperCase() : ''
    const conclusion = typeof rec.conclusion === 'string' ? rec.conclusion.toUpperCase() : ''
    const state = typeof rec.state === 'string' ? rec.state.toUpperCase() : ''
    if (status || conclusion) {
      summary.total++
      if (status && status !== 'COMPLETED') {
        summary.pending++
      } else if (conclusion === 'SUCCESS' || conclusion === 'NEUTRAL' || conclusion === 'SKIPPED') {
        summary.passed++
      } else if (conclusion) {
        summary.failed++
      } else {
        summary.pending++
      }
    } else if (state) {
      summary.total++
      if (state === 'SUCCESS') summary.passed++
      else if (state === 'PENDING' || state === 'EXPECTED') summary.pending++
      else summary.failed++
    }
  }
  return summary
}

function parseCommits(value: unknown): PrCommit[] {
  const rec = asRecord(value)
  const rawList = Array.isArray(value)
    ? value
    : (rec && Array.isArray(rec.nodes) ? rec.nodes : [])
  const commits: PrCommit[] = []
  for (const entry of rawList) {
    const item = asRecord(entry)
    if (!item) continue
    const oid = optionalString(item.oid) ?? ''
    const rawHeadline = optionalString(item.messageHeadline)
      ?? optionalString(item.message)?.split(/\r?\n/)[0]?.trim()
      ?? ''
    const messageHeadline = rawHeadline || (oid ? oid.slice(0, 7) : '')
    if (!messageHeadline && !oid) continue
    const committedDate = optionalString(item.committedDate) ?? optionalString(item.authoredDate)
    const authors = Array.isArray(item.authors) ? parsePeople(item.authors) : []
    const author = authors[0] ?? parsePerson(item.author) ?? undefined
    commits.push({
      oid,
      messageHeadline,
      ...(committedDate ? { committedDate } : {}),
      ...(author ? { author } : {})
    })
  }
  return commits
    .map((commit, index) => ({
      commit,
      index,
      ts: commit.committedDate ? Date.parse(commit.committedDate) : Number.NaN
    }))
    .sort((a, b) => {
      const aValid = !Number.isNaN(a.ts)
      const bValid = !Number.isNaN(b.ts)
      if (aValid && bValid && a.ts !== b.ts) return b.ts - a.ts
      return b.index - a.index
    })
    .map(item => item.commit)
}

function countCollection(value: unknown): number {
  if (Array.isArray(value)) return value.length
  const rec = asRecord(value)
  if (rec && typeof rec.totalCount === 'number' && Number.isInteger(rec.totalCount) && rec.totalCount >= 0) {
    return rec.totalCount
  }
  return nonNegativeInt(value)
}

function nonNegativeInt(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function parsePr(value: unknown): PrInfo {
  const record = asRecord(value)
  if (!record) throw new Error('Respuesta de PR inválida')
  const author = asRecord(record.author)
  if (!Number.isInteger(record.number) || typeof record.title !== 'string' ||
      !['OPEN', 'CLOSED', 'MERGED'].includes(String(record.state)) || typeof record.url !== 'string' ||
      typeof record.isDraft !== 'boolean' || !author ||
      (typeof author.login !== 'string' && typeof author.name !== 'string')) {
    throw new Error('Respuesta de PR incompleta')
  }
  const baseRefName = optionalString(record.baseRefName)
  const reviewers = parseReviewers(record.latestReviews, record.reviewRequests)
  const rawDecision = optionalString(record.reviewDecision)
  const reviewDecision: PrInfo['reviewDecision'] = rawDecision === 'CHANGES_REQUESTED'
    ? 'CHANGES_REQUESTED'
    : (rawDecision !== 'APPROVED' && reviewers.some(reviewer => reviewer.state === 'CHANGES_REQUESTED'))
        ? 'CHANGES_REQUESTED'
        : rawDecision === 'APPROVED' || rawDecision === 'REVIEW_REQUIRED'
          ? rawDecision
          : reviewers.some(reviewer => reviewer.state === 'APPROVED')
            ? 'APPROVED'
            : undefined
  const rawMergeable = optionalString(record.mergeable)
  const mergeable = rawMergeable === 'MERGEABLE' || rawMergeable === 'CONFLICTING' || rawMergeable === 'UNKNOWN'
    ? rawMergeable
    : undefined
  const mergeStateStatus = optionalString(record.mergeStateStatus)
  const createdAt = optionalString(record.createdAt)
  const updatedAt = optionalString(record.updatedAt)
  return {
    number: record.number as number,
    title: record.title,
    state: record.state as PrInfo['state'],
    url: record.url,
    isDraft: record.isDraft,
    author: { login: typeof author.login === 'string' ? author.login : '', name: typeof author.name === 'string' ? author.name : '' },
    additions: nonNegativeInt(record.additions),
    deletions: nonNegativeInt(record.deletions),
    changedFiles: nonNegativeInt(record.changedFiles),
    labels: parseLabels(record.labels),
    ...(baseRefName ? { baseRefName } : {}),
    ...(reviewDecision ? { reviewDecision } : {}),
    reviewers,
    ...(mergeable ? { mergeable } : {}),
    ...(mergeStateStatus ? { mergeStateStatus } : {}),
    checks: parseChecks(record.statusCheckRollup),
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
    commitCount: countCollection(record.commits),
    commits: parseCommits(record.commits),
    commentCount: countCollection(record.comments),
    assignees: parsePeople(record.assignees)
  }
}

interface PrSummary {
  number: number
  state: PrInfo['state']
  title?: string
  headRefName?: string
}

function parsePrSummary(value: unknown): PrSummary {
  const record = asRecord(value)
  if (!record || !Number.isInteger(record.number) || !['OPEN', 'CLOSED', 'MERGED'].includes(String(record.state))) {
    throw new Error('Respuesta de lista de PR inválida')
  }
  const title = optionalString(record.title)
  const headRefName = optionalString(record.headRefName)
  return {
    number: record.number as number,
    state: record.state as PrInfo['state'],
    ...(title ? { title } : {}),
    ...(headRefName ? { headRefName } : {})
  }
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function extractTicketKeys(value: string): string[] {
  const matches = value.toLowerCase().match(/(?<![a-z0-9])[a-z]{2,10}-\d+(?![a-z0-9])/g)
  return matches ? [...new Set(matches)] : []
}

function matchOpenPrForBranch(prs: PrSummary[], branch: string): PrSummary | undefined {
  const normalizedBranch = branch.trim().toLowerCase()
  if (!normalizedBranch) return undefined

  const headMatches = prs.filter(item => item.headRefName?.toLowerCase() === normalizedBranch)
  if (headMatches.length === 1) return headMatches[0]

  const branchTail = branch.includes('/') ? branch.slice(branch.indexOf('/') + 1) : branch
  const branchSlugs = [...new Set([slugify(branchTail), slugify(branch)].filter(s => s.length >= 8 && s.includes('-')))]

  if (branchSlugs.length) {
    const exactTitleMatches = prs.filter(item => {
      if (!item.title) return false
      const titleSlug = slugify(item.title)
      return branchSlugs.includes(titleSlug)
    })
    if (exactTitleMatches.length === 1) return exactTitleMatches[0]

    const prefixTitleMatches = prs.filter(item => {
      if (!item.title) return false
      const titleSlug = slugify(item.title)
      return branchSlugs.some(slug =>
        (slug.length >= 20 && titleSlug.startsWith(slug)) ||
        (titleSlug.length >= 20 && slug.startsWith(titleSlug))
      )
    })
    if (prefixTitleMatches.length === 1) return prefixTitleMatches[0]
  }

  const branchTickets = extractTicketKeys(branch)
  if (branchTickets.length === 1) {
    const ticket = branchTickets[0]
    const ticketMatches = prs.filter(item => {
      const candidates = [
        ...(item.headRefName ? extractTicketKeys(item.headRefName) : []),
        ...(item.title ? extractTicketKeys(item.title) : [])
      ]
      return candidates.includes(ticket)
    })
    if (ticketMatches.length === 1) return ticketMatches[0]
  }

  return undefined
}

export class PrResolver {
  private readonly ssh: SshResolver
  constructor(private readonly run: Run) { this.ssh = new SshResolver(run) }

  private async viewByNumber(repo: string, number: number, signal: AbortSignal): Promise<Result> {
    const detail = await this.run('gh', ['pr', 'view', String(number), '--repo', repo, '--json', prFields], { signal })
    return { kind: 'found', pr: parsePr(JSON.parse(detail)) }
  }

  private async list(origin: string, branch: string, signal: AbortSignal): Promise<Result> {
    const repo = repoArgument(parseGitUrl(origin))
    const output = await this.run('gh', ['pr', 'list', '--repo', repo, '--head', branch, '--state', 'all', '--limit', '100', '--json', 'number,state'], { signal })
    const parsed: unknown = JSON.parse(output)
    if (!Array.isArray(parsed)) throw new Error('Respuesta de lista de PR inválida')
    const prs = parsed.map(parsePrSummary)
    const selected = prs.find(item => item.state === 'OPEN') ?? prs[0]
    if (selected) return this.viewByNumber(repo, selected.number, signal)

    const openOutput = await this.run('gh', ['pr', 'list', '--repo', repo, '--state', 'open', '--limit', '100', '--json', 'number,state,title,headRefName'], { signal })
    const openParsed: unknown = JSON.parse(openOutput)
    if (!Array.isArray(openParsed)) return { kind: 'none' }
    const openPrs = openParsed.map(parsePrSummary)
    const fallback = matchOpenPrForBranch(openPrs, branch)
    if (!fallback) return { kind: 'none' }
    return this.viewByNumber(repo, fallback.number, signal)
  }

  async resolve(worktree: Worktree, signal: AbortSignal): Promise<Result> {
    if (worktree.hostId === 'local') {
      let output: string
      try {
        output = await this.run('gh', ['pr', 'view', '--json', prFields], { cwd: worktree.path, signal })
      } catch (error) {
        if (signal.aborted) throw error
        const origin = await this.run('git', ['-C', worktree.path, 'config', '--get', 'remote.origin.url'], { signal })
        return this.list(origin, worktree.branch, signal)
      }
      return { kind: 'found', pr: parsePr(JSON.parse(output)) }
    }
    if (!worktree.hostId.startsWith('ssh:') && !worktree.hostId.startsWith('runtime:')) {
      throw new Error(`Host no compatible: ${worktree.hostId}`)
    }
    if (worktree.linkedPrUrl) {
      let output: string | undefined
      try {
        output = await this.run('gh', ['pr', 'view', worktree.linkedPrUrl, '--json', prFields], { signal })
      } catch (error) {
        if (signal.aborted) throw error
        if (!worktree.remoteUrl) throw error
      }
      if (output !== undefined) return { kind: 'found', pr: parsePr(JSON.parse(output)) }
    }
    if (worktree.remoteUrl) {
      return this.list(worktree.remoteUrl, worktree.branch, signal)
    }
    const output = await this.ssh.resolve(worktree, signal)
    if (output.startsWith('GH_JSON:')) return { kind: 'found', pr: parsePr(JSON.parse(output.slice(8))) }
    if (output.startsWith('ORIGIN_URL:')) return this.list(output.slice(11).trim(), worktree.branch, signal)
    throw new Error('Respuesta SSH inesperada')
  }
}
