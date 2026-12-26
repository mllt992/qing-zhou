import React, { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  Activity,
  ArrowUp,
  Bell,
  BookOpen,
  Compass,
  CreditCard,
  FileCheck2,
  GitBranch,
  Globe,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Menu,
  Package,
  Palette,
  Receipt,
  RefreshCw,
  RotateCcw,
  Server,
  Settings,
  Shield,
  ShoppingBag,
  Sliders,
  Ticket,
  User as UserIcon,
  Users,
  Waypoints,
  X,
} from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { useConfig } from '@/contexts/ConfigContext'
import { useTheme } from '@/contexts/ThemeContext'
import { apiGet } from '@/api'
import { BrandMark } from './BrandMark'
import { ConfirmDialog } from './ConfirmDialog'
import { PaletteDialog } from './PaletteDialog'
import { ErrorBoundary } from './ErrorBoundary'
import { Button } from '@/components/ui/button'
import { sidebarIndicatorsChanged } from '@/utils/sidebarIndicators'
import { cn } from '@/lib/utils'

export interface NavItem {
  to: string
  label: string
  icon?: React.ComponentType<{ className?: string; size?: number }>
  matchPaths?: string[]
  badge?: React.ReactNode
}

export interface NavGroup {
  title: string
  icon: React.ComponentType<{ className?: string; size?: number }>
  items: NavItem[]
}

export const USER_NAV_ITEMS: NavItem[] = [
  { to: '/dashboard', label: '总览', icon: LayoutDashboard },
  { to: '/sub', label: '订阅管理', icon: Globe },
  { to: '/routing', label: '分流规则', icon: GitBranch },
  { to: '/shop', label: '积分商城', icon: ShoppingBag },
  { to: '/orders', label: '我的订单', icon: Receipt },
  { to: '/points', label: '积分记录', icon: CreditCard },
  { to: '/notices', label: '通知公告', icon: Bell },
  { to: '/tickets', label: '我的工单', icon: LifeBuoy },
  { to: '/help', label: '帮助文档', icon: BookOpen },
  { to: '/account', label: '个人中心', icon: UserIcon },
]

function countBadge(count: number, label: string) {
  return count > 0 ? <span className="ml-auto rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground tabular-nums" title={`${label}：${count}`} aria-label={`${label}：${count}`}>{count > 99 ? '99+' : count}</span> : undefined
}

const ADMIN_WORKSPACE_NAV: NavItem = { to: '/admin', label: '工作台', icon: Activity }

export function getAdminNavGroups(hasUpdate: boolean, latestVersion?: string, pendingTickets = 0): NavGroup[] {
  return [
    {
      title: '用户与运营',
      icon: Users,
      items: [
        {
          to: '/admin/users',
          label: '用户管理',
          icon: Users,
          matchPaths: ['/admin/users', '/admin/user-groups'],
        },
        { to: '/admin/packages', label: '商品管理', icon: Package },
        {
          to: '/admin/codes',
          label: '码管理',
          icon: Ticket,
          matchPaths: ['/admin/codes', '/admin/point-codes', '/admin/reg-codes'],
        },
        { to: '/admin/orders', label: '订单管理', icon: Receipt },
        { to: '/admin/refunds', label: '退款审批', icon: RotateCcw },
      ],
    },
    {
      title: '网络与资源',
      icon: Waypoints,
      items: [
        { to: '/admin/routing', label: '分流规则', icon: GitBranch },
        {
          to: '/admin/servers',
          label: '服务器',
          icon: Server,
          matchPaths: ['/admin/servers', '/admin/monitor'],
        },
        { to: '/admin/singbox', label: '入站配置', icon: Sliders },
        { to: '/admin/nodes', label: '节点与分组', icon: Waypoints },
        { to: '/admin/certs', label: '证书中心', icon: FileCheck2 },
      ],
    },
    {
      title: '站点运营',
      icon: Settings,
      items: [
        { to: '/admin/setup', label: '配置向导', icon: Compass },
        {
          to: '/admin/content',
          label: '内容通知',
          badge: countBadge(pendingTickets, '待回复工单'),
          icon: Bell,
          matchPaths: [
            '/admin/content',
            '/admin/announcements',
            '/admin/manual-notifications',
            '/admin/tickets',
            '/admin/help',
          ],
        },
        {
          to: '/admin/settings',
          label: '系统管理',
          icon: Settings,
          matchPaths: ['/admin/settings', '/admin/api-tokens', '/admin/upstreams'],
        },
        {
          to: '/admin/update',
          label: '版本更新',
          icon: RefreshCw,
          badge: hasUpdate ? (
            <span
              className="qz881-new-release"
              title={latestVersion ? `有新版本 ${latestVersion}` : '有可安装新版本'}
              aria-label={latestVersion ? `有新版本 ${latestVersion}` : '有可安装新版本'}
            >
              <ArrowUp size={11} />
              NEW
            </span>
          ) : undefined,
        },
      ],
    },
  ]
}

interface WorkspaceShellProps {
  mode: 'user' | 'admin'
  children: React.ReactNode
}

export function WorkspaceShell({ mode, children }: WorkspaceShellProps) {
  const { user, isAdmin, logout } = useAuth()
  const { config } = useConfig()
  const { effectiveSiteTheme, trialSiteTheme, stopTrialSiteTheme } = useTheme()
  const location = useLocation()
  const navigate = useNavigate()

  const [mobileOpen, setMobileOpen] = useState(false)
  const [logoutOpen, setLogoutOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [indicators, setIndicators] = useState<{owner:string;unread:number;tickets:number}>()
  const owner = user ? `${mode}:${user.id}` : ''
  const showUnread = config.sidebar_show_unread !== false
  const showTickets = config.sidebar_show_tickets !== false
  const showUpdates = config.sidebar_show_updates !== false
  const unread = mode === 'user' && showUnread && indicators?.owner === owner ? indicators.unread : 0
  const pendingTickets = showTickets && indicators?.owner === owner ? indicators.tickets : 0

  useEffect(() => {
    if (!owner || (mode==='admin' && (!isAdmin || !showTickets)) || (mode==='user' && !showUnread && !showTickets)) return
    let timer: number | undefined
    let inFlight: AbortController | undefined
    const reload = () => {
      if (document.visibilityState === 'hidden') return
      if (timer != null) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        inFlight?.abort()
        const request = new AbortController()
        inFlight = request
        void apiGet<{unread?:number;tickets?:number}>(`/api/${mode}/sidebar-indicators`, {signal:request.signal})
          .then(result => {
            if (request.signal.aborted) return
            const count = (v?: number) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : 0
            setIndicators({owner,unread:count(result?.unread),tickets:count(result?.tickets)})
          })
          .catch(() => {
            if (!request.signal.aborted) setIndicators(prev => prev?.owner === owner ? undefined : prev)
          })
      }, 60)
    }
    reload()
    window.addEventListener(sidebarIndicatorsChanged, reload)
    window.addEventListener('focus', reload)
    document.addEventListener('visibilitychange', reload)
    return () => {
      if (timer != null) window.clearTimeout(timer)
      inFlight?.abort()
      window.removeEventListener(sidebarIndicatorsChanged, reload)
      window.removeEventListener('focus', reload)
      document.removeEventListener('visibilitychange', reload)
    }
  }, [owner, mode, isAdmin, showUnread, showTickets])

  const [updateInfo, setUpdateInfo] = useState<{ has: boolean; latest?: string; current?: string }>({
    has: false,
  })

  useEffect(() => {
    setMobileOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (mode !== 'admin' || !isAdmin || !showUpdates) return
    let active = true
    let checkedHere = false
    const onChecked = (event: Event) => {
      const result = (event as CustomEvent<{ update_available?: boolean; downloadable?: boolean; latest?: string; current?: string }>).detail
      if (!result?.current) return
      checkedHere = true
      setUpdateInfo({ has: result.update_available === true && result.downloadable === true, latest: result.latest, current: result.current })
    }
    window.addEventListener('qz:update-checked', onChecked)
    apiGet<{ update_available?: boolean; has_update?: boolean; downloadable?: boolean; latest?: string; current?: string }>(
      '/api/admin/update/check',
    )
      .then((res) => {
        if (active && !checkedHere && res?.current) {
          setUpdateInfo({
            has: Boolean(res.update_available || res.has_update) && res.downloadable === true,
            latest: res.latest,
            current: res.current,
          })
        }
      })
      .catch(() => {})
    return () => {
      active = false
      window.removeEventListener('qz:update-checked', onChecked)
    }
  }, [mode, isAdmin, showUpdates])

  const adminGroups = getAdminNavGroups(isAdmin && showUpdates && updateInfo.has, updateInfo.latest, isAdmin ? pendingTickets : 0)

  const isActive = (item: NavItem) => {
    const p = location.pathname
    if (item.to === '/admin') return p === '/admin'
    if (item.matchPaths) {
      return item.matchPaths.some((m) => p === m || p.startsWith(m + '/'))
    }
    return p === item.to || p.startsWith(item.to + '/')
  }

  const currentLabel =
    mode === 'admin'
      ? [ADMIN_WORKSPACE_NAV, ...adminGroups.flatMap((g) => g.items)].find((it) => isActive(it))?.label || '工作台'
      : USER_NAV_ITEMS.find((it) => isActive(it))?.label || '总览'

  const displayName = user?.nickname || user?.username || '用户'
  const avatarInitial = Array.from(displayName)[0].toUpperCase()
  const customNav = effectiveSiteTheme.layout.nav === 'top' ? 'top' : undefined
  const customDensity = effectiveSiteTheme.layout.density
  const customWidth = effectiveSiteTheme.layout.width === 'narrow' ? 'reading' : effectiveSiteTheme.layout.width
  const customCards = ({ '1': 'single', '2': 'double', '3': 'triple', auto: undefined } as const)[effectiveSiteTheme.layout.cards]


  const renderBrandCard = () => (
    <Link to="/" className="brand-card82 block text-inherit no-underline">
      <svg viewBox="0 0 170 90" aria-hidden="true">
        {Array.from({ length: 6 }, (_, t) => (
          <path
            key={t}
            d={`M-5 ${38 + t * 8}C40 ${88 + t * 7} 88 ${-15 + t * 8} 175 ${18 + t * 8}`}
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.22"
          />
        ))}
      </svg>
      <div className="relative flex items-center gap-2">
        <div className="brand-mark grid size-8 shrink-0 place-items-center rounded-lg overflow-hidden">
          {config.brand_icon_data_uri ? (
            <img
              src={config.brand_icon_data_uri}
              alt={config.site_name}
              className="h-full w-full object-contain"
            />
          ) : (
            <BrandMark name={config.site_name} size={32} className="border-0 bg-transparent text-current" />
          )}
        </div>
        <div className="min-w-0 font-semibold leading-tight">
          <span className="block truncate text-sm">{config.site_name || '轻舟'}</span>
          <small className="rail-meta block text-[10px] font-normal tracking-widest">
            QINGZHOU
          </small>
        </div>
      </div>
    </Link>
  )

  const renderNav = (onItemClick?: () => void) =>
    mode === 'admin' ? (
      <nav className="qz881-admin-nav" aria-label="管理导航">
        <Link
          to={ADMIN_WORKSPACE_NAV.to}
          onClick={onItemClick}
          aria-current={isActive(ADMIN_WORKSPACE_NAV) ? 'page' : undefined}
          className="qz881-nav-heading w-full rounded-[5px] transition-colors hover:bg-current/10 focus-visible:outline-2"
        >
          <Activity size={16} />
          {ADMIN_WORKSPACE_NAV.label}
        </Link>
        {adminGroups.map((group) => {
          const GroupIcon = group.icon
          return (
            <section key={group.title} aria-label={group.title}>
              <h2 className="qz881-nav-heading">
                <GroupIcon size={16} />
                {group.title}
              </h2>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const active = isActive(item)
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={onItemClick}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex min-h-7 w-full items-center gap-2 rounded-[5px] px-2.5 py-1 text-xs transition-colors',
                      )}
                    >
                      <span className="truncate">{item.label}</span>
                      {item.badge}
                    </Link>
                  )
                })}
              </div>
            </section>
          )
        })}
      </nav>
    ) : (
      <div className="grid gap-1" role="navigation" aria-label="用户导航">
        {USER_NAV_ITEMS.map((item) => {
          const Icon = item.icon!
          const active = isActive(item)
          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={onItemClick}
              aria-current={active ? 'page' : undefined}
              className="flex min-h-9 w-full items-center gap-2.5 rounded-[5px] px-2.5 py-1.5 text-xs transition-colors"
            >
              <Icon size={15} className="shrink-0 opacity-85" />
              <span className="truncate">{item.label}</span>
              {item.to === '/notices' ? countBadge(unread, '未读通知和公告') : item.to === '/tickets' ? countBadge(pendingTickets, '有未读回复的工单') : undefined}
            </Link>
          )
        })}
      </div>
    )

  const renderFooter = (onAction?: () => void) => (
    <footer className="sidebar-role85">
      {mode === 'user' && user?.staff_role && (
        <Button size="sm" variant="ghost" className="role-switch86 w-full justify-start gap-2"
          onClick={() => { onAction?.(); navigate('/operations') }}>
          <Shield size={15} />{user.staff_role === 'auditor' ? '只读审计' : '节点运维'}
        </Button>
      )}
      {(mode === 'admin' || isAdmin) && (
        <Button
          size="sm"
          variant="ghost"
          className="role-switch86 w-full justify-start gap-2"
          onClick={() => {
            onAction?.()
            navigate(mode === 'admin' ? '/dashboard' : '/admin')
          }}
        >
          {mode === 'admin' ? <UserIcon size={15} /> : <Shield size={15} />}
          {mode === 'admin' ? '返回用户端' : '进入管理端'}
        </Button>
      )}
      <Button
        className="mt-2 w-full justify-start gap-2"
        size="sm"
        variant="ghost"
        aria-label="退出登录"
        onClick={() => {
          onAction?.()
          setLogoutOpen(true)
        }}
      >
        <LogOut size={15} />
        退出登录
      </Button>
      <div className="rail-meta mt-2 text-xs tabular-nums">
        {mode === 'admin' ? updateInfo.current || config.app_version || '版本待检查' : '轻舟服务'}
      </div>
    </footer>
  )

  return (
    <div
      className="frame"
      data-custom-nav={customNav}
      data-custom-density={customDensity}
      data-custom-width={customWidth}
      data-custom-cards={customCards}
    >
      {/* 桌面端固定左侧栏：严格复用原型 .rail.desktoprail */}
      <aside className="rail desktoprail">
        {renderBrandCard()}
        {renderNav()}
        {renderFooter()}
      </aside>

      {/* 工作区 */}
      <div className="workspace">
        {trialSiteTheme && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-primary px-4 py-1.5 text-xs text-primary-foreground">
            <span>正在试用站点主题「{trialSiteTheme.name}」，退出试用即可恢复原站点主题。</span>
            <Button
              size="sm"
              variant="secondary"
              className="h-6 px-2 text-xs"
              onClick={stopTrialSiteTheme}
            >
              退出试用
            </Button>
          </div>
        )}

        <header className="topbar qz055-topbar flex items-center justify-between gap-2">
          <Button
            className="mobhead relative"
            size="icon"
            variant="ghost"
            aria-label="打开导航"
            onClick={() => setMobileOpen(true)}
          >
            <Menu size={18} />
            {mode === 'admin' && (pendingTickets > 0 || (showUpdates && updateInfo.has)) && <span className="absolute right-0 top-0 size-2 rounded-full bg-primary" title="有管理提醒" />}
          </Button>

          <span className="bcrumb text-xs text-muted-foreground">
            {config.site_name || '轻舟'} / {mode === 'admin' ? '管理工作台' : '个人工作台'} /{' '}
            <strong className="font-medium text-foreground">{currentLabel}</strong>
          </span>

          <div className="ml-auto flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="order-last size-8"
              onClick={() => setPaletteOpen(true)}
              aria-label="外观配色"
              title="外观配色"
            >
              <Palette size={15} />
            </Button>

            <Link
              to="/account"
              className="inline-flex items-center gap-2 rounded-md px-1.5 py-0.5 text-xs text-foreground no-underline hover:bg-muted"
              title={user?.username}
            >
              <span className="qz88-account-avatar inline-flex size-7 items-center justify-center rounded-full text-xs font-semibold">
                {avatarInitial}
              </span>
              <span className="hidden max-w-[8em] truncate sm:inline">
                {displayName}
              </span>
            </Link>
          </div>
        </header>

        <main className="content">
          <div className="pagein" key={location.pathname}>
            <ErrorBoundary>{children}</ErrorBoundary>
          </div>
        </main>
      </div>

      {/* 手机端用户底部 5 项导航栏（严格复用原型 .mobilebar） */}
      {mode === 'user' && (
        <nav className="mobilebar" aria-label="底部导航">
          {[
            { to: '/dashboard', label: '总览', icon: LayoutDashboard },
            { to: '/sub', label: '订阅', icon: Globe },
            { to: '/routing', label: '分流', icon: GitBranch },
            { to: '/account', label: '我的', icon: UserIcon },
          ].map((it) => {
            const Icon = it.icon
            const active = location.pathname === it.to
            return (
              <Button
                key={it.to}
                variant={active ? 'secondary' : 'ghost'}
                onClick={() => navigate(it.to)}
              >
                <Icon size={15} />
                {it.label}
              </Button>
            )
          })}
          <Button variant="ghost" className="relative" onClick={() => setMobileOpen(true)}>
            <Menu size={15} />
            菜单
            {unread + pendingTickets > 0 && <span className="absolute right-2 top-1 size-2 rounded-full bg-primary" title="有新消息" />}
          </Button>
        </nav>
      )}

      {/* 手机端抽屉导航：所有分组展开，内容应滚动而非压缩品牌卡与工具区 */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside
            data-slot="sheet-content"
            className="mobile-rail relative z-10 flex h-full w-[min(85vw,270px)] flex-col overflow-auto p-4 shadow-2xl [&>*]:shrink-0"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div data-slot="sheet-title" className="text-sm font-semibold">
                  工作台导航
                </div>
                <div className="rail-meta text-xs">
                  {mode === 'admin' ? '管理工作台' : '个人工作台'}
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label="关闭导航"
                onClick={() => setMobileOpen(false)}
              >
                <X size={16} />
              </Button>
            </div>
            {renderBrandCard()}
            {renderNav(() => setMobileOpen(false))}
            {renderFooter(() => setMobileOpen(false))}
          </aside>
        </div>
      )}

      <PaletteDialog open={paletteOpen} onOpenChange={setPaletteOpen} />

      <ConfirmDialog
        open={logoutOpen}
        onOpenChange={setLogoutOpen}
        title="是否退出登录？"
        description="退出后将返回首页。"
        confirmText="退出登录"
        cancelText="取消"
        destructive
        onConfirm={() => {
          setLogoutOpen(false)
          logout()
          navigate('/')
        }}
      />
    </div>
  )
}
