import { DisclosureSummary } from '@/components/shared/DisclosureSummary'
import { useEffect, useRef, useState } from 'react'
import { Copy, Download, FileCheck2, Plus, RefreshCw, RotateCw, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost, apiPut } from '@/api'
import { copyText } from '@/utils/clipboard'
import { fmtDate, fmtDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface CertItem {
  id: number
  name: string
  domain?: string
  source?: string
  self_signed?: boolean
  sha256?: string
  not_after?: number
  days_left?: number
  status?: string
  auto_renew?: boolean
  acme_method?: string
  acme_profile?: string
  decrypt_failed?: boolean
  last_error?: string
  actual_key_type?: string
  actual_chain?: string
  last_verify_at?: number
  verify_error?: string
  last_renew_at?: number
}

export function AdminCerts() {
  const toast = useToast()
  const [certs, setCerts] = useState<CertItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [mode, setMode] = useState<'acme' | 'paste' | 'selfsigned'>('acme')
  const [name, setName] = useState('')
  const [domain, setDomain] = useState('')
  const [sans, setSans] = useState('')
  const [method, setMethod] = useState<'dns-cf'|'http-01'|'webroot'>('dns-cf')
  const [webroot, setWebroot] = useState('')
  const [profile, setProfile] = useState<'auto'|'compatible'|'modern'>('auto')
  const [days, setDays] = useState('365')

  const [certPem, setCertPem] = useState('')
  const [keyPem, setKeyPem] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<CertItem | null>(null)
  const [manage, setManage] = useState<{ mode: 'metadata' | 'reissue'; cert: CertItem } | null>(null)
  const [exportTarget, setExportTarget] = useState<CertItem | null>(null)
  const [exportBusy, setExportBusy] = useState(false)
  const exportLock = useRef(false)
  const exportPEM = async (type: 'certificate' | 'key') => {
    if (!exportTarget || exportLock.current) return
    exportLock.current = true
    setExportBusy(true)
    try {
      const data = await apiGet<{certificate?: string; key?: string}>(`/api/admin/certs/${exportTarget.id}/export`)
      const pem = data?.[type]?.trim()
      if (!pem || (type === 'certificate' ? !pem.startsWith('-----BEGIN CERTIFICATE-----') : !/^-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/.test(pem))) {
        toast.error('接口未返回有效的 PEM 内容')
        return
      }
      const browserURL = URL
      const url = browserURL.createObjectURL(new Blob([pem + '\n'], { type: 'application/x-pem-file' }))
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'certificate-' + exportTarget.id + (type === 'key' ? '.key.pem' : '.chain.pem')
      document.body.appendChild(anchor)
      try { anchor.click() } finally { anchor.remove(); setTimeout(() => browserURL.revokeObjectURL(url), 1000) }
      toast.success(type === 'key' ? '已导出私钥，请妥善保管' : '已导出证书链')
    } catch { toast.error('导出 PEM 失败') }
    finally { exportLock.current = false; setExportBusy(false) }
  }
  const [manageName,setManageName] = useState('')
  const [manageRenew,setManageRenew] = useState(false)
  const [manageMethod,setManageMethod] = useState('')
  const [manageProfile,setManageProfile] = useState('')
  const [manageWebroot,setManageWebroot] = useState('')
  const [manageBusy,setManageBusy] = useState(false)
  const manageLock=useRef(false)

  const openManage = (mode:'metadata'|'reissue', cert:CertItem) => {
    if (manageLock.current) return
    setManageName(cert.name)
    setManageRenew(cert.auto_renew === true)
    setManageMethod(cert.acme_method || 'dns-cf')
    setManageProfile(cert.acme_profile || 'auto')
    setManageWebroot('')
    setManage({mode,cert})
  }

  const saveManagement = async () => {
    if (!manage || manageLock.current) return
    const {mode,cert}=manage
    if (mode==='metadata' && !manageName.trim()) return toast.error('请填写备注名。')
    if (mode==='reissue') {
      if (!cert.domain || !['dns-cf','http-01','webroot'].includes(manageMethod) || !['auto','compatible','modern'].includes(manageProfile)) return toast.error('请核对域名、验证方式和兼容策略。')
      if (manageMethod==='webroot'&&!manageWebroot.trim()) return toast.error('请填写站点根目录。')
      if (manageMethod!=='dns-cf'&&cert.domain.startsWith('*.')) return toast.error('通配符域名须使用 DNS 验证。')
    }
    manageLock.current=true;setManageBusy(true)
    try {
      const path=`/api/admin/certs/${cert.id}`
      const result=mode==='metadata'
        ? await apiPut<CertItem>(path,{name:manageName.trim(),...(cert.source==='acme'?{auto_renew:manageRenew}:{})})
        : await apiPost<CertItem>(`${path}/reissue`,{method:manageMethod,acme_profile:manageProfile,...(manageMethod==='webroot'?{webroot:manageWebroot.trim()}:{})},{timeoutMs:5*60_000})
      if (result?.id!==cert.id) { toast.error('未能确认结果，请返回列表刷新核对。'); return }
      setCerts(list=>list.map(item=>item.id===result.id?result:item))
      toast.success(mode==='metadata'?'证书设置已保存':'证书已重新签发')
      setManage(null)
      setManageWebroot('')
    } catch {
      toast.error(mode==='metadata'?'保存证书设置失败。':'重新签发未完成，请检查验证方式和证书记录后再试。')
    } finally { manageLock.current=false;setManageBusy(false) }
  }

  const renewNow = async (cert:CertItem) => {
    if (manageLock.current) return
    manageLock.current=true;setManageBusy(true)
    try {
      const result=await apiPost<CertItem>(`/api/admin/certs/${cert.id}/renew`,undefined,{timeoutMs:5*60_000})
      if (result?.id!==cert.id) return toast.error('未能确认续期结果，请刷新核对。')
      setCerts(list=>list.map(item=>item.id===result.id?result:item))
      toast.success('证书已续期')
    } catch { toast.error('续期失败，请检查验证设置和证书记录。') }
    finally { manageLock.current=false;setManageBusy(false) }
  }


  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const list = await apiList<CertItem>('/api/admin/certs')
      setCerts(list)
    } catch (e: any) {
      setError(e?.message || '加载证书列表失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const openCreate = () => {
    setMode('acme')
    setName(''); setDomain(''); setSans(''); setCertPem(''); setKeyPem('')
    setMethod('dns-cf'); setWebroot(''); setProfile('auto'); setDays('365')
    setDrawerOpen(true)
  }

  const handleCreate = async () => {
    if (mode === 'paste' && (!name.trim() || !certPem.trim() || !keyPem.trim())) return toast.error('请填写名称、证书链和私钥。')
    if (mode !== 'paste' && !domain.trim()) return toast.error('请填写域名。')
    if (mode === 'acme' && method === 'webroot' && !webroot.trim()) return toast.error('请填写站点根目录。')
    if (mode === 'acme' && method !== 'dns-cf' && domain.trim().startsWith('*.')) return toast.error('通配符域名须使用 DNS 验证。')
    if (mode === 'selfsigned' && (!Number.isInteger(Number(days)) || Number(days) < 1 || Number(days) > 3650)) return toast.error('有效期须为 1–3650 天。')
    setSaving(true)
    try {
      const sanList = sans
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean)
      if (mode === 'acme') {
        await apiPost(
          '/api/admin/certs/acme',
          { name: name.trim() || domain.trim(), domain: domain.trim(), method, acme_profile: profile, ...(method === 'webroot' ? { webroot: webroot.trim() } : {}) },
          { timeoutMs: 5 * 60_000 },
        )
      } else if (mode === 'selfsigned') {
        await apiPost('/api/admin/certs/self-signed', {
          name: name.trim() || domain.trim(),
          server_name: domain.trim(),
          days: Number(days),
          sans: sanList,
        })
      } else {
        await apiPost('/api/admin/certs/paste', {
          name: name.trim(),
          certificate: certPem,
          key: keyPem,
        })
      }
      toast.success('证书已创建')
      setDrawerOpen(false)
      setCertPem(''); setKeyPem('')
      load()
    } catch (e: any) {
      toast.error(e?.message || '创建证书失败')
    } finally {
      setSaving(false)
    }
  }

  const copyField = async (val: string, label: string) => {
    if (await copyText(val)) toast.success(`已复制${label}`)
    else toast.error('复制失败，请手动选中复制')
  }

  if (loading && certs.length === 0) return <LoadingState text="加载证书中心…" />
  if (error && certs.length === 0) return <ErrorState message={error} onRetry={load} />

  return (
    <div className="qn-w">
      <div className="qn-title">
        <div>
          <h1>证书中心</h1>
          <p>集中签发、导入与续期 TLS 证书，供入站 TLS 配置直接引用</p>
        </div>
        <div className="qn-actions">
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" /> 新建 / 导入证书
          </Button>
        </div>
      </div>

      {certs.length === 0 ? (
        <EmptyState title="暂无托管证书" description="支持 ACME DNS-01 签发、自签证书或粘贴 PEM。" />
      ) : (
        <div className="qn-panel">
          {certs.map((c) => (
            <div key={c.id} className="qn-row qn-cert">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <FileCheck2 size={16} className="text-muted-foreground" />
                  <strong className="text-sm">{c.name}</strong>
                  {c.source && <Badge variant="outline">{c.source}</Badge>}
                  {c.source==='acme' && typeof c.auto_renew==='boolean' && <Badge variant="outline">自动续期：{c.auto_renew?'开启':'关闭'}</Badge>}
                  {c.not_after && (
                    <Badge
                      variant={
                        c.status === 'expired'
                          ? 'danger'
                          : c.status === 'expiring'
                            ? 'warn'
                            : 'ok'
                      }
                    >
                      到期：{fmtDate(c.not_after)}
                      {typeof c.days_left === 'number' && c.days_left >= 0 ? ` (${c.days_left}天)` : ''}
                    </Badge>
                  )}
                </div>

                <dl className="qn-meta">
                  <dt>域名</dt>
                  <dd>
                    <code>{c.domain || '—'}</code>
                    {c.domain && (
                      <Button variant="ghost" size="icon" aria-label="复制域名" onClick={() => copyField(c.domain!, '域名')}>
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </dd>
                  {c.source === 'acme' && <>
                    <dt>验证方式</dt><dd>{c.acme_method || '未记录'}</dd>
                    <dt>兼容策略</dt><dd>{c.acme_profile || '未记录'}</dd>
                    <dt>实际密钥类型</dt><dd>{c.actual_key_type || '未记录'}</dd>
                    <dt>最近续期</dt><dd>{c.last_renew_at ? fmtDateTime(c.last_renew_at) : '无记录'}</dd>
                  </>}
                  {c.actual_chain && <><dt>已核验信任链</dt><dd className="break-words">{c.actual_chain}</dd></>}
                  {!!c.last_verify_at && <><dt>最近核验</dt><dd>{fmtDateTime(c.last_verify_at)}</dd></>}
                  {c.sha256 && (
                    <>
                      <dt>指纹</dt>
                      <dd>
                        <code className="text-[11px]">{c.sha256}</code>
                        <Button variant="ghost" size="icon" aria-label="复制指纹" onClick={() => copyField(c.sha256!, '指纹')}>
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      </dd>
                    </>
                  )}
                </dl>
                {c.decrypt_failed && <p className="mt-2 text-xs text-[var(--status-danger)]">无法解密证书材料，已停用编辑与导出。</p>}
                {(c.last_error || c.verify_error) && <details className="mt-2 text-xs"><DisclosureSummary className="cursor-pointer text-[var(--status-danger)]">签发 / 核验异常</DisclosureSummary>{c.last_error && <p className="break-all">上次续期：{c.last_error}</p>}{c.verify_error && <p className="break-all">证书核验：{c.verify_error}</p>}</details>}
              </div>

              <div className="qn-actions">
                <Button variant="outline" size="sm" disabled={manageBusy||c.decrypt_failed} onClick={()=>openManage('metadata',c)}>编辑设置</Button>
                {c.source === 'acme' && <>
                  <Button variant="outline" size="sm" disabled={manageBusy} onClick={()=>renewNow(c)}><RotateCw className="h-3.5 w-3.5" /> 续期</Button>
                  <Button variant="ghost" size="sm" disabled={manageBusy} onClick={()=>openManage('reissue',c)}>重新签发</Button>
                </>}
                <Button variant="outline" size="sm" disabled={c.decrypt_failed || exportBusy} onClick={()=>setExportTarget(c)}><Download className="h-3.5 w-3.5" /> 导出</Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`删除证书 ${c.name}`}
                  onClick={() => setDeleteTarget(c)}
                >
                  <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Sheet open={!!exportTarget} onOpenChange={open=>{if(!open&&!exportBusy)setExportTarget(null)}}>
        <SheetContent size="sm">
          <SheetHeader><SheetTitle>导出：{exportTarget?.name}</SheetTitle><SheetDescription>按需导出 PEM 文件。私钥不会显示在页面中，仅在明确点击导出私钥时下载该文件。</SheetDescription></SheetHeader>
          <SheetBody className="space-y-2"><Button variant="outline" disabled={exportBusy} onClick={()=>void exportPEM('certificate')}>下载证书链 PEM</Button><p className="text-xs text-muted-foreground">私钥可用于冒充服务端，请妥善保管，不要发给他人。</p><Button variant="outline" disabled={exportBusy} onClick={()=>void exportPEM('key')}>确认下载私钥 PEM</Button></SheetBody>
        </SheetContent>
      </Sheet>
      <Sheet open={drawerOpen} onOpenChange={open=>{if(saving)return;setDrawerOpen(open);if(!open){setCertPem('');setKeyPem('')}}}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>新建 / 导入证书</SheetTitle>
            <SheetDescription>选择 ACME 签发、自签证书或粘贴 PEM</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-4">
            <Tabs value={mode} onValueChange={(v) => setMode(v as any)}>
              <TabsList className="w-full">
                <TabsTrigger value="acme" className="flex-1">ACME 签发</TabsTrigger>
                <TabsTrigger value="selfsigned" className="flex-1">自签证书</TabsTrigger>
                <TabsTrigger value="paste" className="flex-1">粘贴 PEM</TabsTrigger>
              </TabsList>
            </Tabs>

            <div className="qn-fields">
              <div className="qn-field qn-wide">
                <Label htmlFor="ct-name">备注名</Label>
                <Input id="ct-name" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              {(mode === 'acme' || mode === 'selfsigned') && (
                <>
                  <div className="qn-field qn-wide">
                    <Label htmlFor="ct-domain">域名</Label>
                    <Input id="ct-domain" value={domain} onChange={(e) => setDomain(e.target.value)} />
                  </div>
                  {mode === 'acme' && <>
                    <div className="qn-field qn-wide"><Label htmlFor="ct-method">验证方式</Label><Select id="ct-method" value={method} onChange={e=>setMethod(e.target.value as typeof method)}>
                      <option value="dns-cf">Cloudflare DNS（DNS-01）</option><option value="http-01">HTTP-01 独立验证</option><option value="webroot">Webroot（网站根目录）</option>
                    </Select></div>
                    {method==='webroot'&&<div className="qn-field qn-wide"><Label htmlFor="ct-webroot">站点根目录</Label><Input id="ct-webroot" value={webroot} onChange={e=>setWebroot(e.target.value)}/></div>}
                    <div className="qn-field qn-wide"><Label htmlFor="ct-profile">证书兼容策略</Label><Select id="ct-profile" value={profile} onChange={e=>setProfile(e.target.value as typeof profile)}>
                      <option value="auto">自动</option><option value="compatible">兼容优先</option><option value="modern">现代客户端</option>
                    </Select></div>
                    <p className="qn-wide text-xs text-muted-foreground">{method==='dns-cf'?'Cloudflare 凭据由系统设置管理。':'需由面板主机对公网提供验证；通配符域名只支持 DNS 验证。'}</p>
                  </>}
                  {mode === 'selfsigned' && (
                    <>
                    <div className="qn-field qn-wide">
                      <Label htmlFor="ct-sans">附加 SAN（可选）</Label>
                      <Textarea id="ct-sans" rows={2} value={sans} onChange={(e) => setSans(e.target.value)} />
                    </div><div className="qn-field qn-wide"><Label htmlFor="ct-days">有效天数</Label><Input id="ct-days" type="number" min={1} max={3650} value={days} onChange={e=>setDays(e.target.value)}/></div></>
                  )}
                </>
              )}
              {mode === 'paste' && (
                <>
                  <div className="qn-field qn-wide">
                    <Label htmlFor="ct-pem">证书链 PEM</Label>
                    <Textarea id="ct-pem" rows={5} className="font-mono text-xs" value={certPem} onChange={(e) => setCertPem(e.target.value)} />
                  </div>
                  <div className="qn-field qn-wide">
                    <Label htmlFor="ct-key">私钥 PEM</Label>
                    <Textarea id="ct-key" rows={5} className="font-mono text-xs" value={keyPem} onChange={(e) => setKeyPem(e.target.value)} />
                  </div>
                </>
              )}
            </div>
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" disabled={saving} onClick={() => {setDrawerOpen(false);setCertPem('');setKeyPem('')}}>返回证书列表</Button>
            <Button onClick={handleCreate} disabled={saving}>{saving ? '处理中…' : '创建证书'}</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Sheet open={!!manage} onOpenChange={open=>{if(!open&&!manageLock.current){setManage(null);setManageWebroot('')}}}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>{manage?.mode==='metadata'?'编辑证书设置':'重新签发 ACME 证书'}</SheetTitle>
            <SheetDescription>{manage?.mode==='metadata'?'只更新备注名和续期设置，不更换证书。':`为 ${manage?.cert.domain||'当前证书'} 重新签发。成功后替换原证书，保留原证书 ID 和 TLS 引用。`}</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-4">
            {manage?.mode==='metadata' ? <>
              <label className="grid gap-1.5 text-sm">备注名<Input value={manageName} disabled={manageBusy} onChange={e=>setManageName(e.target.value)}/></label>
              {manage.cert.source==='acme'&&<label className="flex items-center gap-2 text-sm"><Switch aria-label="自动续期" checked={manageRenew} disabled={manageBusy} onCheckedChange={setManageRenew}/>自动续期</label>}
            </> : <>
              <label className="grid gap-1.5 text-sm">验证方式<Select value={manageMethod} disabled={manageBusy} onChange={e=>setManageMethod(e.target.value)}><option value="dns-cf">Cloudflare DNS（DNS-01）</option><option value="http-01">HTTP-01 独立验证</option><option value="webroot">Webroot（网站根目录）</option></Select></label>
              {manageMethod==='webroot'&&<label className="grid gap-1.5 text-sm">站点根目录<Input value={manageWebroot} disabled={manageBusy} onChange={e=>setManageWebroot(e.target.value)}/></label>}
              <label className="grid gap-1.5 text-sm">证书兼容策略<Select value={manageProfile} disabled={manageBusy} onChange={e=>setManageProfile(e.target.value)}><option value="auto">自动</option><option value="compatible">兼容优先</option><option value="modern">现代客户端</option></Select></label>
            </>}
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" disabled={manageBusy} onClick={()=>{setManage(null);setManageWebroot('')}}>返回证书列表</Button>
            <Button disabled={manageBusy} onClick={saveManagement}>{manageBusy?'处理中…':manage?.mode==='metadata'?'保存设置':'确认重新签发'}</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={`确认删除证书「${deleteTarget?.name}」？`}
        confirmText="确认删除"
        destructive
        onConfirm={async () => {
          if (!deleteTarget) return
          try {
            await apiDelete(`/api/admin/certs/${deleteTarget.id}`)
            toast.success('已删除证书')
            setDeleteTarget(null)
            load()
          } catch (e: any) {
            toast.error(e?.message || '删除失败')
          }
        }}
      />
    </div>
  )
}
