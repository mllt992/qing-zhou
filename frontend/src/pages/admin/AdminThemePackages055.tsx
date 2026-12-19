import { ArrowUpRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { RefreshCw, RotateCcw, Upload } from 'lucide-react'
import { apiDelete, apiGet, apiPost, apiUpload } from '@/api'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { useToast } from '@/contexts/ToastContext'

type Ref = { id?: string; version?: string }
type Compat = { routing_rules?: string; blocked?: boolean; warnings?: string[]; compatible?: boolean; status?: string; reason?: string; reasons?: string[] }
type Installed = Ref & { id: string; version: string; name: string; verified: boolean; compat?: Compat }
type Job = { status: string; message?: string }
type CatalogTheme = { id: string; name: string; releases: { version: string; compat?: Compat }[] }
type ThemeState = {
  active?: Ref; previous?: Ref; trial?: Ref; active_missing?: boolean
  theme_forced_builtin?: boolean; web_dir_override?: boolean
  installed?: Installed[]; catalog?: { themes?: CatalogTheme[] }
  catalog_error?: string; catalog_trust?: string; catalog_signature?: string
  install_job?: Job; recovery_url?: string
}
type Ask = { title: string; description: string; action: () => Promise<unknown>; reload?: boolean; destructive?: boolean }
const url = '/api/admin/themes'
const displayRef = (ref?: Ref) => ref?.id ? ref.id + (ref.version ? ' · ' + ref.version : '') : '内置默认'
const sameRef = (a: Ref | undefined, b: Ref) => a?.id === b.id && a?.version === b.version
const requiresReload = '已保存站点主题选择。刷新后会按服务器设置加载；如有故障，可从系统恢复页回到内置主题。'
const usageAlert = '外部主题是第三方前端代码，以当前会话权限运行。仅在确认来源可信时继续；不要把未核验的主题视为官方发布。'
const incompatible = (compat?: Compat) => compat?.blocked === true || compat?.compatible === false || compat?.status === 'incompatible'
const compatLabel = (compat?: Compat) => (Array.isArray(compat?.warnings) ? compat.warnings.join('；') : '') || (Array.isArray(compat?.reasons) ? compat.reasons.join('；') : '') || compat?.reason || (incompatible(compat) ? '不兼容' : '')
export function AdminThemePackages055() {
  const toast = useToast()
  const [state, setState] = useState<ThemeState | null>(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [refreshNeeded, setRefreshNeeded] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const load = async (catalog = false) => {
    try { setState(await apiGet<ThemeState>(url + (catalog ? '?catalog=1' : ''))); setLoadError('') }
    catch (e: any) { setLoadError(e?.message || '读取主题包失败') }
  }
  useEffect(() => { void load() }, [])
  const job = state?.install_job
  useEffect(() => {
    if (job?.status !== 'running') return
    let mounted = true
    const timer = window.setInterval(async () => {
      try {
        const next = await apiGet<Job>(url + '/install-status')
        if (!mounted) return
        if (next.status === 'running') setState((s) => s ? { ...s, install_job: next } : s)
        else await load()
      } catch (e: any) {
        if (mounted) setLoadError(e?.message || '读取安装进度失败')
      }
    }, 2000)
    return () => { mounted = false; window.clearInterval(timer) }
  }, [job?.status])

  const run = async (action: () => Promise<unknown>, reload = false) => {
    if (busy) return
    setBusy(true)
    try {
      await action()
      setAsk(null)
      setRefreshNeeded((previous) => previous || reload)
      await load()
    } catch (e: any) {
      toast.error(e?.message || '站点主题操作失败')
    } finally { setBusy(false) }
  }
  const upload = async (next: File) => {
    if (!/\.zip$/i.test(next.name) || next.size > 32 * 1024 * 1024) {
      toast.error('请选择不超过 32 MB 的 ZIP 主题包')
      return
    }
    const data = new FormData()
    data.append('file', next)
    await run(() => apiUpload(url + '/upload', data))
  }
  const usePackage = (theme: Installed, type: 'trial' | 'activate') => setAsk({
    title: (type === 'trial' ? '试用' : '设为站点默认') + ' · ' + theme.name,
    description: (type === 'trial' ? '试用仅适用于当前管理员浏览器。' : '启用会改变所有访客和用户的站点主题。') + ' ' + usageAlert + (!theme.verified ? ' 此主题尚未通过官方目录签名验证。' : '') + (!theme.compat || theme.compat.routing_rules === 'missing' ? ' 该主题没有自己的分流规则界面；已有分流配置仍会生效。' : '') + (compatLabel(theme.compat) ? ' 兼容性提示：' + compatLabel(theme.compat) : ''),
    action: () => apiPost(url + '/' + type, { id: theme.id, version: theme.version, confirm: true }),
    reload: true,
  })
  const currentMissing = state?.active_missing || state?.theme_forced_builtin || state?.web_dir_override
  return <section className="sys87-panel space-y-3" aria-label="站点主题包">
    <div className="sys87-head">
      <div><h2>站点主题包</h2><p>主题包由服务器管理，与个人配色独立。</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => load(true)}><RefreshCw size={14} /> 刷新主题目录</Button>
        <Button variant="outline" size="sm" disabled={!state || busy} onClick={() => file.current?.click()}><Upload size={14} /> 上传 ZIP</Button>
        <input ref={file} aria-label="上传站点主题 ZIP" type="file" accept=".zip,application/zip" hidden onChange={(e) => { const selected = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (selected) void upload(selected) }} />
      </div>
    </div>
    <p>{usageAlert} <a className="inline-flex items-center gap-1 font-medium" href="/_qz/recovery">站点主题恢复页 <ArrowUpRight aria-hidden className="size-3" /></a></p>
    {loadError && <p role="alert">{loadError}</p>}
    {!state && !loadError && <p role="status">正在读取站点主题状态…</p>}
    {state && <>
      <div className="sys87-rows"><div><strong>当前站点主题</strong><span>{displayRef(state.active)}</span></div><div><strong>上次站点主题</strong><span>{displayRef(state.previous)}</span></div><div><strong>当前浏览器试用</strong><span>{state.trial ? displayRef(state.trial) : '未试用'}</span></div></div>
      {currentMissing && <p role="status">{state.active_missing ? '已激活的主题文件缺失。' : state.theme_forced_builtin ? '当前运行环境强制使用内置主题。' : '当前运行环境存在外部页面目录覆盖。'}</p>}
      <div className="flex flex-wrap gap-2">
        {state.trial && <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => apiDelete(url + '/trial'), true)}>结束站点主题试用</Button>}
        <Button variant="outline" size="sm" disabled={busy} onClick={() => setAsk({ title: '回滚站点主题？', description: '所有访客将切换到上一站点主题。', action: () => apiPost(url + '/rollback', {}), reload: true })}><RotateCcw size={14} /> 回滚站点主题</Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => setAsk({ title: '恢复内置默认主题？', description: '站点将使用内置主题。已安装的外部包不会被删除。', action: () => apiPost(url + '/activate', { builtin: true }), reload: true })}>恢复内置默认</Button>
      </div>
      {refreshNeeded && <div role="status" className="flex flex-wrap items-center gap-2"><span>{requiresReload}</span><Button size="sm" variant="outline" onClick={() => window.location.reload()}>刷新查看站点主题</Button></div>}
      <h3 className="font-semibold">已安装主题</h3>
      {state.installed?.length ? <div className="sys87-rows">{state.installed.map((theme) => <div key={theme.id + theme.version}>
        <div><strong>{theme.name}</strong><small>{theme.version} · {theme.verified ? '已验证' : '未验证'} {compatLabel(theme.compat)}</small></div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy || incompatible(theme.compat)} onClick={() => usePackage(theme, 'trial')}>试用</Button>
          <Button size="sm" variant="outline" disabled={busy || incompatible(theme.compat) || sameRef(state.active, theme)} onClick={() => usePackage(theme, 'activate')}>设为站点默认</Button>
          <Button size="sm" variant="ghost" disabled={busy || sameRef(state.active, theme) || sameRef(state.trial, theme)} onClick={() => setAsk({ title: '删除主题包 · ' + theme.name, description: '此版本将从服务器删除，之后需重新安装才能使用。', action: () => apiDelete(url + '/' + encodeURIComponent(theme.id) + '/' + encodeURIComponent(theme.version)), destructive: true })}>删除</Button>
        </div>
      </div>)}</div> : <p className="text-sm text-muted-foreground">尚未安装外部主题包。</p>}
      <h3 className="font-semibold">站点主题目录</h3>
      {state.catalog_error && <p role="alert">{state.catalog_error}</p>}
      {state.catalog_trust && <p className="text-sm text-muted-foreground">目录信任状态：{state.catalog_trust}{state.catalog_signature ? ' · ' + state.catalog_signature : ''}</p>}
      {job && job.status !== 'idle' && <p role="status">安装状态：{({ running: '安装中', done: '已完成', error: '失败' } as Record<string, string>)[job.status] || job.status}{job.message && ' · ' + job.message}</p>}
      {state.catalog?.themes?.length ? <div className="sys87-rows">{state.catalog.themes.flatMap((theme) => theme.releases.map((release) => <div key={theme.id + release.version}>
        <div><strong>{theme.name}</strong><small>{release.version} {compatLabel(release.compat)}</small></div>
        <Button size="sm" variant="outline" disabled={busy || job?.status === 'running' || incompatible(release.compat) || state.installed?.some((v) => v.id === theme.id && v.version === release.version)} onClick={() => run(() => apiPost(url + '/install', { id: theme.id, version: release.version }))}>安装</Button>
      </div>))}</div> : <p className="text-sm text-muted-foreground">当前没有可展示的目录版本。</p>}
    </>}
    <ConfirmDialog open={!!ask} onOpenChange={(open) => { if (!open && !busy) setAsk(null) }} title={ask?.title || ''} description={ask?.description} loading={busy} destructive={ask?.destructive} onConfirm={() => { if (ask) void run(ask.action, ask.reload) }} />
  </section>
}
