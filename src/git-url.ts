export interface GitRepo { host: string; owner: string; repo: string }

export function parseGitUrl(input: string): GitRepo {
  const value = input.trim()
  let host: string
  let path: string
  if (/^(https?|ssh):\/\//i.test(value)) {
    const url = new URL(value)
    host = url.hostname
    path = url.pathname.replace(/^\/+/, '')
  } else {
    const match = /^(?:[^@/:]+@)?([^/:]+):(.+)$/.exec(value)
    if (!match) throw new Error('URL de remoto Git no compatible')
    host = match[1]
    path = match[2]
  }
  const parts = path.replace(/\.git\/?$/, '').replace(/\/$/, '').split('/')
  if (parts.length !== 2 || parts.some(part => !part || part === '.' || part === '..')) {
    throw new Error('El remoto Git no identifica un repositorio owner/repo')
  }
  if (/^github\.com-.+$/i.test(host)) host = 'github.com'
  return { host, owner: parts[0], repo: parts[1] }
}

export function repoArgument(repo: GitRepo): string {
  return `${repo.host === 'github.com' ? '' : `${repo.host}/`}${repo.owner}/${repo.repo}`
}
