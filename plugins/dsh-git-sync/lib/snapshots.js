import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { statePath } from './schedule.js'
import { resolveDshHome } from './profile.js'

export function snapshotDir(profileDir) {
  return join(profileDir, '.plugin-sync-snapshots')
}

export function listSnapshots(profileDir) {
  const root = snapshotDir(profileDir)
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort()
    .reverse()
}

export function createSnapshot(profileDir, keep = 10) {
  const name = new Date().toISOString().replace(/[:.]/g, '-')
  const target = join(snapshotDir(profileDir), name)
  mkdirSync(target, { recursive: true })
  const saved = []
  const copyIfExists = (source, label) => {
    if (!existsSync(source) || !statSync(source).isFile()) return
    copyFileSync(source, join(target, label))
    saved.push(label)
  }
  const dshHome = resolveDshHome()
  if (dshHome) copyIfExists(join(dshHome, 'settings.yaml'), 'settings.yaml')
  if (existsSync(profileDir)) {
    for (const entry of readdirSync(profileDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.config.json')) {
        copyIfExists(join(profileDir, entry.name), entry.name)
      }
    }
  }
  copyIfExists(statePath(profileDir), '.plugin-sync-state.json')

  const root = snapshotDir(profileDir)
  const dirs = readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort()
    .reverse()
  for (const old of dirs.slice(Math.max(1, keep))) {
    rmSync(join(root, old), { recursive: true, force: true })
  }
  return { name, path: target, files: saved }
}
