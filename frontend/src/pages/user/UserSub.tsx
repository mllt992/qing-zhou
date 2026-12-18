import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import QRCode from 'qrcode'
import {
  Activity,
  Check,
  Copy,
  Eye,
  EyeOff,
  GitBranch,
  QrCode,
  RefreshCw,
  RotateCcw,
} from 'lucide-react'
import { apiGet, apiPost, apiPut } from '@/api'
import { copyText } from '@/utils/clipboard'
import { formatBytes, formatDate } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface UserPlan {
  id: number
  package_name: string
  status: string
  traffic_used: number
  traffic_limit: number
  expires_at: number
  next_reset_at?: number
  auto_renew?: boolean
  is_traffic_pack?: boolean
}

interface SubInfo {
  sub_url?: string
  clash_url?: string
  singbox_url?: string
  token?: string
  links?: Array<{ name: string; uri: string; protocol?: string }>
}

interface ProxyAccount {
  username?: string
  password?: string
  uuid?: string
}

interface UserNode {
  id: number
  name: string
  protocol?: string
  region?: string
  enabled: boolean
  uri?: string
  config?: string
  latency_ms?: number | null
}

export function UserSub() {
  const toast = useToast()
  const navigate = useNavigate()

  const [plans, setPlans] = useState<UserPlan[]>([])
  const [sub, setSub] = useState<SubInfo | null>(null)
  const [proxyAcc, setProxyAcc] = useState<ProxyAccount | null>(null)
  const [nodes, setNodes] = useState<UserNode[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [qrUrl, setQrUrl] = useState('')
  const [qrDataUrl, setQrDataUrl] = useState('')
  const [resetSubOpen, setResetSubOpen] = useState(false)
  const [pinging, setPinging] = useState(false)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [pRes, sRes, aRes, nRes] = await Promise.allSettled([
        apiGet<UserPlan[] | { plans?: UserPlan[] }>('/api/user/plans'),
        apiGet<SubInfo>('/api/user/subscription'),
        apiGet<ProxyAccount>('/api/user/proxy-account'),
        apiGet<UserNode[] | { nodes?: UserNode[] }>('/api/user/nodes'),
      ])
      if (pRes.status === 'fulfilled' && pRes.value) {
        setPlans(Array.isArray(pRes.value) ? pRes.value : pRes.value.plans || [])
      }
      if (sRes.status === 'fulfilled') setSub(sRes.value || null)
      if (aRes.status === 'fulfilled') setProxyAcc(aRes.value || null)
      if (nRes.status === 'fulfilled' && nRes.value) {
        setNodes(Array.isArray(nRes.value) ? nRes.value : nRes.value.nodes || [])
      }
    } catch (e: any) {
      setError(e?.message || '加载订阅信息失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const doCopy = async (text: string, label: string) => {
    if (!text) return
    await copyText(text)
    toast.success(`已复制${label}`)
  }

  const openQr = async (url: string) => {
    if (!url) return
    setQrUrl(url)
    try {
      const img = await QRCode.toDataURL(url, { width: 240, margin: 2 })
      setQrDataUrl(img)
    } catch {
      toast.error('生成二维码失败')
    }
  }

  const toggleAutoRenew = async (plan: UserPlan, next: boolean) => {
    try {
      await apiPut(`/api/user/plans/${plan.id}/auto-renew`, { auto_renew: next })
      setPlans((prev) => prev.map((p) => (p.id === plan.id ? { ...p, auto_renew: next } : p)))
      toast.success(next ? '已开启自动续费' : '已关闭自动续费')
    } catch (e: any) {
      toast.error(e?.message || '更新自动续费失败')
    }
  }

  const handleResetSub = async () => {
    try {
      await apiPost('/api/user/reset-sub')
      toast.success('订阅地址已重置')
      setResetSubOpen(false)
      load()
    } catch (e: any) {
      toast.error(e?.message || '重置失败')
    }
  }

  const toggleNode = async (node: UserNode) => {
    try {
      await apiPost('/api/user/nodes/toggle', { node_id: node.id, enabled: !node.enabled })
      setNodes((prev) => prev.map((n) => (n.id === node.id ? { ...n, enabled: !n.enabled } : n)))
    } catch (e: any) {
      toast.error(e?.message || '切换节点失败')
    }
  }

  const bulkToggleNodes = async (enableAll: boolean) => {
    try {
      await apiPost(enableAll ? '/api/user/nodes/enable-all' : '/api/user/nodes/disable-all')
      setNodes((prev) => prev.map((n) => ({ ...n, enabled: enableAll })))
      toast.success(enableAll ? '已启用全部节点' : '已停用全部节点')
    } catch (e: any) {
      toast.error(e?.message || '批量操作失败')
    }
  }

  const pingNodes = async () => {
    setPinging(true)
    try {
      const res = await apiGet<Record<string, number> | Array<{ id: number; latency_ms: number }>>(
        '/api/user/nodes/ping',
      )
      if (Array.isArray(res)) {
        const map = new Map(res.map((r) => [r.id, r.latency_ms]))
        setNodes((prev) => prev.map((n) => ({ ...n, latency_ms: map.get(n.id) ?? n.latency_ms })))
      } else if (res && typeof res === 'object') {
        setNodes((prev) =>
          prev.map((n) => ({ ...n, latency_ms: res[String(n.id)] ?? n.latency_ms })),
        )
      }
      toast.success('节点探测完成')
    } catch (e: any) {
      toast.error(e?.message || '探测失败')
    } finally {
      setPinging(false)
    }
  }

  if (loading && !sub && plans.length === 0) return <LoadingState text="加载订阅与节点…" />
  if (error && !sub) return <ErrorState message={error} onRetry={load} />

  const baseSubUrl = sub?.sub_url || (sub?.token ? `${window.location.origin}/sub/${sub.token}` : '')

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">订阅与节点</h1>
          <p className="text-xs text-muted-foreground">管理有效套餐、订阅地址、通用凭据与节点列表</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => navigate('/routing')}>
            <GitBranch className="h-3.5 w-3.5" /> 分流规则
          </Button>
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </Button>
        </div>
      </div>

      {/* 套餐卡片（自适应网格，最终到期与下次重置分开显示，续费用标准 Switch） */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-semibold">我的套餐</h2>
        {plans.length === 0 ? (
          <EmptyState
            title="暂无有效套餐"
            description="前往积分商城开通套餐后，即可获取订阅地址与节点。"
            action={
              <Button size="sm" onClick={() => navigate('/shop')}>
                前往积分商城
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {plans.map((p) => {
              const pct =
                p.traffic_limit > 0
                  ? Math.min(100, Math.round((p.traffic_used / p.traffic_limit) * 100))
                  : 0
              return (
                <Card key={p.id} className="flex flex-col justify-between p-4">
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold">{p.package_name}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                          已用 {formatBytes(p.traffic_used)} /{' '}
                          {p.traffic_limit > 0 ? formatBytes(p.traffic_limit) : '不限'}
                        </div>
                      </div>
                      <Badge variant={p.status === 'active' ? 'ok' : 'warn'}>
                        {p.status === 'active' ? '生效中' : p.status}
                      </Badge>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                    </div>
                    <dl className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <dt className="text-muted-foreground">最终到期</dt>
                        <dd className="font-medium tabular-nums">
                          {p.expires_at ? formatDate(p.expires_at) : '长期'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">下次重置</dt>
                        <dd className="font-medium tabular-nums">
                          {p.next_reset_at ? formatDate(p.next_reset_at) : '—'}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {!p.is_traffic_pack && (
                    <div className="mt-3 flex items-center justify-between border-t border-border pt-3 text-xs">
                      <span className="text-muted-foreground">到期自动续费</span>
                      <Switch
                        checked={Boolean(p.auto_renew)}
                        onCheckedChange={(v) => toggleAutoRenew(p, v)}
                        aria-label={`${p.package_name} 自动续费`}
                      />
                    </div>
                  )}
                </Card>
              )
            })}
          </div>
        )}
      </section>

      {/* 订阅地址 + 通用凭据（账号/密码分别复制，密码默认遮住） */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle>订阅地址</CardTitle>
            <CardDescription>复制通用订阅链接或按客户端格式导入</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {baseSubUrl ? (
              <>
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-xs">
                  <code className="min-w-0 flex-1 break-all">{baseSubUrl}</code>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => doCopy(baseSubUrl, '通用订阅地址')}
                  >
                    <Copy className="h-3.5 w-3.5" /> 复制
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => openQr(baseSubUrl)}>
                    <QrCode className="h-3.5 w-3.5" /> 二维码
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      doCopy(sub?.clash_url || `${baseSubUrl}?client=clash`, 'Clash 订阅')
                    }
                  >
                    复制 Clash
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      doCopy(sub?.singbox_url || `${baseSubUrl}?client=singbox`, 'sing-box 订阅')
                    }
                  >
                    复制 sing-box
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="ml-auto"
                    onClick={() => setResetSubOpen(true)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> 重置订阅地址
                  </Button>
                </div>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">暂无可用订阅地址，请先开通套餐。</p>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>通用代理凭据</CardTitle>
            <CardDescription>账号与密码分别复制，密码默认遮蔽</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
              <div className="min-w-0">
                <div className="text-[11px] text-muted-foreground">账号 / UUID</div>
                <code className="block truncate font-medium">
                  {proxyAcc?.username || proxyAcc?.uuid || '—'}
                </code>
              </div>
              <Button
                variant="outline"
                size="icon"
                aria-label="复制通用账号"
                title="复制账号"
                disabled={!proxyAcc?.username && !proxyAcc?.uuid}
                onClick={() => doCopy(proxyAcc?.username || proxyAcc?.uuid || '', '通用账号')}
              >
                <Copy className="h-3.5 w-3.5" />
              </Button>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
              <div className="min-w-0">
                <div className="text-[11px] text-muted-foreground">密码</div>
                <code className="block truncate font-medium">
                  {proxyAcc?.password
                    ? showPass
                      ? proxyAcc.password
                      : '••••••••••••'
                    : '—'}
                </code>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={showPass ? '隐藏密码' : '显示密码'}
                  title={showPass ? '隐藏密码' : '显示密码'}
                  disabled={!proxyAcc?.password}
                  onClick={() => setShowPass((v) => !v)}
                >
                  {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="复制通用密码"
                  title="复制密码"
                  disabled={!proxyAcc?.password}
                  onClick={() => doCopy(proxyAcc?.password || '', '通用密码')}
                >
                  <Copy className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 节点列表（具体节点一键复制完整配置） */}
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <div>
            <CardTitle>可用节点 ({nodes.length})</CardTitle>
            <CardDescription>开启或关闭节点将同步反映到您的订阅输出</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={pingNodes} disabled={pinging}>
              <Activity className="h-3.5 w-3.5" /> {pinging ? '探测中…' : '测延迟'}
            </Button>
            <Button variant="outline" size="sm" onClick={() => bulkToggleNodes(true)}>
              全部启用
            </Button>
            <Button variant="outline" size="sm" onClick={() => bulkToggleNodes(false)}>
              全部停用
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {nodes.length === 0 ? (
            <EmptyState title="暂无可用节点" description="当前套餐暂无分配节点或节点尚未发布。" />
          ) : (
            <div className="divide-y divide-border">
              {nodes.map((n) => (
                <div
                  key={n.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Switch
                      checked={n.enabled}
                      onCheckedChange={() => toggleNode(n)}
                      aria-label={`启用节点 ${n.name}`}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-medium">{n.name}</span>
                        {n.protocol && <Badge variant="outline">{n.protocol}</Badge>}
                        {n.region && (
                          <span className="text-xs text-muted-foreground">{n.region}</span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {typeof n.latency_ms === 'number' && (
                      <Badge variant={n.latency_ms < 180 ? 'ok' : n.latency_ms < 400 ? 'warn' : 'danger'}>
                        {n.latency_ms} ms
                      </Badge>
                    )}
                    {(n.uri || n.config) && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => doCopy(n.uri || n.config || '', `${n.name} 完整配置`)}
                      >
                        <Copy className="h-3.5 w-3.5" /> 复制配置
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!qrUrl} onOpenChange={(o) => !o && setQrUrl('')}>
        <DialogContent className="max-w-xs text-center">
          <DialogHeader>
            <DialogTitle>订阅二维码</DialogTitle>
            <DialogDescription>使用客户端扫码导入订阅</DialogDescription>
          </DialogHeader>
          {qrDataUrl && (
            <img
              src={qrDataUrl}
              alt="订阅二维码"
              className="mx-auto rounded-lg border border-border bg-white p-2"
            />
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={resetSubOpen}
        onOpenChange={setResetSubOpen}
        title="确认重置订阅地址？"
        description="重置后旧订阅链接立即失效，需要在所有客户端中重新导入新地址。"
        confirmText="确认重置"
        destructive
        onConfirm={handleResetSub}
      />
    </div>
  )
}
