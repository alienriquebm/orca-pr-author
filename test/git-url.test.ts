import { describe, expect, it } from 'vitest'
import { parseGitUrl, repoArgument } from '../src/git-url'

describe('parseGitUrl', () => {
  it.each([
    ['git@github.com:owner/repo.git', 'github.com', 'owner/repo'],
    ['ssh://git@github.com:22/owner/repo.git', 'github.com', 'owner/repo'],
    ['https://github.com/owner/repo', 'github.com', 'owner/repo'],
    ['git@github.com-work:owner/repo.git', 'github.com', 'owner/repo'],
    ['https://git.example.com/owner/repo.git', 'git.example.com', 'git.example.com/owner/repo']
  ])('parses %s', (url, host, argument) => {
    const repo = parseGitUrl(url)
    expect(repo.host).toBe(host)
    expect(repoArgument(repo)).toBe(argument)
  })
  it('rejects malformed or local paths', () => {
    expect(() => parseGitUrl('/tmp/repo')).toThrow()
    expect(() => parseGitUrl('https://github.com/owner')).toThrow()
  })
})
