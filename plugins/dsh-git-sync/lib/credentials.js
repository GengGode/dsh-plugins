import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const CREDENTIAL_KEY = 'dsh-git-sync/git-token'
const LEGACY_KEY = 'dsh-plugin-sync/git-token'

function tokenOf(record) {
  if (!record) return ''
  if (record.kind === 'api-key' && typeof record.key === 'string') return record.key
  if (record.kind === 'grant' && typeof record.payload?.token === 'string') return record.payload.token
  return ''
}

export async function getToken(ctx) {
  const credentials = ctx.get('credentials')
  if (!credentials) return ''
  return tokenOf(await credentials.readRecord(CREDENTIAL_KEY))
    || tokenOf(await credentials.readRecord(LEGACY_KEY))
}

export async function hasToken(ctx) {
  return Boolean(await getToken(ctx))
}

export async function setToken(ctx, token) {
  const credentials = ctx.get('credentials')
  if (!credentials) throw new Error('credential service is unavailable')
  if (!token) {
    await credentials.deleteRecord(CREDENTIAL_KEY)
    await credentials.deleteRecord(LEGACY_KEY)
    return { configured: false }
  }
  await credentials.modifyRecord(CREDENTIAL_KEY, () => ({ kind: 'api-key', key: token }))
  return { configured: true }
}

export function createAskPass(token) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-git-sync-ask-'))
  const script = join(dir, 'askpass.mjs')
  const body = 'process.stdout.write((process.env.DSH_GIT_SYNC_TOKEN || "") + "\\n")\n'
  writeFileSync(script, body, { mode: 0o700 })
  let executable = script
  if (process.platform === 'win32') {
    executable = join(dir, 'askpass.cmd')
    writeFileSync(executable, `@echo off\r\n"${process.execPath}" "${script}"\r\n`)
  } else {
    chmodSync(script, 0o700)
  }
  return {
    env: {
      GIT_ASKPASS: executable,
      GIT_TERMINAL_PROMPT: '0',
      DSH_GIT_SYNC_TOKEN: token,
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}
