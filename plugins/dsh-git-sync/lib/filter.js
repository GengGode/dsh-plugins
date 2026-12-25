import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const EXCLUDED_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', '.cache', 'coverage', 'temp', 'tmp',
  '.dsh-market', '.plugin-manager', '__pycache__',
])

const EXCLUDED_NAMES = new Set([
  '.env', '.credentials.yaml', '.npmrc', '.pypirc', 'id_rsa', 'id_ed25519',
])

const EXCLUDED_SUFFIXES = [
  '.env.', '.key', '.pem', '.p12', '.pfx', '.token', '.secret', '.log',
  '.sqlite', '.db', '.bak', '.history',
]

const ALLOWED_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.json', '.md', '.txt', '.yml', '.yaml',
  '.svg', '.png', '.jpg', '.jpeg', '.webp', '.css', '.html', '.sh', '.cmd', '.ps1',
])

const ALLOWED_NAMES = new Set([
  'LICENSE', 'LICENCE', 'NOTICE', 'README', 'Makefile', 'Dockerfile', '.gitignore',
])

const MAX_FILE_BYTES = 2 * 1024 * 1024
const MAX_FILES = 2000
const BINARY_SUFFIXES = ['.zstd', '.gz', '.zip', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.pdf', '.bin', '.wasm', '.sqlite', '.db']

const SECRET_RULES = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |PGP |DSA )?PRIVATE KEY-----/],
  ['github-token', /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/],
  ['github-fine-grained', /\bgithub_pat_[A-Za-z0-9_]{20,}\b/],
  ['openai-key', /\bsk-[A-Za-z0-9_-]{20,}\b/],
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['bearer-token', /Authorization\s*:\s*Bearer\s+[A-Za-z0-9._~+/-]{20,}/i],
]

function allowedFile(name) {
  if (EXCLUDED_NAMES.has(name)) return false
  if (EXCLUDED_SUFFIXES.some(suffix => name.endsWith(suffix))) return false
  if (name.startsWith('.env')) return false
  if (name.includes('credential') || name.includes('secret')) return false
  const dot = name.lastIndexOf('.')
  const ext = dot >= 0 ? name.slice(dot).toLowerCase() : ''
  return ALLOWED_EXTENSIONS.has(ext) || ALLOWED_NAMES.has(name) || name.startsWith('LICENSE')
}

export function collectFiles(root) {
  if (!existsSync(root)) return []
  const found = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (EXCLUDED_DIRS.has(entry.name)) continue
        walk(full)
      } else if (entry.isFile() && allowedFile(entry.name)) {
        const stat = statSync(full)
        if (stat.size > MAX_FILE_BYTES) continue
        found.push({ full, rel: relative(root, full).split(sep).join('/') })
        if (found.length > MAX_FILES) throw new Error(`too many files in plugin (limit ${MAX_FILES})`)
      }
    }
  }
  walk(root)
  return found
}

export function scanSecrets(files) {
  const hits = []
  for (const file of files) {
    if (BINARY_SUFFIXES.some(suffix => file.rel.toLowerCase().endsWith(suffix))) continue
    let text
    try {
      const fd = readFileSync(file.full)
      if (fd.includes(0)) continue
      text = fd.subarray(0, MAX_FILE_BYTES).toString('utf8')
    } catch {
      continue
    }
    for (const [rule, pattern] of SECRET_RULES) {
      if (pattern.test(text)) {
        hits.push({ path: file.rel, rule })
        break
      }
    }
  }
  return hits
}
