import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

export type CommandResult = {
  ok: boolean
  stdout: string
  error: string | null
}

export type CommandRunner = (
  file: string,
  args: readonly string[],
  options?: { cwd?: string; timeoutMs?: number }
) => Promise<CommandResult>

export function resolveOrcaCli(): string {
  const fromEnv = process.env.ORCA_CLI_COMMAND?.trim()
  if (fromEnv) return fromEnv
  const macBinary = '/Applications/Orca.app/Contents/Resources/bin/orca'
  if (process.platform === 'darwin' && existsSync(macBinary)) return macBinary
  if (process.platform === 'linux') return 'orca-ide'
  return 'orca'
}

export function expandHome(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) return ''
  if (trimmed === '~') return homedir()
  if (trimmed.startsWith('~/')) return path.join(homedir(), trimmed.slice(2))
  return trimmed
}

export function splitCommand(commandLine: string): string[] {
  const out: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let escaped = false
  for (const ch of commandLine.trim()) {
    if (escaped) {
      current += ch
      escaped = false
      continue
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true
      continue
    }
    if ((ch === '"' || ch === "'") && !quote) {
      quote = ch
      continue
    }
    if (quote && ch === quote) {
      quote = null
      continue
    }
    if (!quote && /\s/.test(ch)) {
      if (current.length > 0) {
        out.push(current)
        current = ''
      }
      continue
    }
    current += ch
  }
  if (current.length > 0) out.push(current)
  return out
}

export const defaultCommandRunner: CommandRunner = (file, args, options) =>
  new Promise((resolve) => {
    execFile(
      file,
      [...args],
      {
        cwd: options?.cwd || undefined,
        timeout: options?.timeoutMs ?? 8000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true
      },
      (err, stdout, stderr) => {
        if (err) {
          const message = (stderr || err.message || String(err)).trim().slice(0, 240)
          resolve({ ok: false, stdout: stdout ?? '', error: message })
          return
        }
        resolve({ ok: true, stdout: stdout ?? '', error: null })
      }
    )
  })
