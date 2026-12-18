import { useEffect, useState } from 'react'
import { Copy, Download, FileCheck2, Plus, RefreshCw, RotateCw, Trash2 } from 'lucide-react'
import { apiDelete, apiDownload, apiList, apiPost } from '@/api'
import { copyText } from '@/utils/clipboard'
import { formatDate } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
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
  sans?: string[]
  source?: string
  self_signed?: boolean
  sha?: string
  not_after?: number
  days_left?: number
  status?: string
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

  const handleCreate = async () => {
    setSaving(true)
    try {
      const sanList = sans
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean)
      if (mode === 'acme') {
        await apiPost('/api/admin/certs/acme', {
          name: name.trim() || domain.trim(),
          domain: domain.trim(),
          sans: sanList,
        })
      } else if (mode === 'selfsigned') {
        await apiPost('/api/admin/certs/self-signed', {
          name: name.trim() || domain.trim(),
          domain: domain.trim(),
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
      load()
    } catch (e: any) {
      toast.error(e?.message || '创建证书失败')
    } finally {
      setSaving(false)
    }
  }

  const renewCert = async (c: CertItem) => {
    try {
      await apiPost(`/api/admin/certs/${c.id}/renew`)
      toast.success(`已发起证书「${c.name}」续期`)
      load()
    } catch (e: any) {
      toast.error(e?.message || '续期失败')
    }
  }

  const copyField = async (val: string, label: string) => {
    await copyText(val)
    toast.success(`已复制${label}`)
  }

  if (loading && certs.length === 0) return <LoadingState text="加载证书中心…" />
  if (error && certs.length === 0) return <ErrorState message={error} onRetry={load} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">证书中心</h1>
          <p className="text-xs text-muted-foreground">
            集中签发、导入与续期 TLS 证书，供入站 TLS 配置直接引用
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </Button>
          <Button size="sm" onClick={() => setDrawerOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> 新建 / 导入证书
          </Button>
        </div>
      </div>

      {certs.length === 0 ? (
        <EmptyState
          title="暂无托管证书"
          description="支持 ACME DNS-01 自动签发、自签证书或直接粘贴 PEM 内容。"
          action={
            <Button size="sm" onClick={() => setDrawerOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> 创建证书
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {certs.map((c) => (
            <Card key={c.id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <FileCheck2 className="h-4 w-4 text-muted-foreground" />
                    <h2 className="text-sm font-semibold">{c.name}</h2>
                    {c.source && <Badge variant="outline">{c.source}</Badge>}
                    {c.not_after && (
                      <Badge variant={(c.days_left ?? 99) < 15 ? 'warn' : 'ok'}>
                        到期：{formatDate(c.not_after)}
                        {typeof c.days_left === 'number' ? ` (${c.days_left}天)` : ''}
                      </Badge>
                    )}
                  </div>

                  {/* 域名、SAN、指纹标签与值中心线对齐，长指纹换行不挤压复制按钮（设计规范 §4） */}
                  <dl className="grid grid-cols-[60px_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-xs">
                    <dt className="text-muted-foreground">主域名</dt>
                    <dd className="flex min-w-0 items-center gap-2">
                      <code className="min-w-0 break-all font-mono">{c.domain || '—'}</code>
                      {c.domain && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 shrink-0"
                          aria-label="复制主域名"
                          onClick={() => copyField(c.domain!, '主域名')}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </dd>

                    {c.sans && c.sans.length > 0 && (
                      <>
                        <dt className="text-muted-foreground">SAN</dt>
                        <dd className="flex min-w-0 items-center gap-2">
                          <code className="min-w-0 break-all font-mono">{c.sans.join(', ')}</code>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 shrink-0"
                            aria-label="复制 SAN"
                            onClick={() => copyField(c.sans!.join(', '), 'SAN')}
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </Button>
                        </dd>
                      </>
                    )}

                    {c.sha && (
                      <>
                        <dt className="text-muted-foreground">指纹</dt>
                        <dd className="flex min-w-0 items-center gap-2">
                          <code className="min-w-0 break-all font-mono text-[11px]">
                            {c.sha}
                          </code>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 shrink-0"
                            aria-label="复制指纹"
                            onClick={() => copyField(c.sha!, '证书指纹')}
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </Button>
                        </dd>
                      </>
                    )}
                  </dl>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {c.source === 'acme' && (
                    <Button variant="outline" size="sm" onClick={() => renewCert(c)}>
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
            </Card>
          ))}
        </div>
      )}

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>新建 / 导入证书</SheetTitle>
            <SheetDescription>选择 ACME 签发、生成自签证书或粘贴已有 PEM</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-4">
            <Tabs value={mode} onValueChange={(v) => setMode(v as any)}>
              <TabsList className="w-full">
                <TabsTrigger value="acme" className="flex-1">ACME 签发</TabsTrigger>
                <TabsTrigger value="selfsigned" className="flex-1">自签证书</TabsTrigger>
                <TabsTrigger value="paste" className="flex-1">粘贴 PEM</TabsTrigger>
              </TabsList>

              <div className="mt-4 space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="ct-name">证书备注名</Label>
                  <Input id="ct-name" value={name} onChange={(e) => setName(e.target.value)} />
                </div>

                {(mode === 'acme' || mode === 'selfsigned') && (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="ct-domain">主域名</Label>
                      <Input
                        id="ct-domain"
                        value={domain}
                        onChange={(e) => setDomain(e.target.value)}
                        placeholder="example.com"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ct-sans">附加 SAN（每行或逗号分隔，可选）</Label>
                      <Textarea
                        id="ct-sans"
                        rows={3}
                        value={sans}
                        onChange={(e) => setSans(e.target.value)}
                      />
                    </div>
                  </>
                )}

                {mode === 'paste' && (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="ct-pem">证书链 PEM</Label>
                      <Textarea
                        id="ct-pem"
                        rows={5}
                        className="font-mono text-xs"
                        value={certPem}
                        onChange={(e) => setCertPem(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="ct-key">私钥 PEM</Label>
                      <Textarea
                        id="ct-key"
                        rows={5}
                        className="font-mono text-xs"
                        value={keyPem}
                        onChange={(e) => setKeyPem(e.target.value)}
                      />
                    </div>
                  </>
                )}
              </div>
            </Tabs>
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>
              取消
            </Button>
            <Button onClick={handleCreate} disabled={saving}>
              {saving ? '处理中…' : '确认创建'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={`确认删除证书「${deleteTarget?.name}」？`}
        description="若仍有 TLS 配置引用此证书，请先更换引用后再删除。"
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
