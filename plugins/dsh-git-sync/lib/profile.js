import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export function resolveDshHome(env = process.env) {
  if (env.DSH_HOME) return resolve(env.DSH_HOME)
  const home = env.USERPROFILE || env.HOME || homedir()
  return home ? join(home, '.dsh') : ''
}

export function resolveProfileDir(ctx, env = process.env) {
  try {
    const profileContext = ctx && typeof ctx.get === 'function' ? ctx.get('profileContext') : undefined
    if (profileContext && typeof profileContext.dir === 'string' && profileContext.dir) {
      return profileContext.dir
    }
  } catch {}
  if (env.DSH_PROFILE_DIR) return env.DSH_PROFILE_DIR
  if (env.DSH_HOME) return join(env.DSH_HOME, 'profiles', env.DSH_PROFILE || 'desktop')
  if (env.USERPROFILE) return join(env.USERPROFILE, '.dsh', 'profiles', 'desktop')
  if (env.HOME) return join(env.HOME, '.dsh', 'profiles', 'desktop')
  return ''
}

export function discoverPlugins(profileDir, config) {
  if (!profileDir) return []
  const manifestPath = join(profileDir, 'package.json')
  if (!existsSync(manifestPath)) return []
  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch {
    return []
  }
  const bundles = Array.isArray(manifest.dsh?.profile?.bundles)
    ? manifest.dsh.profile.bundles
    : []
  const deps = manifest.dependencies && typeof manifest.dependencies === 'object'
    ? manifest.dependencies
    : {}
  const allow = new Set(config.plugins)
  const results = []
  for (const name of bundles) {
    if (typeof name !== 'string') continue
    if (!config.includeBuiltin && name.startsWith('@deepseek-ai/')) continue
    if (allow.size && !allow.has(name)) continue
    const dir = join(profileDir, 'node_modules', ...name.split('/'))
    if (!existsSync(join(dir, 'package.json'))) continue
    let version = ''
    try {
      version = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version || ''
    } catch {}
    results.push({ name, dir, version, spec: deps[name] || name })
  }
  return results
}
