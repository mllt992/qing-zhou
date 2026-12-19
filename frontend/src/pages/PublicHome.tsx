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
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { fmtBytes, fmtDateTime } from '@/utils/format'
import { groupHealthCells, healthCellLabel, rangeSeconds, type PublicHealthTimeline } from '@/utils/monitorTimeline'

interface PublicServer {
  id?: number
  name: string
  location?: string
  online?: boolean
  status?: string
  traffic?: { used_bytes: number; limit_bytes: number; sample_count: number; calibrated?: boolean }
  price?: number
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
  const { config } = useConfig()
  const navigate = useNavigate()
  const customHomepage = (() => {
    if (config.homepage_mode !== 'custom') return ''
    try {
      const url = new URL(config.homepage_url)
      return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : ''
    } catch { return '' }
  })()
  const [searchParams, setSearchParams] = useSearchParams()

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
    if (searchParams.get('login') === '1') {
      directLogin.current = true
      setAuthTab('login')
      setAuthOpen(true)
      const next = new URLSearchParams(searchParams)
      next.delete('login')
      setSearchParams(next, { replace: true })
    }
  }, [searchParams, setSearchParams])

  useEffect(() => {
    if (
      config.homepage_mode === 'url' &&
      config.homepage_url &&
      /^https?:\/\//i.test(config.homepage_url) &&
      !isLoggedIn &&
      !directLogin.current &&
      searchParams.get('login') !== '1'
    ) {
      window.location.replace(config.homepage_url)
    }
  }, [config.homepage_mode, config.homepage_url, isLoggedIn, searchParams])

  useEffect(() => {
    let active = true
    if (customHomepage) return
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
  }, [statusRevision, customHomepage])

  const isOnline = (s: PublicServer) => s.status === 'online' || s.online === true
  const onlineCount = publicServers.filter(isOnline).length
  const totalCount = publicServers.length
  const showNet = Boolean(config.homepage_network_monitor)
  const showCards = Boolean(config.homepage_server_cards)
  useEffect(() => {
    setTimelineError(false)
    if (!showNet || customHomepage) { setTimeline(undefined); setTimelineBusy(false); return }
    setTimelineBusy(true)
    let active = true
    const end = Math.floor(Date.now() / 1000)
    apiGet<PublicHealthTimeline>(`/api/monitor/public/health-timeline?from=${end - rangeSeconds[networkRange]}&to=${end}`)
      .then((next) => { if (active) setTimeline(next) })
      .catch(() => { if (active) { setTimeline(undefined); setTimelineError(true) } })
      .finally(() => { if (active) setTimelineBusy(false) })
    return () => { active = false }
  }, [showNet, networkRange, statusRevision, customHomepage])
  const statusBadge = statusLoading ? '正在获取状态…' : statusError ? '状态暂不可用' : totalCount === 0 ? '暂无公开节点' : `${onlineCount} / ${totalCount} 公开节点在线`
  const canRegister = config.registration_open !== false && config.register_mode !== 'closed'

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

          {showCards && !statusLoading && !statusError && publicServers.length > 0 && (
            <div className="qzpublic-machines">
              <h3>公开节点</h3>
              <ul>
                {publicServers.map((s, idx) => (
                  <li key={s.id ?? `${s.name}-${idx}`}>
                    <Server size={16} className="shrink-0 text-muted-foreground" />
                    <div>
                      <strong>{s.name}</strong>
                      {s.location && <small>{s.location}</small>}
                      {s.traffic && ((s.traffic.sample_count ?? 0) > 0 || s.traffic.calibrated) && <small>周期流量 {fmtBytes(s.traffic.used_bytes)}{s.traffic.limit_bytes > 0 ? ' / ' + fmtBytes(s.traffic.limit_bytes) : ''}</small>}
                      {typeof s.price === 'number' && s.price > 0 && <small>¥{s.price.toFixed(2)} / 月</small>}
                    </div>
                    <Badge variant={isOnline(s) ? 'ok' : 'danger'}>
                      {isOnline(s) ? '在线' : '离线'}
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>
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
