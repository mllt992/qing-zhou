import { HeatTimeAxis, TimeChart } from '@/components/shared/ChartAxes'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ChevronRight,
  Globe,
  HelpCircle,
  LogIn,
  Server,
  Shield,
  Sparkles,
} from 'lucide-react'
import { apiGet } from '@/api'
import { useAuth } from '@/contexts/AuthContext'
import { useConfig } from '@/contexts/ConfigContext'
import { BrandMark } from '@/components/shared/BrandMark'
import { AuthDialog } from '@/components/shared/AuthDialog'
import { StealthHome } from './StealthHome'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { fmtBytes, fmtDateTime, fmtUptime } from '@/utils/format'
import { useLoginDeepLink } from '@/utils/loginDeepLink'
import { groupHealthCells, healthCellLabel, rangeSeconds, type PublicHealthTimeline } from '@/utils/monitorTimeline'

interface PublicServerMetrics {
  cpu_percent?: number
  mem_used?: number
  mem_total?: number
  disk_used?: number
  disk_total?: number
  swap_used?: number
  swap_total?: number
  net_up?: number
  net_down?: number
  load1?: number
  load5?: number
  load15?: number
  uptime?: number
  tcp_connections?: number
  process_count?: number
  platform?: string
  arch?: string
}

interface PublicServer {
  id?: number
  name: string
  location?: string
  provider?: string
  spec?: string
  online?: boolean
  status?: string
  last_seen?: number
  cpu_trend?: Array<number | null>
  days_left?: number | null
  expired?: boolean
  metrics?: PublicServerMetrics | null
  traffic?: {
    used_bytes: number
    limit_bytes: number
    sample_count: number
    calibrated?: boolean
    next_reset?: number
    cycle_start?: number
    coverage_start?: number
  }
  price?: number | null
}

const isMetric = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

function MachineMeter({ label, value, text }: { label: string; value?: number; text?: string }) {
  const percent = isMetric(value) ? value : undefined
  const bar = percent == null ? 0 : Math.min(100, percent)
  return <div className="grid min-w-0 gap-1">
    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
      <span className="text-muted-foreground">{label}</span>
      <strong className="tabular-nums">{text ?? (percent == null ? '暂无数据' : `${Math.round(percent)}%`)}</strong>
    </div>
    {percent != null && <div className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(bar)}
        className="h-full rounded-full bg-primary" style={{ width: `${bar}%` }} />
    </div>}
  </div>
}

function MachineCPUTrend({ samples }: { samples?: Array<number | null> }) {
  const values = (samples ?? []).slice(-30)
  const points = values.map((value, index) => ({
    x: (index + 1 - values.length) * 120_000,
    value: isMetric(value) ? Math.min(100, value) : null,
    title: isMetric(value) ? `CPU 使用率 ${Math.round(value)}%` : undefined,
  }))
  return <div className="grid min-w-0 gap-1 rounded-md bg-muted/50 px-2 py-1.5 text-muted-foreground">
    <span>CPU · 近 1 小时</span>
    {!points.some(p=>p.value != null) ? <small>该时段暂无 CPU 采样</small> :
      <TimeChart label="近一小时 CPU 使用率趋势，断开处无采样" xLabel="距现在（分钟）" yLabel="CPU 使用率" unit="%" fixed={[0,100]}
        compact step={120_000} domain={[-3_600_000,0]} formatX={t=>t === 0 ? '现在' : `${Math.round(t / 60_000)}`}
        series={[{name:'CPU',color:'var(--primary)',points}]} />}
  </div>

}

function PublicMachineCard({ server: s }: { server: PublicServer }) {
  const online = s.status === 'online' || s.online === true
  const m = s.metrics
  const t = s.traffic
  const trafficReady = t && (t.sample_count > 0 || t.calibrated)
  const usedPct = (used?: number, total?: number) => isMetric(used) && isMetric(total) && total > 0 ? 100 * used / total : undefined
  const capacity = (used?: number, total?: number) => isMetric(used) && isMetric(total) && total > 0
    ? `${fmtBytes(used)} / ${fmtBytes(total)}` : undefined
  const load = [m?.load1, m?.load5, m?.load15]
  const details: [string, string | undefined][] = [
    ['上行', isMetric(m?.net_up) ? fmtBytes(m.net_up) + '/s' : undefined],
    ['下行', isMetric(m?.net_down) ? fmtBytes(m.net_down) + '/s' : undefined],
    ['负载（1 / 5 / 15 分钟）', load.every(isMetric) ? load.map(n => n!.toFixed(2)).join(' / ') : undefined],
    ['运行时长', isMetric(m?.uptime) ? fmtUptime(m.uptime) : undefined],
    ['TCP 连接', isMetric(m?.tcp_connections) ? String(m.tcp_connections) : undefined],
    ['进程数', isMetric(m?.process_count) ? String(m.process_count) : undefined],
    ['系统', [m?.platform, m?.arch].filter(Boolean).join(' · ') || undefined],
    ['交换分区', capacity(m?.swap_used, m?.swap_total)],
  ].filter((entry): entry is [string, string] => entry[1] !== undefined)
  const metadata = [s.location, s.provider, s.spec].filter(Boolean)
  const remainingDays = isMetric(s.days_left) && s.days_left > 0 ? s.days_left : null
  const expiryLabel = s.expired === true ? '已到期' : remainingDays !== null ? `剩余 ${remainingDays} 天` : null
  return <article className="flex min-w-0 flex-col gap-3 rounded-[8px] border border-border bg-card p-3.5 text-xs">
    <header className="flex min-w-0 items-start gap-2.5">
      <Server size={16} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <h4 className="min-w-0 flex-1 break-words text-sm font-semibold">{s.name}</h4>
      <Badge variant={online ? 'ok' : 'danger'} className="shrink-0">{online ? '在线' : '离线'}</Badge>
    </header>
    {metadata.length > 0 && <p className="break-words text-muted-foreground">{metadata.join(' · ')}</p>}
    {(isMetric(s.price) && s.price > 0 || expiryLabel) && <div className="flex flex-wrap gap-2">
      {isMetric(s.price) && s.price > 0 && <Badge variant="outline">¥{s.price.toFixed(2)} / 月</Badge>}
      {expiryLabel && <Badge variant={s.expired ? 'danger' : remainingDays !== null && remainingDays <= 7 ? 'warn' : 'outline'}>{expiryLabel}</Badge>}
    </div>}
    {m ? <div className="grid gap-2.5">
      {!online && <p className="text-muted-foreground">机器离线，以下为最后一次采样</p>}
      <MachineMeter label="CPU" value={m.cpu_percent} />
      <MachineMeter label="内存" value={usedPct(m.mem_used, m.mem_total)} text={capacity(m.mem_used, m.mem_total)} />
      <MachineMeter label="磁盘" value={usedPct(m.disk_used, m.disk_total)} text={capacity(m.disk_used, m.disk_total)} />
    </div> : <p className="text-muted-foreground">暂无资源采样</p>}
    <MachineCPUTrend samples={s.cpu_trend} />
    {t && <div className="grid gap-1.5 rounded-md bg-muted/50 p-2">
      <MachineMeter label="周期流量" value={trafficReady ? usedPct(t.used_bytes, t.limit_bytes) : undefined}
        text={trafficReady ? `${fmtBytes(t.used_bytes)}${t.limit_bytes > 0 ? ' / ' + fmtBytes(t.limit_bytes) : ''}` : '暂无流量采样'} />
      {t.next_reset != null && t.next_reset > 0 && <small>下次重置 {fmtDateTime(t.next_reset)}</small>}
      {t.calibrated ? <small>已校准用量</small> : t.coverage_start && t.cycle_start && t.coverage_start > t.cycle_start
        ? <small>数据自 {fmtDateTime(t.coverage_start)} 起</small> : null}
    </div>}
    <footer className="mt-auto grid gap-1.5 border-t border-border pt-2">
      {details.length > 0 && <Dialog>
        <DialogTrigger asChild>
          <Button type="button" variant="outline" size="sm" className="w-fit"><Activity size={14} aria-hidden="true" /> 监控详情</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader><DialogTitle>{s.name} · 监控详情</DialogTitle><DialogDescription>查看这台机器公开的最近一次采样。</DialogDescription></DialogHeader>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            {details.map(([label, value]) => <div className="min-w-0" key={label}><dt className="text-muted-foreground">{label}</dt><dd className="break-words tabular-nums">{value}</dd></div>)}
          </dl>
        </DialogContent>
      </Dialog>}
      <small>{s.last_seen && s.last_seen > 0 ? `最后采样 ${fmtDateTime(s.last_seen)}` : '暂无采样时间'}</small>
    </footer>
  </article>
}

const STEPS = [
  {
    icon: LogIn,
    title: '登录或注册账户',
    text: '使用站点账户或第三方认证登录，进入个人工作台查看套餐与积分状态。',
  },
  {
    icon: Globe,
    title: '获取专属订阅',
    text: '在「订阅管理」复制订阅链接或扫码导入客户端，按需勾选可用节点。',
  },
  {
    icon: Sparkles,
    title: '自定义分流策略',
    text: '在「分流规则」调整个人直连、代理与屏蔽规则，订阅自动生效。',
  },
]

const FAQ: [string, string][] = [
  ['如何获取并导入订阅？', '登录工作台后进入「订阅管理」，支持复制通用订阅地址或按客户端一键导入。'],
  ['支持哪些客户端？', '支持主流 sing-box、Clash Meta (Mihomo)、Shadowrocket、v2rayN 等客户端格式。'],
  ['忘记密码或更换邮箱怎么办？', '可在登录弹窗点击「找回密码」通过已绑定邮箱重置；已登录用户可在「个人中心」修改。'],
]

// The URL fragment belongs to HashRouter; a bare "#section" would navigate
// away from the home route instead of scrolling inside it.
function followSection(event: MouseEvent<HTMLAnchorElement>) {
  const target = document.getElementById(event.currentTarget.hash.slice(1))
  if (!target) return
  event.preventDefault()
  target.focus({ preventScroll: true })
  target.scrollIntoView?.({ block: 'start' })
}

export function PublicHome() {
  const { isLoggedIn, isAdmin } = useAuth()
  const { config, configLoaded } = useConfig()
  const navigate = useNavigate()
  const customHomepage = (() => {
    if (config.homepage_mode !== 'custom') return ''
    try {
      const url = new URL(config.homepage_url)
      return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : ''
    } catch { return '' }
  })()
  const [searchParams, setSearchParams] = useSearchParams()
  // /api/config 落地前，config 里还是内置默认值（site_name=轻舟、monitor 模式）。
  // 伪装开启时先什么都不渲染、也不请求公开监控，否则这一瞬间就把面板暴露了。
  // 老的测试替身不提供 configLoaded（undefined），此时按“已就绪”处理，不改变旧行为。
  const configReady = configLoaded !== false
  // 访客首页伪装开启时，未登录访客看到的是与代理业务无关的普通页面。
  // 已登录用户仍看到真实首页，登录深链 /?login=1 也保持原样可用。
  const stealthEnabled = Boolean(config.stealth_homepage?.enabled)
  // 直接登录意图要“记住”：深链参数打开登录框后会被立刻从地址里删掉，
  // 若每次渲染都重新读地址，页面会瞬间切回伪装页并把登录框卸载掉。
  const loginDeepLink = useLoginDeepLink()
  const stealthNow = stealthEnabled && !isLoggedIn && !loginDeepLink

  const [authOpen, setAuthOpen] = useState(false)
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login')
  const [publicServers, setPublicServers] = useState<PublicServer[]>([])
  const [statusError, setStatusError] = useState(false)
  const [timeline, setTimeline] = useState<PublicHealthTimeline>()
  const [timelineBusy, setTimelineBusy] = useState(false)
  const [timelineError, setTimelineError] = useState(false)
  const [networkRange, setNetworkRange] = useState<'6h' | '24h' | '7d' | '30d'>('24h')
  const [statusRevision, refreshStatus] = useState(0)
  const directLogin = useRef(searchParams.get('login') === '1')
  const [statusLoading, setStatusLoading] = useState(true)
  const [openFaq, setOpenFaq] = useState<number | null>(0)

  useEffect(() => {
    if (!loginDeepLink) return
    directLogin.current = true
    setAuthTab('login')
    setAuthOpen(true)
  }, [loginDeepLink])

  useEffect(() => {
    if (
      config.homepage_mode === 'url' &&
      config.homepage_url &&
      /^https?:\/\//i.test(config.homepage_url) &&
      !isLoggedIn &&
      !directLogin.current &&
      !loginDeepLink &&
      searchParams.get('login') !== '1'
    ) {
      window.location.replace(config.homepage_url)
    }
  }, [config.homepage_mode, config.homepage_url, isLoggedIn, searchParams, loginDeepLink])

  useEffect(() => {
    let active = true
    if (!configReady || customHomepage || stealthNow) return
    setStatusLoading(true)
    setStatusError(false)
    apiGet<{ servers?: PublicServer[] } | PublicServer[]>('/api/monitor/public')
      .then((value) => {
        if (!active) return
        setPublicServers(Array.isArray(value) ? value : value?.servers || [])
      })
      .catch(() => {
        if (!active) return
        setPublicServers([])
        setStatusError(true)
      })
      .finally(() => { if (active) setStatusLoading(false) })
    return () => {
      active = false
    }
  }, [statusRevision, customHomepage, stealthNow, configReady])

  const isOnline = (s: PublicServer) => s.status === 'online' || s.online === true
  const onlineCount = publicServers.filter(isOnline).length
  const totalCount = publicServers.length
  const showNet = Boolean(config.homepage_network_monitor)
  const showCards = Boolean(config.homepage_server_cards)
  useEffect(() => {
    setTimelineError(false)
    if (!configReady || !showNet || customHomepage || stealthNow) { setTimeline(undefined); setTimelineBusy(false); return }
    setTimelineBusy(true)
    let active = true
    const end = Math.floor(Date.now() / 1000)
    apiGet<PublicHealthTimeline>(`/api/monitor/public/health-timeline?from=${end - rangeSeconds[networkRange]}&to=${end}`)
      .then((next) => { if (active) setTimeline(next) })
      .catch(() => { if (active) { setTimeline(undefined); setTimelineError(true) } })
      .finally(() => { if (active) setTimelineBusy(false) })
    return () => { active = false }
  }, [showNet, networkRange, statusRevision, customHomepage, stealthNow, configReady])
  const statusBadge = statusLoading ? '正在获取状态…' : statusError ? '状态暂不可用' : totalCount === 0 ? '暂无公开节点' : `${onlineCount} / ${totalCount} 公开节点在线`
  const canRegister = config.registration_open !== false && config.register_mode !== 'closed'

  if (!configReady) {
    // 配置未落地前不输出任何面板相关内容，只留一个空白容器。
    return <div className="qzstealth" aria-busy="true" />
  }

  if (stealthNow) {
    return <StealthHome />
  }

  return (
    <div className="qzpublic" data-site-theme={config.site_layout?.base ?? 'neutral'}
      data-custom-width={config.site_layout?.layout.width === 'narrow' ? 'reading' : config.site_layout?.layout.width}
      data-custom-density={config.site_layout?.layout.density}
      data-custom-cards={config.site_layout ? ({ '1':'single', '2':'double', '3':'triple', auto:undefined } as const)[config.site_layout.layout.cards] : undefined}>
      <a className="qzpublic-skip" href="#qzpublic-main" onClick={followSection}>
        跳到正文
      </a>

      <header className="qzpublic-bar">
        <div className="qzpublic-shell qzpublic-nav">
          <Link to="/" className="qzpublic-brand text-inherit no-underline">
            <span className="qzpublic-mark">
              <BrandMark iconUri={config.brand_icon_data_uri} name={config.site_name} size={22} className="border-0 bg-transparent" />
            </span>
            <span>{config.site_name || '轻舟'}</span>
          </Link>

          {!customHomepage && <nav aria-label="首页导航">
            <a href="#qzpublic-status" onClick={followSection}>服务状态</a>
            <a href="#qzpublic-start" onClick={followSection}>使用指引</a>
            <a href="#qzpublic-faq" onClick={followSection}>帮助</a>
          </nav>}

          <div className="qzpublic-entry">
            {isLoggedIn ? (
              <>
                <Button size="sm" onClick={() => navigate('/dashboard')}>
                  进入工作台 <ArrowRight size={14} />
                </Button>
                {isAdmin && (
                  <Button size="sm" variant="outline" onClick={() => navigate('/admin')}>
                    <Shield size={14} /> 管理端
                  </Button>
                )}
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setAuthTab('login')
                    setAuthOpen(true)
                  }}
                >
                  登录
                </Button>
                {canRegister && (
                  <Button
                    size="sm"
                    onClick={() => {
                      setAuthTab('register')
                      setAuthOpen(true)
                    }}
                  >
                    注册 <ArrowRight size={14} />
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      {customHomepage ? <main id="qzpublic-main" tabIndex={-1} className="qzpublic-shell">
        <iframe title="站点首页" src={customHomepage} sandbox="allow-scripts allow-popups"
          referrerPolicy="no-referrer" className="min-h-[calc(100dvh-5rem)] w-full border-0" />
        <a href={customHomepage} target="_blank" rel="noopener noreferrer" className="inline-block py-2 text-sm text-primary">在新窗口打开首页</a>
      </main> : <main className="qzpublic-shell" id="qzpublic-main" tabIndex={-1}>
        <section className="qzpublic-hero">
          <div className="qzpublic-intro">
            <p className="qzpublic-kicker">
              <span className="qzpublic-label-line" /> {config.site_name || '轻舟'} · 网络接入服务
            </p>
            <h1>
              <span>连接清晰，</span>
              <br />
              <span>使用从容。</span>
            </h1>
            <p className="qzpublic-lead">
              {config.site_description ||
                '从导入订阅到选用线路，一处查看服务状态、管理连接，少猜一步。'}
            </p>
            <div className="qzpublic-hero-actions">
              {isLoggedIn ? (
                <Button onClick={() => navigate('/dashboard')}>
                  打开工作台 <ArrowRight size={16} />
                </Button>
              ) : (
                <Button
                  onClick={() => {
                    setAuthTab('login')
                    setAuthOpen(true)
                  }}
                >
                  登录工作台 <ArrowRight size={16} />
                </Button>
              )}
              <Button variant="outline" asChild>
                <a href="#qzpublic-status" onClick={followSection}>
                  查看服务状态 <ArrowDown size={16} />
                </a>
              </Button>
            </div>
          </div>

          <div className="qzpublic-route">
            <div className="qzpublic-route-head">
              <div>
                <span className="qzpublic-kicker">
                  <Activity size={13} /> NETWORK PATH
                </span>
                <h2>一条连接，三站可见</h2>
              </div>
              <span className="qzpublic-badge">连接示意</span>
            </div>
            <svg
              viewBox="0 0 420 156"
              className="qzpublic-map"
              role="img"
              aria-label="你的设备经接入点到达服务出口的路径示意图"
            >
              {Array.from({ length: 4 }, (_, i) => (
                <path
                  key={i}
                  d={`M 0 ${26 + i * 16} C 110 ${4 + i * 12}, 220 ${48 + i * 10}, 420 ${18 + i * 12}`}
                  fill="none"
                  stroke="#e3e5df"
                  strokeWidth="1.2"
                />
              ))}
              <path
                className="qzpublic-main-route"
                d="M 68 82 Q 140 24, 210 82 T 352 82"
                fill="none"
                stroke="#c7cdc6"
                strokeWidth="1.4"
                strokeDasharray="4 4"
              />
              {/* 站 1: 你的设备 */}
              <g transform="translate(68 82)">
                <circle r="24" fill="#fff" stroke="#dfe3dc" />
                <circle r="17" fill="#f5f6f2" stroke="#e4e7e0" />
                <rect x="-5" y="-8" width="10" height="16" rx="2" fill="none" stroke="#3b443c" strokeWidth="1.4" />
                <text y="38" textAnchor="middle" fontSize="11" fontWeight="650" fill="#252b26">你的设备</text>
                <text y="52" textAnchor="middle" fontSize="9.5" fill="#6b736c">发起连接</text>
              </g>
              {/* 站 2: 接入点 */}
              <g transform="translate(210 82)">
                <circle r="24" fill="#fff" stroke="#dfe3dc" />
                <circle r="17" fill="#f5f6f2" stroke="#e4e7e0" />
                <circle r="2.2" fill="#3b443c" />
                <path d="M -5 -4 A 6 6 0 0 0 -5 4 M 5 -4 A 6 6 0 0 1 5 4" fill="none" stroke="#3b443c" strokeWidth="1.3" />
                <text y="38" textAnchor="middle" fontSize="11" fontWeight="650" fill="#252b26">接入点</text>
                <text y="52" textAnchor="middle" fontSize="9.5" fill="#6b736c">自动选择线路</text>
              </g>
              {/* 站 3: 服务出口 */}
              <g transform="translate(352 82)">
                <circle r="24" fill="#fff" stroke="#dfe3dc" />
                <circle r="17" fill="#f5f6f2" stroke="#e4e7e0" />
                <circle r="7" fill="none" stroke="#3b443c" strokeWidth="1.3" />
                <ellipse rx="3.2" ry="7" fill="none" stroke="#3b443c" strokeWidth="1.1" />
                <text y="38" textAnchor="middle" fontSize="11" fontWeight="650" fill="#252b26">服务出口</text>
                <text y="52" textAnchor="middle" fontSize="9.5" fill="#6b736c">连接目的地</text>
              </g>
            </svg>
            <div className="qzpublic-route-foot">
              <span><i className="qzpublic-key" />当前路径</span>
              <span><i className="qzpublic-key qzpublic-key-alt" />备选路径</span>
              <span className="qzpublic-route-caption">图示不反映个人线路</span>
            </div>
          </div>
        </section>

        <section id="qzpublic-status" tabIndex={-1} className="qzpublic-section">
          <div className="qzpublic-section-head">
            <div>
              <span className="qzpublic-kicker">SERVICE STATUS</span>
              <h2>服务状态</h2>
              <p>面板与公开节点实时状态摘要</p>
            </div>
            <Button variant="outline" size="sm" disabled={statusLoading} onClick={() => refreshStatus((r) => r + 1)}>刷新状态</Button>
          </div>

          <div className="qzpublic-status" aria-live="polite">
            <div className="qzpublic-status-top">
              <Badge variant={!statusLoading && !statusError && totalCount > 0 && onlineCount === totalCount ? 'ok' : !statusLoading && (statusError || totalCount > 0) ? 'warn' : 'outline'}>
                <Activity size={13} /> {statusBadge}
              </Badge>
              <small>{statusError ? '暂时无法读取公开状态，请稍后重试。' : '公开节点状态不代表个人线路。'}</small>
            </div>
          </div>

          {showNet && ((timeline?.machines.length || 0) > 0 || timelineError) && (
            <section className="qzpublic-machines qzmon-panel mt-3" aria-label="公开网络监控">
              <div className="qzmon-head"><div><h3>网络监控</h3><p>仅显示允许公开流量的节点；未采样不记为零流量。</p></div>
                <div className="qzmon-range">{(['6h','24h','7d','30d'] as const).map((range) => <Button key={range} size="sm" variant={networkRange === range ? 'default' : 'outline'} onClick={() => setNetworkRange(range)}>近 {range}</Button>)}</div>
              </div>
              {timelineError && <p role="status" className="qzmon-empty">网络采样暂不可用。 <Button size="sm" variant="outline" onClick={() => refreshStatus((r) => r + 1)}>重试</Button></p>}
              {timelineBusy && <p role="status" className="qzmon-empty">正在更新采样…</p>}
              {!timelineBusy && timeline && <HeatTimeAxis times={timeline.machines?.find(row=>row.cells?.length)?.cells?.map(cell=>cell.ts*1000) ?? []} />}
              {!timelineBusy && timeline?.machines.map((row) => {
                const cells = groupHealthCells(row.cells || [])
                const maxBytes = Math.max(1, ...cells.map((cell) => cell.bytes ?? 0))
                return <div key={row.key} className="qzmon-timeline-row">
                <b>{row.name}</b>
                {row.empty || !cells.length ? <span className="text-xs text-muted-foreground">该时段暂无采样</span> : (
                  <div className="qzmon-cells" style={{ gridTemplateColumns: `repeat(${cells.length},minmax(0,1fr))` }}>
                    {cells.map((cell) => {
                      const label = fmtDateTime(cell.first) + (cell.last > cell.first ? ' 至 ' + fmtDateTime(cell.last) : '') + ' · ' + healthCellLabel(cell) + (cell.known ? ' · ' + (cell.partial ? '部分已采样 ' : '') + fmtBytes(cell.bytes ?? 0) : '')
                      return <span key={cell.ts} role="img" aria-label={label} title={label} className="qzmon-cell" data-kind={cell.state === 'online' ? 'flow' : cell.state} style={cell.state === 'online' ? { opacity: cell.known ? .35 + .65 * Math.min(1, (cell.bytes || 0) / maxBytes) : .55 } : undefined} />
                    })}
                  </div>
                )}
              </div>})}
            </section>
          )}

          {showCards && (
            <section className="qzpublic-machines" aria-label="公开机器卡片">
              <h3>公开节点</h3>
              {statusLoading ? <p className="qzmon-empty">正在加载公开机器…</p>
                : statusError ? <p className="qzmon-empty">公开机器暂不可用。</p>
                : publicServers.length === 0 ? <p className="qzmon-empty">暂无允许在访客首页显示的机器。</p>
                : <div className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {publicServers.map((server, idx) => <PublicMachineCard key={server.id ?? `${server.name}-${idx}`} server={server} />)}
                </div>}
            </section>
          )}
        </section>

        <section id="qzpublic-start" tabIndex={-1} className="qzpublic-section">
          <div className="qzpublic-section-head">
            <div>
              <span className="qzpublic-kicker">GETTING STARTED</span>
              <h2>使用指引</h2>
              <p>三步完成接入与日常管理</p>
            </div>
          </div>
          <ol className="qzpublic-steps">
            {STEPS.map(({ title, text, icon: Icon }, r) => (
              <li key={title}>
                <div>
                  <Icon size={19} />
                  <small>0{r + 1}</small>
                </div>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="qzpublic-faq" tabIndex={-1} className="qzpublic-section qzpublic-help">
          <div>
            <span className="qzpublic-kicker">HELP CENTER</span>
            <h2>需要一点帮助？</h2>
            <p>登录前不必知道所有设置。先从常见问题找答案。</p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => (isLoggedIn ? navigate('/help') : setAuthOpen(true))}
            >
              <HelpCircle size={14} /> {isLoggedIn ? '打开帮助文档' : '登录后查看帮助'}
            </Button>
          </div>
          <div className="qzpublic-faq">
            {FAQ.map(([q, a], n) => (
              <div key={q}>
                <button
                  type="button"
                  aria-expanded={openFaq === n}
                  onClick={() => setOpenFaq(openFaq === n ? null : n)}
                >
                  <span>{q}</span>
                  <ChevronRight size={15} className="shrink-0 transition-transform" />
                </button>
                {openFaq === n && <p>{a}</p>}
              </div>
            ))}
          </div>
        </section>
      </main>}

      <footer className="qzpublic-footer">
        <div className="qzpublic-shell">
          <span className="qzpublic-brand">
            <span className="qzpublic-mark">
              <BrandMark iconUri={config.brand_icon_data_uri} name={config.site_name} size={16} className="border-0 bg-transparent" />
            </span>
            {config.site_name || '轻舟'}
          </span>
          <span>稳定、透明的网络服务工作台</span>
        </div>
      </footer>

      <AuthDialog open={authOpen} onOpenChange={setAuthOpen} defaultTab={authTab} />
    </div>
  )
}
