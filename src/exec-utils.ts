import { execFile, spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { Run } from './types'

function extendedPath(): string {
  return [
    process.env.PATH ?? '',
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(homedir(), '.local/bin'),
    join(homedir(), '.nix-profile/bin')
  ].join(delimiter)
}

export const run: Run = (file, args, options) => new Promise((resolve, reject) => {
  execFile(file, args, {
    ...options,
    env: { ...process.env, PATH: extendedPath(), GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' },
    timeout: 8000,
    maxBuffer: 10 * 1024 * 1024,
    encoding: 'utf8'
  }, (error, stdout, stderr) => {
    if (error) {
      reject(new Error(`${file}: ${stderr.trim() || error.message}`, { cause: error }))
    } else {
      resolve(stdout)
    }
  })
})

function spawnWithInput(command: string, args: string[], input: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, PATH: extendedPath() },
      stdio: ['pipe', 'ignore', 'pipe']
    })
    let stderr = ''
    let settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve()
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(new Error(`${command}: timed out`))
    }, 3000)
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', error => finish(new Error(`${command}: ${error.message}`, { cause: error })))
    child.on('close', code => {
      if (code === 0) finish()
      else finish(new Error(`${command}: ${stderr.trim() || `exited with code ${String(code)}`}`))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

export async function copyToClipboard(text: string): Promise<void> {
  if (process.platform === 'darwin') {
    await spawnWithInput('pbcopy', [], text)
    return
  }
  if (process.platform === 'win32') {
    await spawnWithInput('clip', [], text)
    return
  }
  const candidates: Array<[string, string[]]> = [
    ['wl-copy', []],
    ['xclip', ['-selection', 'clipboard']],
    ['xsel', ['--clipboard', '--input']]
  ]
  let lastError: unknown
  for (const [command, args] of candidates) {
    try {
      await spawnWithInput(command, args, text)
      return
    } catch (error) {
      lastError = error
    }
  }
  throw lastError instanceof Error ? lastError : new Error('No clipboard utility available')
}

export function shellQuotePosix(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`
}
