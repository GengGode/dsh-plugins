function send(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let text = ''
    const limit = 1024 * 1024
    req.on('data', chunk => {
      if (text.length + chunk.length > limit) {
        reject(new Error('request body too large'))
        req.destroy()
        return
      }
      text += chunk.toString('utf8')
    })
    req.on('end', () => {
      if (!text.trim()) return resolve({})
      try {
        const value = JSON.parse(text)
        resolve(value && typeof value === 'object' ? value : {})
      } catch {
        reject(new Error('invalid JSON body'))
      }
    })
    req.on('error', reject)
  })
}

export function registerApi(ctx, service, getToken) {
  const webServer = ctx.get('webServer')
  if (!webServer) return
  const register = (name, method, handler) => webServer.register({
    kind: 'exact',
    path: `/dsh-git-sync/api/${name}`,
    handler: async (req, res) => {
      if (req.method !== method) {
        return send(res, 405, { ok: false, error: 'method not allowed' })
      }
      try {
        const body = method === 'GET' ? {} : await readBody(req)
        const result = await handler(body, req)
        send(res, 200, result)
      } catch (error) {
        const token = await getToken(ctx).catch(() => '')
        send(res, 400, {
          ok: false,
          code: error?.code || 'internal_error',
          error: service.safeError(error, token),
        })
      }
    },
  })

  ctx.effect(() => {
    const disposers = [
      register('status', 'GET', () => service.status()),
      register('settings', 'PUT', body => service.saveSettings(body, { force: Boolean(body.force) })),
      register('token', 'POST', body => service.setGitToken(body.token ?? '')),
      register('test', 'POST', body => service.testConnection({ force: Boolean(body.force) })),
      register('push', 'POST', body => service.push({ force: Boolean(body.force) })),
      register('pull', 'POST', body => service.pull({ confirm: Boolean(body.confirm), force: Boolean(body.force) })),
      register('snapshots', 'GET', () => ({ ok: true, snapshots: service.snapshots() })),
      register('snapshot/restore', 'POST', body => service.restoreSnapshot({ name: body.name, confirm: Boolean(body.confirm) })),
      register('progress', 'GET', () => service.getProgress()),
    ]
    return () => disposers.forEach(dispose => dispose())
  }, 'dsh-git-sync: api')
}
