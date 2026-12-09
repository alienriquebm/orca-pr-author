import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { Run } from './types'

export const run: Run = (file, args, options) => new Promise((resolve, reject) => {
  const path = [
    process.env.PATH ?? '',
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(homedir(), '.local/bin'),
    join(homedir(), '.nix-profile/bin')
  ].join(delimiter)
  execFile(file, args, {
    ...options,
    env: { ...process.env, PATH: path, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' },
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

export function shellQuotePosix(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`
}
