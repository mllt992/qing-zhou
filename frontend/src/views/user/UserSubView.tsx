/**
 * [INPUT]: depends on react, react-router-dom, qrcode, Button from @heroui/react, ConfirmModal, BentoMetricCard, SectionCard, apiGet/apiList/apiPost, SubPlansSection/SubProxiesSection/SubNodesSection
 * [OUTPUT]: exports UserSubView (/sub) component
 * [POS]: central subscription URL, routing profile, QR code, plan timeline, HTTP/SOCKS5 proxies, and node toggle page
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@heroui/react'
import { Copy, Gauge, Link2, QrCode, RefreshCw, ShieldAlert, ShoppingBag } from 'lucide-react'
import QRCode from 'qrcode'
import { apiGet, apiList, apiPost } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { BentoMetricCard, SectionCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { copyText } from '@/utils/clipboard'
import { SubNodesSection } from './sub/SubNodesSection'
import { SubPlansSection } from './sub/SubPlansSection'
import { SubProxiesSection } from './sub/SubProxiesSection'

export function UserSubView() {
  const navigate = useNavigate()
  const [sub, setSub] = useState<any>({})
  const [plans, setPlans] = useState<any[]>([])
  const [proxies, setProxies] = useState<any[]>([])
  const [acct, setAcct] = useState<any | null>(null)
  const [nodes, setNodes] = useState<any[]>([])
  const [loadingNodes, setLoadingNodes] = useState(false)

  const [routingProfile, setRoutingProfile] = useState<'cn_direct' | 'proxy_all'>('cn_direct')
  const [showQr, setShowQr] = useState(false)
  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null)

  const [confirmMode, setConfirmMode] = useState<'sub' | 'creds' | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)

  const loadProxies = useCallback(async () => {
    const list = await apiList('/api/user/proxies').catch(() => [])
    setProxies(list)
    try {
      const a = await apiGet('/api/user/proxy-account')
      setAcct(a)
    } catch {
      setAcct(null)
    }
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        setSub((await apiGet('/api/user/subscription')) || {})
      } catch (err: any) {
        appToast.error(`订阅信息加载失败：${err?.message || '请稍后重试'}`)
      }
      apiList('/api/user/plans').then(setPlans).catch(() => {})
      void loadProxies()
      setLoadingNodes(true)
      apiList('/api/user/nodes')
        .then(setNodes)
        .catch(() => {})
        .finally(() => setLoadingNodes(false))
    })()
  }, [loadProxies])

  const routedSubscriptionURL = useCallback(
    (format?: 'clash' | 'singbox' | 'surge'): string => {
      const base = sub?.url
      if (!base) return ''
      try {
        const u = new URL(base, window.location.origin)
        u.searchParams.set('profile', routingProfile === 'cn_direct' ? 'cn-direct' : 'proxy-all')
        if (format) u.searchParams.set('format', format)
        return u.toString()
      } catch {
        return ''
      }
    },
    [sub?.url, routingProfile],
  )

  const selectedSubscriptionURL = useMemo(() => routedSubscriptionURL(), [routedSubscriptionURL])
  const selectedFormats = useMemo(
    () => ({
      clash: routedSubscriptionURL('clash'),
      singbox: routedSubscriptionURL('singbox'),
      surge: routedSubscriptionURL('surge'),
    }),
    [routedSubscriptionURL],
  )
  const base64SubscriptionURL = sub?.formats?.base64 || sub?.formats?.default || ''
  const credsResetEnabled = sub?.creds_reset_enabled === true

  useEffect(() => {
    if (showQr && selectedSubscriptionURL && qrCanvasRef.current) {
      QRCode.toCanvas(qrCanvasRef.current, selectedSubscriptionURL, { width: 180, margin: 2 }, (err) => {
        if (err) console.error('QR error:', err)
      })
    }
  }, [showQr, selectedSubscriptionURL])

  async function handleCopy(text: string) {
    if (!text) {
      appToast.warning('暂无链接')
      return
    }
    if (await copyText(text)) appToast.success('已复制')
    else appToast.error('复制失败，请手动选择并复制')
  }

  async function executeReset() {
    setConfirmBusy(true)
    try {
      if (confirmMode === 'sub') {
        await apiPost('/api/user/reset-sub')
        setSub((await apiGet('/api/user/subscription')) || {})
        appToast.success('订阅地址已更换')
      } else if (confirmMode === 'creds') {
        const r: any = await apiPost('/api/user/reset-node-creds')
        setSub((await apiGet('/api/user/subscription')) || {})
        apiList('/api/user/nodes').then(setNodes).catch(() => {})
        void loadProxies().catch(() => {})
        const secs = Number(r?.applies_in_seconds) || 60
        appToast.success(`节点凭据已重置，约 ${secs} 秒后在各节点生效，请重新导入订阅`)
      }
      setConfirmMode(null)
    } catch (err: any) {
      appToast.error(err?.message || '操作失败')
    } finally {
      setConfirmBusy(false)
    }
  }

  const activePlanCount = plans.filter((p) => p.status === 'active').length
  const queuedPlanCount = plans.filter((p) => p.status === 'queued').length
  const enabledNodeCount = nodes.filter((n) => !n.disabled).length
  const disabledNodeCount = nodes.filter((n) => n.disabled).length

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">订阅管理</h1>
          <p className="mt-1 text-xs text-muted">订阅链接、导入格式与节点开关，都在这里管理</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onPress={() => navigate('/dashboard')}>
            <Gauge className="h-3.5 w-3.5" />
            控制台
          </Button>
          <Button size="sm" variant="secondary" onPress={() => navigate('/orders')}>
            订单记录
          </Button>
          <Button size="sm" variant="primary" onPress={() => navigate('/shop')}>
            <ShoppingBag className="h-3.5 w-3.5" />
            去商城
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <BentoMetricCard
          label="生效套餐"
          value={String(activePlanCount)}
          sub={`排队 ${queuedPlanCount} 份`}
        />
        <BentoMetricCard
          label="可用节点"
          value={`${enabledNodeCount} / ${nodes.length}`}
          sub={`禁用 ${disabledNodeCount} 个`}
        />
        <BentoMetricCard label="代理入口" value={String(proxies.length)} sub="HTTP / SOCKS5 / HTTPS" />
        <BentoMetricCard
          label="订阅状态"
          value={sub?.url ? '已就绪' : '未生成'}
          sub={sub?.url ? '支持 4 种导入格式' : '购买或分配套餐后生成'}
          badgeTone={sub?.url ? 'success' : 'neutral'}
          badge={sub?.url ? '活跃' : '待分配'}
        />
      </div>

      <SectionCard title="订阅链接" subtitle="复制后导入客户端，地址包含访问凭据，请勿公开分享">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-medium text-muted">原生配置代理范围</span>
            <select
              aria-label="原生配置代理范围"
              value={routingProfile}
              onChange={(e) => setRoutingProfile(e.target.value as 'cn_direct' | 'proxy_all')}
              className="h-8 rounded-xl border border-field-border bg-field-background px-2.5 text-xs text-field-foreground outline-none focus:border-accent"
            >
              <option value="cn_direct">智能分流（推荐）</option>
              <option value="proxy_all">全部代理</option>
            </select>
            <span className="text-[11px] text-muted">
              {routingProfile === 'cn_direct'
                ? 'AI 走代理，中国大陆直连，其余公网走代理；Clash / sing-box 同步使用国内解析，Surge 遵循系统 DNS。'
                : 'AI 和所有公网流量都走代理，仅局域网保持直连。'}
            </span>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              readOnly
              value={selectedSubscriptionURL}
              placeholder="暂无订阅"
              className="h-9 min-w-0 flex-1 rounded-xl border border-field-border bg-field-background px-3 font-mono text-xs text-field-foreground outline-none"
            />
            <Button size="sm" variant="primary" className="h-9 shrink-0" onPress={() => void handleCopy(selectedSubscriptionURL)}>
              <Copy className="h-3.5 w-3.5" />
              复制
            </Button>
          </div>
          <p className="text-[11px] text-muted">
            作用于下方 Clash / sing-box / Surge 配置；只影响这次复制并重新导入的链接，已在使用的订阅不会改变。
          </p>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="w-16 text-xs text-muted">分流配置</span>
            <Button size="sm" variant="secondary" className="h-8" onPress={() => void handleCopy(selectedFormats.clash)}>
              Clash
            </Button>
            <Button size="sm" variant="secondary" className="h-8" onPress={() => void handleCopy(selectedFormats.singbox)}>
              sing-box
            </Button>
            <Button size="sm" variant="secondary" className="h-8" onPress={() => void handleCopy(selectedFormats.surge)}>
              Surge
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="w-16 text-xs text-muted">仅节点</span>
            <span title="通用格式只包含节点，代理范围由客户端本地规则决定">
              <Button
                size="sm"
                variant="secondary"
                className="h-8"
                onPress={() => void handleCopy(base64SubscriptionURL)}
              >
                <Link2 className="h-3.5 w-3.5" />
                通用 / v2rayN
              </Button>
            </span>
            <Button size="sm" variant="outline" className="h-8" onPress={() => setShowQr((v) => !v)}>
              <QrCode className="h-3.5 w-3.5" />
              {showQr ? '隐藏二维码' : '显示二维码'}
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-separator pt-3">
            <span className="w-16 text-xs text-muted">安全操作</span>
            <Button size="sm" variant="outline" className="h-8 text-warning" onPress={() => setConfirmMode('sub')}>
              <RefreshCw className="h-3.5 w-3.5" />
              更换订阅地址
            </Button>
            <span title={credsResetEnabled ? '重置所有节点的连接凭据' : '该功能暂时禁用，有需要请联系管理员'}>
              <Button
                size="sm"
                variant="danger-soft"
                className="h-8"
                isDisabled={!credsResetEnabled}
                onPress={() => setConfirmMode('creds')}
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                重置节点凭据
              </Button>
            </span>
          </div>
          <p className="pl-0 text-[11px] leading-relaxed text-muted sm:pl-18">
            订阅地址泄露时用「更换订阅地址」：旧地址立即失效，无需重启节点。注意它不会使已经导出的节点失效——那需要「重置节点凭据」。
          </p>

          {showQr && selectedSubscriptionURL ? (
            <div className="flex flex-col items-center rounded-2xl border border-separator bg-surface-secondary/60 p-4">
              <div className="rounded-xl bg-white p-2">
                <canvas ref={qrCanvasRef} />
              </div>
              <span className="mt-2 text-[11px] text-muted">手机扫描导入订阅</span>
            </div>
          ) : null}
        </div>
      </SectionCard>

      <SubPlansSection plans={plans} onPlansChange={setPlans} />
      <SubProxiesSection proxies={proxies} acct={acct} onReload={loadProxies} />
      <SubNodesSection nodes={nodes} plans={plans} loading={loadingNodes} onNodesChange={setNodes} />

      <ConfirmModal
        open={confirmMode !== null}
        onOpenChange={(v) => !v && setConfirmMode(null)}
        title={confirmMode === 'creds' ? '确认重置节点凭据' : '确认更换订阅地址'}
        description={
          confirmMode === 'creds'
            ? '这会为你的所有节点重新生成凭据，从旧订阅导出的节点将彻底失效。\n新凭据需要同步到各节点后才生效（通常 1 分钟内），期间你自己的连接也会中断，需要重新导入订阅。\n每 30 天只能重置一次。确定重置？'
            : '更换后旧地址立即失效，所有已导入的客户端（Clash / sing-box 等）都需要用新地址重新导入。注意：已经从旧地址导出的节点仍然可用，如需彻底吊销请联系管理员重置节点凭据。确定更换？'
        }
        confirmText={confirmMode === 'creds' ? '重置' : '更换'}
        tone={confirmMode === 'creds' ? 'danger' : 'warning'}
        loading={confirmBusy}
        onConfirm={executeReset}
      />
    </div>
  )
}
