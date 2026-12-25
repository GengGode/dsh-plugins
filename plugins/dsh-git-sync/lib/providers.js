function unverified(message) {
  return { ok: false, unverified: true, error: message }
}

export async function resolveIdentity(repoUrl, token, fetchImpl = globalThis.fetch) {
  if (!repoUrl || !token) return null
  let url
  let headers
  let host
  try {
    const parsed = new URL(repoUrl)
    host = parsed.hostname
    if (host === 'github.com') {
      url = 'https://api.github.com/user'
      headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'dsh-git-sync' }
    } else if (host === 'gitee.com') {
      url = `https://gitee.com/api/v5/user?access_token=${encodeURIComponent(token)}`
    } else {
      return null
    }
  } catch {
    return null
  }
  try {
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(10000) })
    if (!response.ok) return null
    const data = await response.json()
    const name = data.name || data.login || ''
    const email = data.email || (data.login ? `${data.login}@users.noreply.${host}` : '')
    return name && email ? { name, email } : null
  } catch {
    return null
  }
}

export async function verifyPrivateRepo(repoUrl, token, fetchImpl = globalThis.fetch) {
  let url
  try {
    url = new URL(repoUrl)
  } catch {
    return unverified('invalid repository URL')
  }
  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length < 2) return unverified('repository path must be owner/repo')
  const [owner, repo] = segments
  let apiUrl
  let headers
  if (url.hostname === 'github.com') {
    apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
    headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'dsh-git-sync',
    }
  } else if (url.hostname === 'gitee.com') {
    apiUrl = `https://gitee.com/api/v5/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}?access_token=${encodeURIComponent(token)}`
    headers = { Accept: 'application/json' }
  } else {
    return unverified('private status cannot be verified for this host; confirm the repository is private')
  }
  try {
    const response = await fetchImpl(apiUrl, { headers, signal: AbortSignal.timeout(10000) })
    if (!response.ok) {
      return unverified(`repository check failed (HTTP ${response.status}); confirm the repository is private`)
    }
    const data = await response.json()
    if (data.private !== true) {
      return { ok: false, isPublic: true, error: 'public repository rejected' }
    }
    return { ok: true, provider: url.hostname }
  } catch (error) {
    return unverified(`repository check unavailable: ${error instanceof Error ? error.message : String(error)}`)
  }
}
