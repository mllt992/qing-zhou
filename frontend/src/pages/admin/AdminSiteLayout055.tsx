import { useEffect, useRef, useState } from 'react'
import { Download, RotateCcw, Upload } from 'lucide-react'
import { apiGet, apiPut } from '@/api'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useConfig } from '@/contexts/ConfigContext'
import { DEFAULT_SITE_THEME, PERSONAL_PALETTES, SITE_BASES, type SiteThemeConfig, useTheme } from '@/contexts/ThemeContext'
import { useToast } from '@/contexts/ToastContext'
import { runSiteLayoutScript } from '@/utils/siteLayoutScript'

type LayoutState = { revision: number; current: SiteThemeConfig | null; can_rollback: boolean }
type Action = 'activate' | 'rollback' | 'reset'
const endpoint = '/api/admin/site-layout'
const bases = [...new Set([...SITE_BASES.map(x => x.id), ...PERSONAL_PALETTES.filter(x => x.id !== 'follow').map(x => x.id)])]
const fileLimit = 16 * 1024

function normalizeDraft(value: unknown): SiteThemeConfig {
  if (!value || typeof value !== 'object') throw new Error('请输入布局 v1 对象')
  const v = value as Record<string, unknown>
  const l = v.layout as Record<string, unknown> | undefined
  if (v.version !== 1 || !l || typeof l !== 'object' || typeof v.name !== 'string' || !v.name.trim() || Array.from(v.name.trim()).length > 64 || typeof v.base !== 'string') {
    throw new Error('布局包需要 version: 1、名称、底色和布局设置')
  }
  const nav = l.nav === 'side' ? 'left' : l.nav
  const cards = l.cards === 'single' ? '1' : l.cards === 'double' ? '2' : l.cards === 'triple' ? '3' : l.cards === 'fluid' ? 'auto' : l.cards
  const width = l.width === 'reading' ? 'narrow' : l.width
  const density = l.density === 'relaxed' ? 'comfortable' : l.density
  if (!bases.includes(v.base as SiteThemeConfig['base']) ||
      !['left', 'top'].includes(String(nav)) || !['compact', 'comfortable', 'spacious'].includes(String(density)) ||
      !['narrow', 'standard', 'wide'].includes(String(width)) || !['auto', '1', '2', '3'].includes(String(cards))) {
    throw new Error('底色、导航、密度、宽度或卡片列数超出支持范围')
  }
  if (Object.keys(v).some(key => !['version', 'name', 'base', 'layout'].includes(key)) ||
      Object.keys(l).some(key => !['nav', 'density', 'width', 'cards'].includes(key))) {
    throw new Error('布局包不能包含权限、业务接口、HTML 等额外字段')
  }
  return {
    version: 1, name: v.name.trim(), base: v.base as SiteThemeConfig['base'],
    layout: { nav, density, width, cards } as SiteThemeConfig['layout'],
  }
}

export function AdminSiteLayout055() {
  const toast = useToast()
  const { updateLocalConfig } = useConfig()
  const { startTrialSiteTheme, stopTrialSiteTheme, trialSiteTheme, syncSiteTheme } = useTheme()
  const [state, setState] = useState<LayoutState | null>(null)
  const [draft, setDraft] = useState('')
  const [kind, setKind] = useState<'json'|'js'>('json')
  const [preview, setPreview] = useState<SiteThemeConfig | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<Action | null>(null)
  const upload = useRef<HTMLInputElement>(null)
  const draftRevision = useRef(0)

  const load = async () => {
    try {
      const value = await apiGet<LayoutState>(endpoint)
      if (!Number.isInteger(value?.revision)) throw new Error('服务器未返回布局状态')
      setState(value)
      setError('')
    } catch (e: any) { setError(e?.message || '读取站点布局失败') }
  }
  useEffect(() => { void load(); return () => { draftRevision.current++; stopTrialSiteTheme() } }, [stopTrialSiteTheme])

  const changeDraft = (value: string, type: 'json'|'js') => {
    draftRevision.current++
    setDraft(value)
    setKind(type)
    setPreview(null)
    stopTrialSiteTheme()
  }
  const tryLayout = async () => {
    if (busy) return
    setBusy(true)
    const revision = draftRevision.current
    try {
      const cfg = normalizeDraft(kind === 'js' ? await runSiteLayoutScript(draft) : JSON.parse(draft))
      if (revision !== draftRevision.current) return
      setPreview(cfg)
      startTrialSiteTheme(cfg)
      toast.info(`试用「${cfg.name}」，尚未更改站点`)
    } catch (e: any) { toast.error(e?.message || '无法试用此布局') }
    finally { setBusy(false) }
  }
  const apply = async () => {
    if (!state || !confirm || busy || (confirm === 'activate' && !preview)) return
    setBusy(true)
    try {
      const next = await apiPut<LayoutState>(endpoint, {
        revision: state.revision, action: confirm, ...(confirm === 'activate' ? { config: preview } : {}),
      })
      setState(next)
      stopTrialSiteTheme()
      syncSiteTheme(next.current)
      updateLocalConfig({ site_layout: next.current })
      setConfirm(null)
      toast.success(confirm === 'activate' ? '站点布局已启用' : confirm === 'rollback' ? '已回滚站点布局' : '已恢复内置布局')
    } catch (e: any) {
      toast.error(e?.message || '保存站点布局失败')
      if (e?.status === 409) { setConfirm(null); await load() }
    } finally { setBusy(false) }
  }
  const exportLayout = (format: 'json' | 'js') => {
    const cfg = preview ?? state?.current ?? DEFAULT_SITE_THEME
    const content = JSON.stringify(cfg, null, 2)
    const source = format === 'json' ? content : kind === 'js' && preview ? draft : 'registerTheme(' + content + ');\n'
    const url = URL.createObjectURL(new Blob([source], { type: format === 'json' ? 'application/json' : 'text/javascript' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'qingzhou-layout-v1.' + format
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return <section className="sys87-panel space-y-3" aria-label="站点布局">
    <header className="sys87-head"><div><h2>站点布局</h2><p>仅管理员可启用全站布局。个人配色仍由用户单独选择。</p></div>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => upload.current?.click()}><Upload size={14} /> 上传</Button>
      <input aria-label="上传布局文件" ref={upload} hidden type="file" accept=".json,.js" onChange={async e => {
        const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''
        if (!file) return
        const ext = /\.(json|js)$/i.exec(file.name)?.[1]?.toLowerCase()
        if (file.size > fileLimit || (ext !== 'json' && ext !== 'js')) { toast.error('请选择不超过 16 KiB 的 JSON 或 JS 布局包'); return }
        try { changeDraft(await file.text(), ext) } catch { toast.error('无法读取布局文件') }
      }} />
    </header>
    {error ? <div role="alert" className="flex items-center gap-2 text-xs">{error}<Button variant="outline" size="sm" onClick={load}>重试</Button></div> : <p className="text-xs">已启用：{state ? state.current?.name || '轻舟内置布局' : '正在读取'}</p>}
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">{SITE_BASES.map(b => <Button size="sm" variant="outline" key={b.id} disabled={busy} onClick={() => changeDraft(JSON.stringify({ ...(state?.current ?? DEFAULT_SITE_THEME), name: b.name, base: b.id }, null, 2), 'json')}><span className="size-4 rounded border" style={{ background: b.bg }} />{b.name}</Button>)}</div>
    <Label htmlFor="site-layout-editor">布局配置（{kind.toUpperCase()}）</Label>
    <Textarea id="site-layout-editor" rows={6} className="font-mono text-xs" value={draft} placeholder={JSON.stringify(DEFAULT_SITE_THEME, null, 2)} onChange={e => changeDraft(e.target.value, kind)} />
    <p className="text-xs text-muted-foreground">JS 仅在明确试用时隔离执行，不访问站点、会话或网络。服务器只保存验证后的配置。</p>
    <div className="sys87-actions flex flex-wrap items-center gap-2">
      <Button variant="outline" size="sm" disabled={!draft.trim() || busy} onClick={tryLayout}>试用布局</Button>
      {trialSiteTheme && <Button variant="ghost" size="sm" onClick={stopTrialSiteTheme}>结束试用</Button>}
      <Button size="sm" disabled={!state || !preview || busy || !!error} onClick={() => setConfirm('activate')}>保存并启用</Button>
      <Button variant="outline" size="sm" onClick={() => exportLayout('json')}><Download size={14} /> 导出配置</Button>
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => exportLayout('js')}><Download size={14} /> {kind === 'js' && preview ? '导出 JS 源码' : '下载 JS 模板'}</Button>
      <Button variant="outline" size="sm" disabled={!state?.can_rollback || busy || !!error} onClick={() => setConfirm('rollback')}><RotateCcw size={14} /> 回滚布局</Button>
      <Button variant="ghost" size="sm" disabled={!state?.current || busy || !!error} onClick={() => setConfirm('reset')}>恢复内置布局</Button>
    </div>
    <ConfirmDialog open={!!confirm} onOpenChange={open => { if (!open && !busy) setConfirm(null) }} loading={busy}
      title={confirm === 'activate' ? '启用此站点布局？' : confirm === 'rollback' ? '回滚到上一个站点布局？' : '恢复轻舟内置布局？'}
      description="会改变全站展示，不修改账户、权限、业务数据或个人配色。" confirmText="确认" onConfirm={apply} />
  </section>
}
