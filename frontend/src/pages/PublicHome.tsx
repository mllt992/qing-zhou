import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Activity,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Globe,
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
import { Card, CardContent } from '@/components/ui/card'

interface PublicServer {
  id: number
  name: string
  location?: string
  region?: string
  online?: boolean
  status?: string
}

interface HeatmapData {
  servers?: Array<{
    id: number
    name: string
    region?: string
    slots?: Array<{ level: number; status?: string }>
  }>
}

const FAQ_ITEMS = [
  {
    q: '如何获取并导入订阅？',
    a: '登录用户工作台后进入「订阅与节点」，支持复制通用订阅地址或按客户端一键导入。',
  },
  {
    q: '支持哪些客户端？',
    a: '支持主流 sing-box、Clash Meta (Mihomo)、Shadowrocket、v2rayN 等客户端格式。',
  },
  {
    q: '忘记密码或更换邮箱怎么办？',
    a: '可在登录弹窗点击「找回密码」通过已绑定邮箱重置；已登录用户可在「账户安全」中修改密码或换绑邮箱。',
  },
]

export function PublicHome() {
  const { isLoggedIn, isAdmin } = useAuth()
  const { config } = useConfig()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  const [authOpen, setAuthOpen] = useState(false)
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login')
  const [publicServers, setPublicServers] = useState<PublicServer[]>([])
  const [heatmap, setHeatmap] = useState<HeatmapData | null>(null)
  const [statusLoading, setStatusLoading] = useState(true)
  const [openFaq, setOpenFaq] = useState<number | null>(0)

  useEffect(() => {
    if (searchParams.get('login') === '1') {
      setAuthTab('login')
      setAuthOpen(true)
      const next = new URLSearchParams(searchParams)
      next.delete('login')
      setSearchParams(next, { replace: true })
    }
  }, [searchParams, setSearchParams])

  // 若后台配置自定义首页地址且未强制留在监控页，保持兼容跳转
  useEffect(() => {
    if (
      config.homepage_mode === 'url' &&
      config.homepage_url &&
      /^https?:\/\//i.test(config.homepage_url) &&
      !isLoggedIn &&
      searchParams.get('login') !== '1'
    ) {
      window.location.replace(config.homepage_url)
    }
  }, [config.homepage_mode, config.homepage_url, isLoggedIn, searchParams])

  useEffect(() => {
    let active = true
    setStatusLoading(true)
    Promise.allSettled([
      apiGet<{ servers?: PublicServer[] } | PublicServer[]>('/api/monitor/public'),
      apiGet<HeatmapData>('/api/monitor/heatmap'),
    ]).then(([pubRes, hmRes]) => {
      if (!active) return
      if (pubRes.status === 'fulfilled' && pubRes.value) {
        const list = Array.isArray(pubRes.value) ? pubRes.value : pubRes.value.servers || []
        setPublicServers(list)
      }
      if (hmRes.status === 'fulfilled' && hmRes.value) {
        setHeatmap(hmRes.value)
      }
      setStatusLoading(false)
    })
    return () => {
      active = false
    }
  }, [])

  const isSrvOnline = (s: PublicServer) => s.status === 'online' || s.online === true
  const onlineCount = publicServers.filter(isSrvOnline).length
  const totalCount = publicServers.length
  const showNetworkMonitor = Boolean(config.homepage_network_monitor || config.homepage_machine_health)
  const showServerCards = Boolean(config.homepage_server_cards || config.homepage_machine_health)
  const canRegister = config.registration_open !== false && config.register_mode !== 'closed'

  return (
    <div className="min-h-dvh bg-background text-foreground">
      {/* 顶部导航 */}
      <header className="border-b border-border bg-card/90 backdrop-blur-xs">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <BrandMark iconUri={config.brand_icon_data_uri} name={config.site_name} size={34} />
            <span className="font-serif text-xl font-semibold tracking-tight">
              {config.site_name || '轻舟'}
            </span>
          </Link>

          <nav aria-label="首页导航" className="hidden items-center gap-6 text-sm text-muted-foreground md:flex">
            <a href="#service-status" className="hover:text-foreground">
              服务状态
            </a>
            <a href="#usage-guide" className="hover:text-foreground">
              使用指引
            </a>
            {config.help_docs_mode === 'url' && config.help_docs_url ? (
              <a
                href={config.help_docs_url}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-foreground"
              >
                帮助文档
              </a>
            ) : (
              <a href="#faq" className="hover:text-foreground">
                常见问题
              </a>
            )}
          </nav>

          <div className="flex items-center gap-2">
            {isLoggedIn ? (
              <>
                <Button size="sm" onClick={() => navigate('/dashboard')}>
                  进入工作台 <ArrowRight className="h-4 w-4" />
                </Button>
                {isAdmin && (
                  <Button size="sm" variant="outline" onClick={() => navigate('/admin')}>
                    <Shield className="h-4 w-4" /> 管理端
                  </Button>
                )}
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setAuthTab('login')
                    setAuthOpen(true)
                  }}
                >
                  <LogIn className="h-4 w-4" /> 登录
                </Button>
                {canRegister && (
                  <Button
                    size="sm"
                    onClick={() => {
                      setAuthTab('register')
                      setAuthOpen(true)
                    }}
                  >
                    注册
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
        {/* 1. 主视觉：克制的舟形航迹意象 */}
        <section className="grid items-center gap-10 border-b border-border py-12 md:grid-cols-12 md:py-16">
          <div className="space-y-4 md:col-span-6">
            <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-widest text-muted-foreground">
              <span className="h-px w-4 bg-muted-foreground" />
              <span>网络接入与多节点调度平台</span>
            </div>
            <h1 className="font-serif text-4xl font-bold tracking-tight text-foreground sm:text-5xl">
              {config.site_name || '轻舟'}
            </h1>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground sm:text-base">
              {config.site_description ||
                '稳定、清晰、易维护的个人与团队网络服务面板。一站式管理多协议入站、智能分流规则与实时节点状态。'}
            </p>
            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              {isLoggedIn ? (
                <Button onClick={() => navigate('/dashboard')}>
                  打开用户工作台 <ArrowRight className="h-4 w-4" />
                </Button>
              ) : (
                <Button
                  onClick={() => {
                    setAuthTab('login')
                    setAuthOpen(true)
                  }}
                >
                  立即登录 <ArrowRight className="h-4 w-4" />
                </Button>
              )}
              <Button variant="outline" asChild>
                <a href="#usage-guide">
                  <BookOpen className="h-4 w-4" /> 使用指引
                </a>
              </Button>
            </div>
          </div>

          <div className="md:col-span-6">
            <Card className="overflow-hidden p-5">
              <div className="flex items-center justify-between gap-2 pb-3">
                <div>
                  <div className="text-xs text-muted-foreground">航迹示意图</div>
                  <h2 className="text-sm font-semibold">智能分流与多跳链路</h2>
                </div>
                <Badge variant="outline">sing-box / Clash</Badge>
              </div>
              <svg
                viewBox="0 0 420 140"
                className="h-auto w-full text-foreground"
                role="img"
                aria-label="入口到出口的链路示意图"
              >
                <path
                  d="M 32 92 Q 140 28, 212 72 T 388 54"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeOpacity="0.65"
                />
                <path
                  d="M 32 92 Q 160 120, 260 96 T 388 54"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  strokeDasharray="4 4"
                  strokeOpacity="0.35"
                />
                <circle cx="32" cy="92" r="5" fill="currentColor" />
                <circle cx="212" cy="72" r="4.5" fill="currentColor" fillOpacity="0.85" />
                <circle cx="388" cy="54" r="5" fill="currentColor" />
                <text x="16" y="114" fontSize="11" fill="currentColor" opacity="0.7">
                  客户端
                </text>
                <text x="190" y="94" fontSize="11" fill="currentColor" opacity="0.7">
                  智能分流
                </text>
                <text x="356" y="76" fontSize="11" fill="currentColor" opacity="0.7">
                  目标服务
                </text>
              </svg>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                <span>支持多协议 TLS / Reality / Hysteria2</span>
                <span>实时状态观测</span>
              </div>
            </Card>
          </div>
        </section>

        {/* 2. 服务状态摘要（始终保留） */}
        <section id="service-status" className="scroll-mt-6 pt-10">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-xl font-semibold tracking-tight">服务状态</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                公开节点的实时运行摘要（仅展示允许公开的名称、地区与状态）
              </p>
            </div>
            <Badge variant={totalCount === 0 || onlineCount === totalCount ? 'ok' : 'warn'}>
              <CheckCircle2 className="h-3.5 w-3.5" />
              {statusLoading
                ? '正在检测…'
                : totalCount > 0
                  ? `${onlineCount} / ${totalCount} 公开节点在线`
                  : '服务运行正常'}
            </Badge>
          </div>

          <Card>
            <CardContent className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <div className="flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[var(--status-ok)]" />
                  <span className="font-medium">面板与订阅分发服务</span>
                </div>
                <span className="text-xs text-muted-foreground">
                  {statusLoading
                    ? '正在获取最新采样…'
                    : totalCount > 0
                      ? `已公开 ${totalCount} 台节点`
                      : '当前站点仅向登录用户展示节点详情'}
                </span>
              </div>
            </CardContent>
          </Card>

          {/* 后台开关打开时：网络监控时间轴 */}
          {showNetworkMonitor && heatmap?.servers && heatmap.servers.length > 0 && (
            <Card className="mt-4">
              <CardContent className="space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">公开网络监控</h3>
                  <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <i className="inline-block h-2.5 w-2.5 rounded-xs bg-emerald-600/70" /> 正常采样
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <i className="inline-block h-2.5 w-2.5 rounded-xs bg-amber-500/70" /> 波动
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <i className="inline-block h-2.5 w-2.5 rounded-xs bg-muted" /> 无采样
                    </span>
                  </div>
                </div>
                <div className="space-y-2">
                  {heatmap.servers.map((srv) => (
                    <div
                      key={srv.id}
                      className="grid grid-cols-[100px_1fr] items-center gap-3 text-xs sm:grid-cols-[140px_1fr]"
                    >
                      <span className="truncate font-medium">{srv.name}</span>
                      <div className="grid grid-cols-24 gap-0.5">
                        {(srv.slots || []).slice(-24).map((slot, idx) => (
                          <span
                            key={idx}
                            title={slot.status || '采样时段'}
                            className={`h-4 rounded-[2px] ${
                              slot.level >= 2
                                ? 'bg-emerald-600/75'
                                : slot.level === 1
                                  ? 'bg-amber-500/75'
                                  : 'bg-muted'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* 后台开关打开且有公开机器时：服务器卡片（只含公开名称、地区、状态） */}
          {showServerCards && publicServers.length > 0 && (
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {publicServers.map((srv) => {
                const online = isSrvOnline(srv)
                return (
                  <Card key={srv.id} className="p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <Server className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium">{srv.name}</div>
                          {(srv.location || srv.region) && (
                            <div className="truncate text-xs text-muted-foreground">
                              {srv.location || srv.region}
                            </div>
                          )}
                        </div>
                      </div>
                      <Badge variant={online ? 'ok' : 'danger'}>
                        {online ? '在线' : '离线'}
                      </Badge>
                    </div>
                  </Card>
                )
              })}
            </div>
          )}
        </section>

        {/* 3. 使用指引 */}
        <section id="usage-guide" className="scroll-mt-6 pt-10">
          <div className="mb-4">
            <h2 className="text-xl font-semibold tracking-tight">使用指引</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">三步完成接入与日常管理</p>
          </div>
          <ol className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {[
              {
                step: '01',
                icon: LogIn,
                title: '登录或注册账户',
                desc: '使用站点账户或第三方认证登录，进入个人工作台查看套餐与积分状态。',
              },
              {
                step: '02',
                icon: Globe,
                title: '获取专属订阅',
                desc: '在「订阅与节点」复制订阅链接或扫码导入客户端，按需勾选可用节点。',
              },
              {
                step: '03',
                icon: Sparkles,
                title: '自定义分流策略',
                desc: '在「分流规则」调整个人直连、代理与屏蔽规则，订阅自动生效。',
              },
            ].map((item) => {
              const Icon = item.icon
              return (
                <li key={item.step} className="rounded-[var(--work-card-radius)] border border-border bg-card p-4">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span className="font-mono font-semibold">{item.step}</span>
                    <Icon className="h-4 w-4" />
                  </div>
                  <h3 className="mt-2.5 text-sm font-semibold">{item.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{item.desc}</p>
                </li>
              )
            })}
          </ol>
        </section>

        {/* 4. 常见问题 */}
        <section id="faq" className="scroll-mt-6 pt-10">
          <div className="grid gap-6 md:grid-cols-12">
            <div className="space-y-2 md:col-span-4">
              <h2 className="text-xl font-semibold tracking-tight">常见问题</h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                如需更详细的客户端配置步骤，请登录后查看内置帮助文档。
              </p>
              {isLoggedIn && (
                <Button variant="outline" size="sm" onClick={() => navigate('/help')}>
                  打开帮助文档
                </Button>
              )}
            </div>
            <div className="divide-y divide-border rounded-[var(--work-card-radius)] border border-border bg-card px-4 md:col-span-8">
              {FAQ_ITEMS.map((item, idx) => {
                const expanded = openFaq === idx
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => setOpenFaq(expanded ? null : idx)}
                      className="flex w-full items-center justify-between gap-3 py-3 text-left text-sm font-medium"
                    >
                      <span>{item.q}</span>
                      <ChevronRight
                        className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${
                          expanded ? 'rotate-90' : ''
                        }`}
                      />
                    </button>
                    {expanded && (
                      <p className="pb-3.5 text-xs leading-relaxed text-muted-foreground">{item.a}</p>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border py-5 text-xs text-muted-foreground">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <BrandMark iconUri={config.brand_icon_data_uri} name={config.site_name} size={22} />
            <span className="font-medium text-foreground">{config.site_name || '轻舟'}</span>
          </div>
          <span>稳定、透明的网络服务工作台</span>
        </div>
      </footer>

      <AuthDialog open={authOpen} onOpenChange={setAuthOpen} defaultTab={authTab} />
    </div>
  )
}
