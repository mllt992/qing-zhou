import { useEffect, useState } from 'react'
import { Copy, Download, FileCheck2, Plus, RefreshCw, RotateCw, Trash2 } from 'lucide-react'
import { apiDelete, apiDownload, apiList, apiPost } from '@/api'
import { copyText } from '@/utils/clipboard'
import { fmtDate } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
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
  last_error?: string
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
          cert_pem: certPem,
          key_pem: keyPem,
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
    await copyText(val)
    toast.success(`已复制${label}`)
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
              </div>

              <div className="qn-actions">
                {c.source === 'acme' && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      apiPost(`/api/admin/certs/${c.id}/renew`, undefined, { timeoutMs: 5 * 60_000 })
                        .then(() => {
                          toast.success('已发起续期')
                          load()
                        })
                        .catch((e) => toast.error(e?.message || '续期失败'))
                    }
                  >
                    <RotateCw className="h-3.5 w-3.5" /> 续期
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    apiDownload(`/api/admin/certs/${c.id}/export`, `${c.name}.pem`).catch((e) =>
                      toast.error(e?.message || '导出失败'),
                    )
                  }
                >
                  <Download className="h-3.5 w-3.5" /> 导出
                </Button>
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
