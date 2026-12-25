import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAskPass } from './credentials.js'
import { backupSecretWarnings, checkBackupSecrets, collectBackup, restoreBackup, writeRepoDocs } from './collection.js'
import { resolveIdentity } from './providers.js'

export class SyncError extends Error {}

function redact(text, token) {
  let clean = String(text || '')
  if (token) clean = clean.split(token).join('[redacted]')
  return clean.slice(0, 600)
}

function runGit(args, { cwd, env }) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    const limit = 256 * 1024
    child.stdout.on('data', chunk => { if (stdout.length < limit) stdout += chunk.toString('utf8') })
    child.stderr.on('data', chunk => { if (stderr.length < limit) stderr += chunk.toString('utf8') })
    child.on('error', error => reject(new SyncError(`git executable unavailable: ${error.code || error.message}`)))
    child.on('close', code => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }))
  })
}

async function gitOrThrow(args, opts, token) {
  const result = await runGit(args, opts)
  if (result.code !== 0) throw new SyncError(`git ${args[0]} failed: ${redact(result.stderr || result.stdout, token)}`)
  return result
}

async function fallbackIdentity(opts) {
  const name = await runGit(['config', '--global', 'user.name'], opts)
  const email = await runGit(['config', '--global', 'user.email'], opts)
  if (name.code === 0 && name.stdout && email.code === 0 && email.stdout) {
    return { name: name.stdout, email: email.stdout }
  }
  return { name: 'dsh-git-sync', email: 'dsh-git-sync@local' }
}

function clearReadonly(path) {
  try { chmodSync(path, 0o777) } catch {}
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, entry.name)
    if (entry.isDirectory()) clearReadonly(full)
    else try { chmodSync(full, 0o666) } catch {}
  }
}

async function removePathAsync(path) {
  if (!existsSync(path)) return
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      rmSync(path, { recursive: true, force: true })
      return
    } catch {
      await new Promise(resolve => setTimeout(resolve, 150))
    }
  }
  try { clearReadonly(path) } catch {}
  if (process.platform === 'win32') {
    try { execFileSync('attrib', ['-R', '/S', '/D', path], { stdio: 'ignore' }) } catch {}
  }
  try { rmSync(path, { recursive: true, force: true }) } catch {}
}

function clearWorktree(dir) {
  for (const entry of readdirSync(dir)) {
    if (entry === '.git' || entry === 'README.md' || entry === 'sync-history.json') continue
    removePathSync(join(dir, entry))
  }
}

function removePathSync(path) {
  if (!existsSync(path)) return
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
  } catch {
    try { clearReadonly(path) } catch {}
    try { rmSync(path, { recursive: true, force: true }) } catch {}
  }
}

async function prepareWorkspace(repoUrl, branch, token) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-git-sync-'))
  const askPass = createAskPass(token)
  const env = {
    ...process.env,
    ...askPass.env,
    MSYS_NO_PATHCONV: '1',
    MSYS2_ARG_CONV_EXCL: '*',
  }
  const opts = { cwd: dir, env }
  try {
    await gitOrThrow(['init', '-q'], opts, token)
    await gitOrThrow(['remote', 'add', 'origin', repoUrl], opts, token)
    const head = await runGit(['ls-remote', '--symref', 'origin', 'HEAD'], opts)
    if (head.code !== 0) {
      throw new SyncError(`git ls-remote failed: ${redact(head.stderr || head.stdout, token)}`)
    }
    const detected = head.stdout.match(/^ref:\s+refs\/heads\/(\S+)/m)?.[1]
    const targetBranch = branch || detected || 'main'
    const remote = await runGit(['ls-remote', '--exit-code', 'origin'], opts)
    if (remote.code === 0) {
      await gitOrThrow(['fetch', '-q', 'origin', targetBranch], opts, token)
      await gitOrThrow(['checkout', '-q', '-B', targetBranch, 'FETCH_HEAD'], opts, token)
    } else if (remote.code === 2 && !remote.stderr.trim()) {
      await gitOrThrow(['checkout', '-q', '-B', targetBranch], opts, token)
    } else {
      throw new SyncError(`git ls-remote failed: ${redact(remote.stderr || remote.stdout, token)}`)
    }
    return {
      dir,
      opts,
      branch: targetBranch,
      clear: () => clearWorktree(dir),
      cleanup: async () => { askPass.cleanup(); await removePathAsync(dir) },
    }
  } catch (error) {
    askPass.cleanup()
    await removePathAsync(dir)
    throw error
  }
}

export async function syncToRepo({ profileDir, config, token, dryRun = false, dshHome, onProgress }) {
  onProgress?.('正在连接仓库', 0, 0)
  const ws = await prepareWorkspace(config.repoUrl, config.branch, token)
  try {
    onProgress?.('正在整理与扫描文件', 0, 0)
    ws.clear()
    const { files, plugins, categories } = collectBackup({ profileDir, config, destDir: ws.dir, dshHome })
    const blocked = checkBackupSecrets(files)
    if (blocked.length) {
      const list = blocked.map(hit => `${hit.path} (${hit.rule})`).join(', ')
      throw new SyncError(`secret scan blocked sync: ${list}`)
    }

    await gitOrThrow(['add', '-A'], ws.opts, token)
    const status = await gitOrThrow(['status', '--porcelain'], ws.opts, token)
    const changed = status.stdout.length > 0
    const docsMissing = !existsSync(join(ws.dir, 'README.md')) || !existsSync(join(ws.dir, 'sync-history.json'))
    const summary = {
      ok: true,
      dryRun,
      plugins: plugins.length,
      files: files.length,
      changed: changed || (docsMissing && !dryRun),
      pushed: false,
      warnings: backupSecretWarnings(files),
    }
    if ((!changed && !docsMissing) || dryRun) return summary

    const docs = writeRepoDocs({
      destDir: ws.dir,
      config,
      categories,
      plugins,
      fileCount: files.length,
      warnings: summary.warnings,
    })
    await gitOrThrow(['add', '-A'], ws.opts, token)
    const identity = await resolveIdentity(config.repoUrl, token) || await fallbackIdentity(ws.opts)
    onProgress?.('正在提交', 0, 0)
    await gitOrThrow(['-c', `user.name=${identity.name}`, '-c', `user.email=${identity.email}`, 'commit', '-q', '-m', 'sync settings and plugins'], ws.opts, token)
    onProgress?.('正在推送', 0, 0)
    await gitOrThrow(['push', '-q', 'origin', ws.branch], ws.opts, token)
    summary.pushed = true
    summary.historyEntries = docs.entries
    return summary
  } finally {
    await ws.cleanup()
  }
}

export async function restoreFromRepo({
  profileDir, config, token, applyConfig, installBundle, dshHome, localPlugins, currentConfig, onProgress,
}) {
  onProgress?.('正在连接仓库', 0, 0)
  const ws = await prepareWorkspace(config.repoUrl, config.branch, token)
  try {
    return await restoreBackup({
      profileDir,
      destDir: ws.dir,
      config,
      token,
      applyConfig,
      installBundle,
      dshHome,
      localPlugins,
      currentConfig,
      onProgress,
    })
  } finally {
    await ws.cleanup()
  }
}
