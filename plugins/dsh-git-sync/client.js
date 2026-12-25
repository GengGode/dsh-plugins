window.__ModuleLoader__.load({
  id: 'dsh-git-sync',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback } = React
    const NS = 'dsh-git-sync'
    const PLUGIN_ID = 'dsh-git-sync'
    const API = (() => {
      try {
        return new URL('dsh-git-sync/api', new URL('.', document.baseURI)).pathname.replace(/\/+$/, '')
      } catch {
        return '/dsh-git-sync/api'
      }
    })()

    const ZH = {
      title: 'Git仓库同步',
      warning: '请仅同步到私有仓库！公开仓库会暴露 settings.yaml、插件与会话中的隐私信息和密钥。',
      repoUrl: '私有仓库地址（HTTPS）',
      token: 'Git 令牌',
      tokenPlaceholder: '已配置，留空保持不变',
      everyPrefix: '每',
      everySuffix: '天自动同步',
      syncSettings: '同步 DSH 设置',
      syncPluginConfigs: '同步插件清单与配置',
      syncSessions: '同步会话',
      confirmPrivate: '我确认该仓库为私有',
      confirmPull: '确认覆盖本地？（已留快照）',
      confirmRestore: '确认恢复此快照？',
      save: '保存',
      unsaved: '未保存',
      test: '测试连接',
      push: '立即推送',
      pull: '覆盖本地',
      clearToken: '清除令牌',
      restore: '恢复',
      connected: '连接正常',
      saved: '已保存',
      privateNeeded: '无法校验仓库私有性，请确认后重试',
      last: '上次',
      snapshots: '快照',
      messages: '提示',
      inProgress: '进行中',
      none: '-',
    }
    const EN = {
      title: 'Git repository sync',
      warning: 'Use a private repository only. A public repository exposes settings, plugins, and session contents.',
      repoUrl: 'Private repository URL (HTTPS)',
      token: 'Git token',
      tokenPlaceholder: 'Configured, leave empty to keep',
      everyPrefix: 'Auto-sync every',
      everySuffix: 'days',
      syncSettings: 'Sync DSH settings',
      syncPluginConfigs: 'Sync plugin manifests and configs',
      syncSessions: 'Sync sessions',
      confirmPrivate: 'I confirm this repository is private',
      confirmPull: 'Overwrite local? (snapshot saved)',
      confirmRestore: 'Restore this snapshot?',
      save: 'Save',
      unsaved: 'Unsaved',
      test: 'Test connection',
      push: 'Push now',
      pull: 'Overwrite local',
      clearToken: 'Clear token',
      restore: 'Restore',
      connected: 'Connected',
      saved: 'Saved',
      privateNeeded: 'Private status unavailable; confirm and retry',
      last: 'Last',
      snapshots: 'Snapshots',
      messages: 'Status',
      inProgress: 'In progress',
      none: '-',
    }

    async function api(path, method, body) {
      const options = { method }
      if (body !== undefined) {
        options.headers = { 'content-type': 'application/json' }
        options.body = JSON.stringify(body)
      }
      const response = await fetch(API + '/' + path, options)
      const data = await response.json().catch(() => ({ ok: false, error: 'HTTP ' + response.status }))
      if (!response.ok || data.ok === false) {
        throw Object.assign(new Error(data.error || 'HTTP ' + response.status), { code: data.code })
      }
      return data
    }

    function formatSize(stat) {
      if (!stat || !stat.files) return '0 项'
      const kb = Math.round(stat.bytes / 1024)
      const size = kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : kb + ' KB'
      return `${stat.files} 项 · ${size}`
    }

    function SettingsSection({ t }) {
      const [status, setStatus] = useState(null)
      const [form, setForm] = useState(null)
      const [token, setToken] = useState('')
      const [confirmPrivate, setConfirmPrivate] = useState(false)
      const [confirmPull, setConfirmPull] = useState(false)
      const [restoreName, setRestoreName] = useState('')
      const [busy, setBusy] = useState(false)
      const [progress, setProgress] = useState(null)
      const [notice, setNotice] = useState('')
      const [error, setError] = useState('')

      const refresh = useCallback(async () => {
        try {
          const data = await api('status', 'GET')
          setStatus(data)
          setForm(current => current || { ...data.config })
          setError('')
        } catch (e) {
          setError(e.message)
        }
      }, [])

      useEffect(() => { void refresh() }, [refresh])

      const setField = (key, value) => setForm(current => ({ ...current, [key]: value }))
      const act = async (fn) => {
        if (busy) return
        setBusy(true)
        setError('')
        setNotice('')
        const timer = setInterval(() => {
          api('progress', 'GET').then(p => setProgress(p?.active ? p : null)).catch(() => {})
        }, 400)
        try {
          const result = await fn()
          if (result === 'saved') setNotice(t('saved'))
          else if (result === 'connected') setNotice(t('connected'))
          else if (result && typeof result.files === 'number') {
            setNotice(`${result.changed ? (result.pushed ? 'pushed' : 'committed') : 'unchanged'} · ${result.files}`)
          }
          await refresh()
        } catch (e) {
          setError(e.code === 'private_confirmation_required' ? t('privateNeeded') : e.message)
        } finally {
          clearInterval(timer)
          setProgress(null)
          setBusy(false)
        }
      }

      const c = {
        border: 'var(--dsw-alias-border-default, rgba(128,128,128,0.25))',
        text: 'var(--dsw-alias-fg-default, inherit)',
        muted: 'var(--dsw-alias-fg-muted, rgba(128,128,128,0.85))',
        accent: 'var(--dsw-alias-accent-default, #4b8bbe)',
        danger: 'var(--dsw-alias-danger-default, #d93025)',
      }
      const input = {
        width: '100%', boxSizing: 'border-box', padding: '7px 10px', borderRadius: 6,
        border: `1px solid ${c.border}`, background: 'transparent', color: c.text, fontSize: 13, marginTop: 4,
      }
      const field = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: c.muted, marginBottom: 10 }
      const row = { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginBottom: 8 }
      const button = (primary) => ({
        padding: '7px 12px', borderRadius: 6, cursor: busy ? 'wait' : 'pointer',
        border: `1px solid ${primary ? c.accent : c.border}`,
        background: primary ? c.accent : 'transparent',
        color: primary ? '#fff' : c.text, fontSize: 12,
      })
      const sizes = status?.sizes || {}
      const dirty = Boolean(form && status && JSON.stringify(form) !== JSON.stringify(status.config))
      const messages = [
        progress ? `${t('inProgress')}: ${progress.phase}${progress.total ? ` (${progress.current}/${progress.total})` : ''}` : '',
        error,
        notice,
        status?.lastMessage || '',
      ].filter(Boolean).join('\n')

      if (!form) return h('div', { style: { padding: 16, color: c.muted } }, error || '')

      return h('div', { style: { padding: 16, maxWidth: 640, color: c.text, fontSize: 13 } },
        h('h2', { style: { margin: '0 0 8px', fontSize: 16 } }, t('title')),
        h('div', { style: { color: c.danger, fontSize: 12, lineHeight: 1.5, marginBottom: 14 } }, t('warning')),
        h('label', { style: field },
          h('span', null, t('repoUrl')),
          h('input', { style: input, value: form.repoUrl || '', onChange: e => setField('repoUrl', e.target.value), placeholder: 'https://gitee.com/owner/repo.git' }),
        ),
        h('label', { style: field },
          h('span', null, t('token')),
          h('input', { style: input, type: 'password', value: token, onChange: e => setToken(e.target.value), autoComplete: 'off', placeholder: status?.tokenConfigured ? t('tokenPlaceholder') : '' }),
        ),
        h('label', { style: row },
          h('input', {
            type: 'checkbox', checked: Boolean(form.autoSync), onChange: e => setField('autoSync', e.target.checked),
          }),
          t('everyPrefix'),
          h('input', {
            type: 'number', min: 1, max: 30, value: form.everyDays ?? 1,
            onChange: e => setField('everyDays', Number(e.target.value)),
            style: { ...input, width: 56, margin: '0 4px', padding: '4px 6px' },
          }),
          t('everySuffix'),
        ),
        ...[
          ['syncSettings', 'syncSettings', 'settings'],
          ['syncPluginConfigs', 'syncPluginConfigs', 'plugins'],
          ['syncSessions', 'syncSessions', 'sessions'],
        ].map(([key, label, sizeKey]) => h('label', { style: row, key },
          h('input', {
            type: 'checkbox', checked: Boolean(form[key]), onChange: e => setField(key, e.target.checked),
          }),
          t(label),
          h('span', { style: { color: c.muted, fontSize: 11 } }, formatSize(sizes[sizeKey])),
        )),
        error === t('privateNeeded') && h('label', { style: { ...row, color: c.danger } },
          h('input', { type: 'checkbox', checked: confirmPrivate, onChange: e => setConfirmPrivate(e.target.checked) }),
          t('confirmPrivate'),
        ),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, margin: '14px 0' } },
          h('button', {
            style: button(true), disabled: busy,
            onClick: () => act(async () => {
              if (token.trim()) {
                await api('token', 'POST', { token: token.trim() })
                setToken('')
              }
              await api('settings', 'PUT', { ...form, force: confirmPrivate })
              return 'saved'
            }),
          }, t('save')),
          dirty && h('span', { style: { color: c.danger, fontSize: 11 } }, t('unsaved')),
          h('button', {
            style: button(false), disabled: busy,
            onClick: () => act(async () => {
              await api('test', 'POST', { force: confirmPrivate })
              return 'connected'
            }),
          }, t('test')),
          h('button', {
            style: button(false), disabled: busy,
            onClick: () => act(() => api('push', 'POST', { force: confirmPrivate })),
          }, t('push')),
          h('button', {
            style: button(false), disabled: busy,
            onClick: () => {
              if (!confirmPull) { setConfirmPull(true); return }
              setConfirmPull(false)
              void act(() => api('pull', 'POST', { confirm: true, force: confirmPrivate }))
            },
          }, confirmPull ? t('confirmPull') : t('pull')),
          h('button', {
            style: { ...button(false), color: c.danger }, disabled: busy,
            onClick: () => act(() => api('token', 'POST', { token: null })),
          }, t('clearToken')),
        ),
        h('div', { style: { borderTop: `1px solid ${c.border}`, paddingTop: 8, color: c.muted, fontSize: 12 } },
          h('div', null,
            t('last') + ': ' + (status?.lastRunAt ? new Date(status.lastRunAt).toLocaleString() : t('none')),
            status?.lastError ? ' · ' + status.lastError : '',
          ),
          h('div', { style: { marginTop: 6 } },
            t('snapshots') + ':',
            status?.snapshots?.length
              ? status.snapshots.slice(0, 5).map(name => h('span', { key: name, style: { marginLeft: 8 } },
                name,
                h('button', {
                  style: { ...button(false), padding: '2px 6px', marginLeft: 4, fontSize: 11 },
                  disabled: busy,
                  onClick: () => {
                    if (restoreName !== name) { setRestoreName(name); return }
                    setRestoreName('')
                    void act(() => api('snapshot/restore', 'POST', { name, confirm: true }))
                  },
                }, restoreName === name ? t('confirmRestore') : t('restore')),
              ))
              : ' ' + t('none'),
          ),
        ),
        h('div', { style: { marginTop: 10 } },
          h('div', { style: { color: '#000', fontSize: 12, fontWeight: 600, marginBottom: 4 } }, t('messages')),
          h('div', {
            style: {
              width: '100%', minHeight: 72, maxHeight: 180, overflowY: 'auto', boxSizing: 'border-box',
              padding: '6px 8px', borderRadius: 6, border: `1px solid ${c.border}`,
              background: 'transparent', color: c.text, fontSize: 12, whiteSpace: 'pre-wrap', userSelect: 'text',
            },
          }, messages),
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        let t = (key) => ZH[key] || key
        try {
          if (ctx.locale && typeof ctx.locale.register === 'function') {
            ctx.locale.register(NS, 'zh', ZH)
            ctx.locale.register(NS, 'en', EN)
            const bound = typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS) : null
            if (bound) t = (key) => bound(key) || ZH[key] || key
          }
        } catch {}
        ctx.effect(() => {
          ctx.slots.inject('settings.section', () => ctx.slots.register({
            name: 'settings.section',
            id: PLUGIN_ID,
            order: 95,
            locale: NS,
            label: () => t('title'),
            inject: () => ({}),
          }, function SettingsSectionSlot() {
            return h(SettingsSection, { t })
          }))
        }, 'dsh-git-sync: settings section')
      },
    }
  },
})
