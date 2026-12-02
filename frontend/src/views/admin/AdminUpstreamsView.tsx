/**
 * [INPUT]: depends on react, Button/Card/Chip/Spinner from @heroui/react, ConfirmModal, SectionCard, apiGet/apiPost/apiPut/apiDelete, fmtBytes, appToast
 * [OUTPUT]: exports AdminUpstreamsView (/admin/upstreams) managing OCI and Cloudflare upstream credentials, balance queries, homepage visibility, and drag order
 * [POS]: admin vendor billing integration view paired with homepage AdminMonitor UpstreamBalanceCard
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Card, Chip, Spinner } from '@heroui/react'
import { GripVertical, RefreshCw, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiPost, apiPut } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { SectionCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { fmtBytes } from '@/utils/format'

type Provider = 'oci' | 'cloudflare'

interface ProviderView {
  provider: Provider
  configured: boolean
  tenancy_ocid?: string
  user_ocid?: string
  fingerprint?: string
  region?: string
  account_id?: string
  limit: number
  private_key_set?: boolean
  analytics_token_set?: boolean
}

interface Usage {
  configured: boolean
  success: boolean
  used: number
  limit: number
  remaining: number
  unit: string
  period: string
  source: string
  query_end?: string
  warning?: string
  overage_detected?: boolean
  updated_at?: string
  error?: string
}

function normalizeProviderOrder(raw: unknown): Provider[] {
  const values = Array.isArray(raw) ? raw : String(raw || '').split(',')
  const valid = values.filter((v): v is Provider => v === 'oci' || v === 'cloudflare')
  return [...new Set<Provider>([...valid, 'oci', 'cloudflare'])]
}

function fmtRequests(value?: number): string {
  return `${new Intl.NumberFormat('zh-CN').format(value || 0)} 次`
}

function fmtUpdated(value?: string): string {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '尚未更新'
}

function usagePercent(usage?: Usage): number {
  return usage?.limit ? Math.min(100, Math.max(0, Math.round((usage.used / usage.limit) * 1000) / 10)) : 0
}

function mergeProviderView(base: ProviderView, raw?: ProviderView): ProviderView {
  return raw ? { ...base, ...raw } : base
}

export function AdminUpstreamsView() {
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState<Record<Provider, boolean>>({ oci: false, cloudflare: false })
  const [refreshing, setRefreshing] = useState<Record<Provider, boolean>>({ oci: false, cloudflare: false })

  const [ociView, setOciView] = useState<ProviderView>({
    provider: 'oci',
    configured: false,
    limit: 10_000_000_000_000,
  })
  const [cfView, setCfView] = useState<ProviderView>({
    provider: 'cloudflare',
    configured: false,
    limit: 100_000,
  })
  const [usages, setUsages] = useState<Partial<Record<Provider, Usage>>>({})

  const [ociForm, setOciForm] = useState({
    tenancy_ocid: '',
    user_ocid: '',
    fingerprint: '',
    region: '',
    private_key: '',
    monthly_limit_bytes: 10_000_000_000_000,
  })
  const [cfForm, setCfForm] = useState({
    account_id: '',
    analytics_token: '',
    daily_request_limit: 100_000,
  })

  const [order, setOrder] = useState<Provider[]>(['oci', 'cloudflare'])
  const [draggingProvider, setDraggingProvider] = useState<Provider | null>(null)
  const [showOnHomepage, setShowOnHomepage] = useState(false)
  const [homepageSaving, setHomepageSaving] = useState(false)
  const [clearTarget, setClearTarget] = useState<Provider | null>(null)
  const [clearing, setClearing] = useState(false)

  const configuredRef = useRef({ oci: false, cloudflare: false })
  configuredRef.current = { oci: ociView.configured, cloudflare: cfView.configured }
  const limitsRef = useRef({ oci: 10_000_000_000_000, cloudflare: 100_000 })
  limitsRef.current = { oci: ociForm.monthly_limit_bytes, cloudflare: cfForm.daily_request_limit }

  const refreshUsage = useCallback(async (provider: Provider, quiet = false) => {
    setRefreshing((r) => ({ ...r, [provider]: true }))
    try {
      const res = await apiPost<Usage>(`/api/admin/upstreams/${provider}/refresh`, undefined, {
        timeoutMs: 30_000,
      })
      setUsages((u) => ({ ...u, [provider]: res }))
      if (!res?.success && !quiet) appToast.warning(res?.error || '官方接口未返回可用数据')
    } catch (err: any) {
      setUsages((u) => ({
        ...u,
        [provider]: {
          configured: true,
          success: false,
          used: 0,
          limit: provider === 'oci' ? limitsRef.current.oci : limitsRef.current.cloudflare,
          remaining: 0,
          unit: provider === 'oci' ? 'bytes' : 'requests',
          period: '',
          source: '',
          error: err?.message || '查询失败',
        },
      }))
      if (!quiet) appToast.error(err?.message || '查询失败')
    } finally {
      setRefreshing((r) => ({ ...r, [provider]: false }))
    }
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [views, settings] = await Promise.all([
        apiGet<ProviderView[]>('/api/admin/upstreams'),
        apiGet<Record<string, string>>('/api/admin/settings'),
      ])
      const nextOci: ProviderView = {
        provider: 'oci',
        configured: false,
        limit: 10_000_000_000_000,
        ...(views.find((v) => v.provider === 'oci') || {}),
      }
      const nextCf: ProviderView = {
        provider: 'cloudflare',
        configured: false,
        limit: 100_000,
        ...(views.find((v) => v.provider === 'cloudflare') || {}),
      }
      setOciView(nextOci)
      setCfView(nextCf)
      setOciForm({
        tenancy_ocid: nextOci.tenancy_ocid || '',
        user_ocid: nextOci.user_ocid || '',
        fingerprint: nextOci.fingerprint || '',
        region: nextOci.region || '',
        private_key: '',
        monthly_limit_bytes: nextOci.limit || 10_000_000_000_000,
      })
      setCfForm({
        account_id: nextCf.account_id || '',
        analytics_token: '',
        daily_request_limit: nextCf.limit || 100_000,
      })
      setOrder(normalizeProviderOrder(settings?.admin_upstream_balance_order))
      const anyConfigured = nextOci.configured || nextCf.configured
      const saved = settings?.admin_upstream_balance_visible
      setShowOnHomepage(saved === 'true' || (saved !== 'false' && anyConfigured))

      await Promise.all([
        nextOci.configured ? apiPost<Usage>('/api/admin/upstreams/oci/refresh', undefined, { timeoutMs: 30_000 }).then((r) => setUsages((u) => ({ ...u, oci: r }))).catch(() => {}) : Promise.resolve(),
        nextCf.configured ? apiPost<Usage>('/api/admin/upstreams/cloudflare/refresh', undefined, { timeoutMs: 30_000 }).then((r) => setUsages((u) => ({ ...u, cloudflare: r }))).catch(() => {}) : Promise.resolve(),
      ])
    } catch (err: any) {
      appToast.error(err?.message || '读取上游配置失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      if (configuredRef.current.oci) void refreshUsage('oci', true)
      if (configuredRef.current.cloudflare) void refreshUsage('cloudflare', true)
    }, 15 * 60 * 1000)

    const onVis = () => {
      if (document.visibilityState !== 'visible') return
      if (configuredRef.current.oci) void refreshUsage('oci', true)
      if (configuredRef.current.cloudflare) void refreshUsage('cloudflare', true)
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [refreshUsage])

  async function toggleHomepageVisible(value: boolean) {
    const prev = showOnHomepage
    setShowOnHomepage(value)
    setHomepageSaving(true)
    try {
      await apiPut('/api/admin/settings', { admin_upstream_balance_visible: String(value) })
      appToast.success(value ? '已在首页显示上游余额' : '已从首页隐藏上游余额')
    } catch (err: any) {
      setShowOnHomepage(prev)
      appToast.error(err?.message || '保存设置失败')
    } finally {
      setHomepageSaving(false)
    }
  }

  async function handleDrop(target: Provider) {
    if (!draggingProvider || draggingProvider === target) return
    const prev = [...order]
    const next = [...prev]
    const fromIdx = next.indexOf(draggingProvider)
    const toIdx = next.indexOf(target)
    if (fromIdx < 0 || toIdx < 0) return
    ;[next[fromIdx], next[toIdx]] = [next[toIdx], next[fromIdx]]
    setOrder(next)
    setDraggingProvider(null)
    try {
      await apiPut('/api/admin/settings', { admin_upstream_balance_order: next.join(',') })
    } catch (err: any) {
      setOrder(prev)
      appToast.error(err?.message || '保存顺序失败')
    }
  }

  async function saveOCI() {
    setSaving((s) => ({ ...s, oci: true }))
    try {
      const view = await apiPut<ProviderView>('/api/admin/upstreams/oci', ociForm)
      setOciView(mergeProviderView({ provider: 'oci', configured: false, limit: 10_000_000_000_000 }, view))
      setOciForm((f) => ({ ...f, private_key: '' }))
      appToast.success('OCI 上游配置已保存')
      await refreshUsage('oci', true)
    } catch (err: any) {
      appToast.error(err?.message || '保存 OCI 配置失败')
    } finally {
      setSaving((s) => ({ ...s, oci: false }))
    }
  }

  async function saveCloudflare() {
    setSaving((s) => ({ ...s, cloudflare: true }))
    try {
      const view = await apiPut<ProviderView>('/api/admin/upstreams/cloudflare', cfForm)
      setCfView(mergeProviderView({ provider: 'cloudflare', configured: false, limit: 100_000 }, view))
      setCfForm((f) => ({ ...f, analytics_token: '' }))
      appToast.success('Cloudflare 上游配置已保存')
      await refreshUsage('cloudflare', true)
    } catch (err: any) {
      appToast.error(err?.message || '保存 Cloudflare 配置失败')
    } finally {
      setSaving((s) => ({ ...s, cloudflare: false }))
    }
  }

  async function executeClear() {
    if (!clearTarget) return
    const label = clearTarget === 'oci' ? 'OCI' : 'Cloudflare'
    setClearing(true)
    try {
      await apiDelete(`/api/admin/upstreams/${clearTarget}`)
      setUsages((u) => {
        const next = { ...u }
        delete next[clearTarget]
        return next
      })
      if (clearTarget === 'oci') {
        setOciView({ provider: 'oci', configured: false, limit: 10_000_000_000_000 })
        setOciForm({
          tenancy_ocid: '',
          user_ocid: '',
          fingerprint: '',
          region: '',
          private_key: '',
          monthly_limit_bytes: 10_000_000_000_000,
        })
      } else {
        setCfView({ provider: 'cloudflare', configured: false, limit: 100_000 })
        setCfForm({ account_id: '', analytics_token: '', daily_request_limit: 100_000 })
      }
      setClearTarget(null)
      appToast.success(`${label} 上游配置已清除`)
    } catch (err: any) {
      appToast.error(err?.message || '清除失败')
    } finally {
      setClearing(false)
    }
  }

  const ociUsage = usages.oci
  const cfUsage = usages.cloudflare

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">上游管理</h1>
          <p className="mt-1 text-xs text-muted">
            直接保存供应商账户凭据并查询官方用量；不经由节点、EdgeTunnel 或第三方中转。
          </p>
        </div>
        <Button size="sm" variant="secondary" isPending={loading} onPress={() => void load()}>
          <RefreshCw className="h-3.5 w-3.5" />
          刷新配置与余额
        </Button>
      </div>

      <Card className="rounded-2xl border border-border bg-surface px-4 py-3 shadow-surface">
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-foreground">首页显示上游余额</div>
            <p className="mt-0.5 text-[11px] text-muted">
              未配置时默认关闭；配置任一上游后默认打开。打开后仅管理员首页显示，不影响公开状态页。
            </p>
          </div>
          <input
            type="checkbox"
            checked={showOnHomepage}
            disabled={homepageSaving}
            onChange={(e) => void toggleHomepageVisible(e.target.checked)}
            aria-label="首页显示上游余额"
            className="h-4 w-4 shrink-0 cursor-pointer rounded border-field-border accent-[var(--accent)]"
          />
        </div>
      </Card>

      <div className="rounded-2xl border border-accent/25 bg-accent/10 px-4 py-3 text-xs leading-relaxed text-foreground">
        OCI 直接查询 <strong>Usage API</strong> 当月已返回的出站用量，配置额度默认 10 TB/月，实际免费额度和计量范围需按账户合同核验。
        查询时间不代表官方数据已完整入账；参考余额不包含尚未返回的用量，不使用网卡流量或 EdgeTunnel 估算值替代。
      </div>

      {loading && !ociView.configured && !cfView.configured ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {order.map((provider) => {
            if (provider === 'oci') {
              return (
                <div
                  key="oci"
                  draggable
                  onDragStart={() => setDraggingProvider('oci')}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => void handleDrop('oci')}
                  onDragEnd={() => setDraggingProvider(null)}
                  className="h-full"
                >
                  <SectionCard
                    className="h-full"
                    bodyClassName="flex flex-col p-4"
                    title={
                      <span className="inline-flex items-center gap-1.5">
                        <GripVertical className="h-3.5 w-3.5 cursor-grab text-muted" />
                        Oracle Cloud Infrastructure
                      </span>
                    }
                    extra={
                      <Chip size="sm" variant="soft" color={ociView.configured ? 'success' : 'default'}>
                        {ociView.configured ? '已配置' : '未配置'}
                      </Chip>
                    }
                  >
                    <div className="mb-4 rounded-2xl border border-separator bg-surface-secondary/65 p-3.5">
                      {ociUsage?.success ? (
                        <>
                          <div className="text-[11px] text-muted">{ociUsage.period}账户余额</div>
                          <div className="mt-1 text-2xl font-bold text-foreground tabular-nums">
                            {fmtBytes(ociUsage.remaining)}
                          </div>
                          <div className="mt-1 mb-2 text-xs text-muted tabular-nums">
                            账号总额 {fmtBytes(ociUsage.limit)} − 官方已用 {fmtBytes(ociUsage.used)}
                            {ociUsage.overage_detected ? ' · 已识别超额层级' : ''}
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-tertiary">
                            <div
                              className="h-full rounded-full bg-success"
                              style={{ width: `${usagePercent(ociUsage)}%` }}
                            />
                          </div>
                          <div className="mt-2 text-[11px] text-muted">
                            {ociUsage.source} · 查询区间结束 {fmtUpdated(ociUsage.query_end)} · 查询于{' '}
                            {fmtUpdated(ociUsage.updated_at)}
                          </div>
                          {ociUsage.warning ? (
                            <p className="mt-2 text-[11px] text-warning">{ociUsage.warning}</p>
                          ) : null}
                        </>
                      ) : (
                        <>
                          <div className="text-[11px] text-muted">OCI 官方账户用量</div>
                          <div className="my-2 text-sm text-foreground">
                            {ociUsage?.error || '保存配置后即可查询'}
                          </div>
                          <div className="text-[11px] text-muted">数据源：OCI Usage API</div>
                        </>
                      )}
                    </div>

                    <div className="flex flex-1 flex-col gap-2.5 text-xs">
                      <div>
                        <label className="mb-1 block font-medium text-muted">Tenancy OCID</label>
                        <input
                          type="text"
                          autoComplete="off"
                          value={ociForm.tenancy_ocid}
                          onChange={(e) => setOciForm((f) => ({ ...f, tenancy_ocid: e.target.value }))}
                          placeholder="ocid1.tenancy..."
                          className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 font-mono text-xs text-field-foreground outline-none focus:border-accent"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-medium text-muted">User OCID</label>
                        <input
                          type="text"
                          autoComplete="off"
                          value={ociForm.user_ocid}
                          onChange={(e) => setOciForm((f) => ({ ...f, user_ocid: e.target.value }))}
                          placeholder="ocid1.user..."
                          className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 font-mono text-xs text-field-foreground outline-none focus:border-accent"
                        />
                      </div>
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block font-medium text-muted">API Key 指纹</label>
                          <input
                            type="text"
                            autoComplete="off"
                            value={ociForm.fingerprint}
                            onChange={(e) => setOciForm((f) => ({ ...f, fingerprint: e.target.value }))}
                            placeholder="aa:bb:cc..."
                            className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 font-mono text-xs text-field-foreground outline-none focus:border-accent"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block font-medium text-muted">区域</label>
                          <input
                            type="text"
                            value={ociForm.region}
                            onChange={(e) => setOciForm((f) => ({ ...f, region: e.target.value }))}
                            placeholder="ap-tokyo-1"
                            className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="mb-1 block font-medium text-muted">API 私钥</label>
                        <textarea
                          rows={3}
                          value={ociForm.private_key}
                          onChange={(e) => setOciForm((f) => ({ ...f, private_key: e.target.value }))}
                          placeholder="粘贴 RSA PKCS#1 或 PKCS#8 PEM 私钥；留空保留当前私钥"
                          className="w-full rounded-xl border border-field-border bg-field-background p-2.5 font-mono text-xs text-field-foreground outline-none focus:border-accent"
                        />
                        <p className="mt-1 text-[11px] text-muted">
                          {ociView.private_key_set ? '当前私钥已加密保存。' : '尚未保存私钥。'}
                        </p>
                      </div>
                      <div>
                        <label className="mb-1 block font-medium text-muted">月度上限（字节）</label>
                        <input
                          type="number"
                          min={1}
                          value={ociForm.monthly_limit_bytes}
                          onChange={(e) =>
                            setOciForm((f) => ({ ...f, monthly_limit_bytes: Number(e.target.value) || 0 }))
                          }
                          className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                        />
                        <p className="mt-1 text-[11px] text-muted">
                          当前：{fmtBytes(ociForm.monthly_limit_bytes)}。配置默认 10 TB/月（十进制）。
                        </p>
                      </div>

                      <div className="mt-auto flex flex-wrap gap-2 pt-3">
                        <Button size="sm" variant="primary" isPending={saving.oci} onPress={() => void saveOCI()}>
                          保存 OCI 配置
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          isDisabled={!ociView.configured}
                          isPending={refreshing.oci}
                          onPress={() => void refreshUsage('oci')}
                        >
                          查询余额
                        </Button>
                        {ociView.configured ? (
                          <Button
                            size="sm"
                            variant="danger-soft"
                            className="ml-auto"
                            onPress={() => setClearTarget('oci')}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            清除
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </SectionCard>
                </div>
              )
            }

            return (
              <div
                key="cloudflare"
                draggable
                onDragStart={() => setDraggingProvider('cloudflare')}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => void handleDrop('cloudflare')}
                onDragEnd={() => setDraggingProvider(null)}
                className="h-full"
              >
                <SectionCard
                  className="h-full"
                  bodyClassName="flex flex-col p-4"
                  title={
                    <span className="inline-flex items-center gap-1.5">
                      <GripVertical className="h-3.5 w-3.5 cursor-grab text-muted" />
                      Cloudflare
                    </span>
                  }
                  extra={
                    <Chip size="sm" variant="soft" color={cfView.configured ? 'success' : 'default'}>
                      {cfView.configured ? '已配置' : '未配置'}
                    </Chip>
                  }
                >
                  <div className="mb-4 rounded-2xl border border-separator bg-surface-secondary/65 p-3.5">
                    {cfUsage?.success ? (
                      <>
                        <div className="text-[11px] text-muted">{cfUsage.period}请求余额</div>
                        <div className="mt-1 text-2xl font-bold text-foreground tabular-nums">
                          {fmtRequests(cfUsage.remaining)}
                        </div>
                        <div className="mt-1 mb-2 text-xs text-muted tabular-nums">
                          已用 {fmtRequests(cfUsage.used)} / 上限 {fmtRequests(cfUsage.limit)}
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-tertiary">
                          <div
                            className="h-full rounded-full bg-success"
                            style={{ width: `${usagePercent(cfUsage)}%` }}
                          />
                        </div>
                        <div className="mt-2 text-[11px] text-muted">
                          {cfUsage.source} · {fmtUpdated(cfUsage.updated_at)}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="text-[11px] text-muted">Cloudflare 官方账户用量</div>
                        <div className="my-2 text-sm text-foreground">
                          {cfUsage?.error || '保存配置后即可查询'}
                        </div>
                        <div className="text-[11px] text-muted">数据源：Cloudflare Analytics GraphQL</div>
                      </>
                    )}
                  </div>

                  <div className="flex flex-1 flex-col gap-2.5 text-xs">
                    <div>
                      <label className="mb-1 block font-medium text-muted">Account ID</label>
                      <input
                        type="text"
                        autoComplete="off"
                        value={cfForm.account_id}
                        onChange={(e) => setCfForm((f) => ({ ...f, account_id: e.target.value }))}
                        placeholder="Cloudflare 账户 ID"
                        className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 font-mono text-xs text-field-foreground outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-muted">Analytics Token</label>
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={cfForm.analytics_token}
                        onChange={(e) => setCfForm((f) => ({ ...f, analytics_token: e.target.value }))}
                        placeholder="留空保留当前 Token"
                        className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 font-mono text-xs text-field-foreground outline-none focus:border-accent"
                      />
                      <p className="mt-1 text-[11px] text-muted">
                        {cfView.analytics_token_set ? '当前 Token 已加密保存。' : '尚未保存 Token。'}
                      </p>
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-muted">每日请求上限</label>
                      <input
                        type="number"
                        min={1}
                        value={cfForm.daily_request_limit}
                        onChange={(e) =>
                          setCfForm((f) => ({ ...f, daily_request_limit: Number(e.target.value) || 0 }))
                        }
                        className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                      />
                      <p className="mt-1 text-[11px] text-muted">
                        当前：{fmtRequests(cfForm.daily_request_limit)}。默认 100,000 次/日；只用于计算余额。
                      </p>
                    </div>

                    <div className="mt-auto flex flex-wrap gap-2 pt-3">
                      <Button
                        size="sm"
                        variant="primary"
                        isPending={saving.cloudflare}
                        onPress={() => void saveCloudflare()}
                      >
                        保存 Cloudflare 配置
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        isDisabled={!cfView.configured}
                        isPending={refreshing.cloudflare}
                        onPress={() => void refreshUsage('cloudflare')}
                      >
                        查询余额
                      </Button>
                      {cfView.configured ? (
                        <Button
                          size="sm"
                          variant="danger-soft"
                          className="ml-auto"
                          onPress={() => setClearTarget('cloudflare')}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          清除
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </SectionCard>
              </div>
            )
          })}
        </div>
      )}

      <SectionCard title="供应商权限与口径">
        <div className="grid grid-cols-1 gap-4 text-xs leading-relaxed text-muted md:grid-cols-2">
          <div>
            <strong className="mb-1 block text-foreground">OCI</strong>
            在 OCI Console 的用户 API Key 中上传对应公钥。此页仅请求该 tenancy 的 Usage API，按当前 UTC 月筛选数据传输 / 出站 / egress 条目。
          </div>
          <div>
            <strong className="mb-1 block text-foreground">Cloudflare</strong>
            新建专用 API Token 并授予 Account Analytics Read。不要填写 ACME/DNS Token；请求数为账户级 Pages Functions + Workers 总和。
          </div>
        </div>
      </SectionCard>

      <ConfirmModal
        open={clearTarget !== null}
        onOpenChange={(v) => !v && setClearTarget(null)}
        title={`清除 ${clearTarget === 'oci' ? 'OCI' : 'Cloudflare'} 上游配置`}
        description={`会删除已加密保存的 ${clearTarget === 'oci' ? 'OCI' : 'Cloudflare'} 凭据与上限，无法恢复。确定继续？`}
        confirmText="清除"
        tone="danger"
        loading={clearing}
        onConfirm={executeClear}
      />
    </div>
  )
}
