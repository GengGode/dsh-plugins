import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeConfig, publicConfig } from './config.js'
import { discoverPlugins } from './profile.js'
import { verifyPrivateRepo } from './providers.js'
import { restoreFromRepo, syncToRepo } from './git.js'
import { settingsSourceName } from './collection.js'
import { createSnapshot, listSnapshots, snapshotDir } from './snapshots.js'
import { loadState, saveState } from './schedule.js'

function configEditorFor(ctx) {
  const entry = ctx.fiber?.entry
  const editor = ctx.get('configEditor')
  if (entry === undefined || editor === undefined) {
    throw new Error('configuration editor is unavailable in this profile')
  }
  return { entry, editor }
}

function safeError(error, token) {
  const message = error instanceof Error ? error.message : String(error)
  return token ? message.split(token).join('[redacted]').slice(0, 600) : message.slice(0, 600)
}

function folderStats(root, filesOnly = false) {
  const stat = { files: 0, bytes: 0 }
  if (!root || !existsSync(root)) return stat
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (filesOnly || entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.sessions-trash') continue
        walk(full)
      } else if (entry.isFile() && entry.name !== 'session.lock' && !entry.name.includes('.conflict-')) {
        try {
          stat.files++
          stat.bytes += statSync(full).size
        } catch {}
      }
    }
  }
  walk(root)
  return stat
}

function formatRunMessage(result) {
  if (!result) return ''
  const parts = []
  if (Array.isArray(result.plugins) && result.plugins.length && 'ok' in result.plugins[0]) {
    const installed = result.installedPlugins ?? result.plugins.filter(p => p.ok && !p.skipped).length
    const skipped = result.skippedPlugins ?? result.plugins.filter(p => p.skipped).length
    const failed = result.plugins.filter(p => !p.ok)
    parts.push(`新装 ${installed} 个插件，跳过 ${skipped} 个已有版本`)
    if (result.restoredSettings) parts.push('已更新设置')
    if (result.restoredConfigFiles?.length) parts.push(`已更新 ${result.restoredConfigFiles.length} 个配置文件`)
    if (result.restoredSessions) parts.push(`已更新 ${result.restoredSessions} 个会话文件`)
    if (failed.length) parts.push('失败：' + failed.map(p => `${p.name}: ${p.error}`).join('；'))
  } else {
    parts.push(result.changed ? (result.pushed ? '已推送' : '已提交') : '无变更')
    parts.push(`${result.files ?? 0} 个文件 / ${result.plugins ?? 0} 个插件`)
    if (result.warnings?.length) parts.push('警告：' + result.warnings.join('；'))
  }
  return parts.join('；')
}

export function createService(ctx, { profileDir, configRef, getToken, setToken, dshHome }) {
  const readState = () => loadState(profileDir)
  const progress = { active: false, phase: '', current: 0, total: 0, startedAt: 0 }
  const setProgress = (phase, current = 0, total = 0, active = true) => {
    Object.assign(progress, { active, phase, current, total, startedAt: progress.startedAt || Date.now() })
  }
  const finishProgress = () => {
    Object.assign(progress, { active: false, phase: '', current: 0, total: 0, startedAt: 0 })
  }
  const recordRun = (result) => {
    const state = readState()
    saveState(profileDir, {
      ...state,
      lastRunAt: new Date().toISOString(),
      lastResult: result,
      lastError: result?.ok === false ? (result.error || 'sync failed') : '',
      lastMessage: `${new Date().toLocaleString()} ${formatRunMessage(result)}`,
    })
  }

  const checkRepo = async (config, token, force = false, requireToken = true) => {
    if (!config.repoUrl) throw new Error('repoUrl is not configured')
    if (requireToken && !token) throw new Error('git token is not configured')
    if (!token) return { ok: true, pending: true }
    if (readState().privateConfirmedFor === config.repoUrl) return { ok: true, confirmed: true }
    const result = await verifyPrivateRepo(config.repoUrl, token)
    if (result.ok) return result
    if (result.isPublic) {
      throw Object.assign(new Error('public repository rejected'), { code: 'public_repository' })
    }
    if (force) {
      const state = readState()
      saveState(profileDir, { ...state, privateConfirmedFor: config.repoUrl })
      return { ok: true, confirmed: true }
    }
    throw Object.assign(new Error(result.error), { code: 'private_confirmation_required' })
  }

  const sizes = () => {
    const config = configRef.current
    const settings = { files: 0, bytes: 0 }
    const settingsFile = settingsSourceName(dshHome)
    if (settingsFile) {
      settings.files = 1
      settings.bytes = statSync(join(dshHome, settingsFile)).size
    }
    const discovered = discoverPlugins(profileDir, config)
    const configs = folderStats(profileDir, true)
    const manifestBytes = Buffer.byteLength(JSON.stringify({
      version: 2,
      config: publicConfig(config),
      settingsFile,
      plugins: discovered.map(({ name, spec, version }) => ({ name, spec, version })),
    }), 'utf8')
    const plugins = {
      files: discovered.length + configs.files,
      bytes: configs.bytes + manifestBytes,
    }
    const sessions = dshHome ? folderStats(join(dshHome, 'sessions')) : { files: 0, bytes: 0 }
    return { settings, plugins, sessions }
  }

  const status = async () => ({
    config: publicConfig(configRef.current),
    tokenConfigured: Boolean(await getToken(ctx)),
    discoveredPlugins: discoverPlugins(profileDir, configRef.current).map(({ name, version, spec }) => ({ name, version, spec })),
    lastRunAt: readState().lastRunAt || null,
    lastResult: readState().lastResult || null,
    lastError: readState().lastError || '',
    lastMessage: readState().lastMessage || '',
    snapshots: listSnapshots(profileDir).slice(0, 10),
    sizes: sizes(),
  })

  const testConnection = async ({ force = false } = {}) => {
    const config = configRef.current
    const token = await getToken(ctx)
    const verification = await checkRepo(config, token, force)
    return { ok: true, provider: verification.provider || 'confirmed', repoUrl: config.repoUrl }
  }

  const saveSettings = async (patch = {}, { force = false } = {}) => {
    const next = normalizeConfig({ ...configRef.current, ...patch })
    const token = next.repoUrl ? await getToken(ctx) : ''
    if (next.repoUrl) await checkRepo(next, token, force, false)
    const { entry, editor } = configEditorFor(ctx)
    await editor.edit(entry, current => ({ ...(current && typeof current === 'object' ? current : {}), ...next }))
    configRef.current = next
    return { ok: true, config: publicConfig(next) }
  }

  const setGitToken = async (token) => setToken(ctx, typeof token === 'string' ? token.trim() : '')

  const push = async ({ force = false } = {}) => {
    setProgress('正在校验仓库')
    try {
      const config = configRef.current
      const token = await getToken(ctx)
      await checkRepo(config, token, force)
      const result = await syncToRepo({
        profileDir, config, token, dshHome,
        onProgress: (phase, current, total) => setProgress(phase, current, total),
      })
      recordRun(result)
      return result
    } finally {
      finishProgress()
    }
  }

  const pull = async ({ confirm = false, force = false } = {}) => {
    if (!confirm) {
      throw Object.assign(new Error('pull overwrites local settings; pass confirm: true'), { code: 'confirmation_required' })
    }
    setProgress('正在校验仓库')
    try {
      const config = configRef.current
      const token = await getToken(ctx)
      await checkRepo(config, token, force)
      setProgress('正在创建本地快照')
      const snapshot = createSnapshot(profileDir, config.snapshotKeep)
      const { entry, editor } = configEditorFor(ctx)
      const pluginManager = ctx.get('pluginManager')
      const bundles = pluginManager?.listBundles ? await pluginManager.listBundles() : []
      const localPlugins = (Array.isArray(bundles) ? bundles : (bundles?.entries || []))
        .map(b => typeof b === 'string' ? { name: b } : b)
      const result = await restoreFromRepo({
        profileDir,
        config,
        token,
        dshHome,
        localPlugins,
        currentConfig: config,
        applyConfig: async (incoming) => {
          const restored = normalizeConfig(incoming)
          await editor.edit(entry, current => ({ ...(current && typeof current === 'object' ? current : {}), ...restored }))
          configRef.current = restored
        },
        installBundle: pluginManager?.installBundle?.bind(pluginManager),
        onProgress: (phase, current, total) => setProgress(phase, current, total),
      })
      recordRun(result)
      return { ...result, snapshot }
    } finally {
      finishProgress()
    }
  }

  const restoreSnapshot = async ({ name, confirm = false }) => {
    if (!confirm) throw Object.assign(new Error('confirm snapshot restore'), { code: 'confirmation_required' })
    if (typeof name !== 'string' || !/^[A-Za-z0-9:.T-]{1,64}$/.test(name)) {
      throw new Error('invalid snapshot name')
    }
    const dir = join(snapshotDir(profileDir), name)
    if (!existsSync(dir)) throw new Error('snapshot not found')
    const pre = createSnapshot(profileDir, configRef.current.snapshotKeep)
    const restored = []
    const writeAtomic = (dest, bytes) => {
      const tmp = `${dest}.tmp`
      writeFileSync(tmp, bytes)
      renameSync(tmp, dest)
    }
    const settingsSnap = join(dir, 'settings.yaml')
    if (dshHome && existsSync(settingsSnap)) {
      mkdirSync(dshHome, { recursive: true })
      writeAtomic(join(dshHome, 'settings.yaml'), readFileSync(settingsSnap))
      restored.push('settings.yaml')
    }
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.config.json')) {
        writeAtomic(join(profileDir, entry.name), readFileSync(join(dir, entry.name)))
        restored.push(entry.name)
      }
    }
    return { ok: true, snapshot: name, files: restored, preRestore: pre.name }
  }

  return {
    status,
    saveSettings,
    setGitToken,
    push,
    pull,
    testConnection,
    restoreSnapshot,
    getProgress: () => ({ ...progress }),
    snapshots: () => listSnapshots(profileDir),
    safeError,
  }
}
