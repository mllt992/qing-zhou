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
  HelpCircle,
  KeyRound,
  LayoutDashboard,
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
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface NavItem {
  to: string
  label: string
  icon: React.ComponentType<{ className?: string }>
  matchPaths?: string[]
  badge?: React.ReactNode
}

export interface NavGroup {
  title: string
  items: NavItem[]
}

export const USER_NAV_GROUPS: NavGroup[] = [
  {
    title: '我的服务',
    items: [
      { to: '/dashboard', label: '账户概览', icon: LayoutDashboard },
      { to: '/sub', label: '订阅与节点', icon: Globe },
      { to: '/routing', label: '分流规则', icon: GitBranch },
    ],
  },
  {
    title: '商店与账务',
    items: [
      { to: '/shop', label: '积分商城', icon: ShoppingBag },
      { to: '/orders', label: '我的订单', icon: Receipt },
      { to: '/points', label: '积分记录', icon: CreditCard },
    ],
  },
  {
    title: '支持与账户',
    items: [
      { to: '/notices', label: '公告与工单', icon: Bell },
      { to: '/help', label: '帮助文档', icon: BookOpen },
      { to: '/account', label: '账户安全', icon: UserIcon },
    ],
  },
]

export function getAdminNavGroups(hasUpdate: boolean): NavGroup[] {
  return [
    {
      title: '工作台',
      items: [{ to: '/admin', label: '运营工作台', icon: Activity, matchPaths: ['/admin'] }],
    },
    {
      title: '用户与运营',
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
      items: [
        { to: '/admin/setup', label: '配置向导', icon: Compass },
        {
          to: '/admin/content',
          label: '内容通知',
          icon: Bell,
          matchPaths: [
            '/admin/content',
            '/admin/announcements',
            '/admin/manual-notifications',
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
              aria-label="有可安装新版本"
              className="inline-flex items-center gap-0.5 rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold leading-none text-primary-foreground"
            >
              <ArrowUp className="h-2.5 w-2.5" />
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
  const [hasUpdate, setHasUpdate] = useState(false)

  useEffect(() => {
    setMobileOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (mode !== 'admin' || !isAdmin) return
    let active = true
    apiGet<{ has_update?: boolean; update_available?: boolean }>('/api/admin/update/check')
      .then((res) => {
        if (active && res) {
          setHasUpdate(Boolean(res.has_update || res.update_available))
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [mode, isAdmin])

  const groups = mode === 'admin' ? getAdminNavGroups(hasUpdate) : USER_NAV_GROUPS

  const isActive = (item: NavItem) => {
    const p = location.pathname
    if (item.to === '/admin') return p === '/admin'
    if (item.matchPaths) {
      return item.matchPaths.some((m) => p === m || p.startsWith(m + '/'))
    }
    return p === item.to || p.startsWith(item.to + '/')
  }

  const avatarInitial = (user?.username || '用户').slice(0, 1).toUpperCase()
  const isTopNav = effectiveSiteTheme.layout.nav === 'top'

  const renderNavGroups = (onItemClick?: () => void) => (
    <nav aria-label={mode === 'admin' ? '管理端主导航' : '用户端主导航'} className="space-y-4">
      {groups.map((group) => (
        <div key={group.title} className="space-y-1">
          <div className="px-2.5 text-[11px] font-semibold tracking-wide text-muted-foreground">
            {group.title}
          </div>
          <ul className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon
              const active = isActive(item)
              return (
                <li key={item.to}>
                  <Link
                    to={item.to}
                    onClick={onItemClick}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'flex min-h-9 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors',
                      active
                        ? 'bg-[var(--nav-active-bg)] font-medium text-[var(--nav-active-fg)]'
                        : 'text-[var(--nav-ink)] hover:bg-muted/80',
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0 opacity-80" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge}
                  </Link>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </nav>
  )

  return (
    <div className="min-h-dvh bg-background text-foreground">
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

      {/* 顶部栏 */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-card/95 px-3 backdrop-blur-xs sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            onClick={() => setMobileOpen(true)}
            aria-label="打开导航菜单"
          >
            <Menu className="h-5 w-5" />
          </Button>
          <Link to="/" className="flex items-center gap-2 text-foreground">
            <BrandMark iconUri={config.brand_icon_data_uri} name={config.site_name} size={28} />
            <span className="truncate text-sm font-semibold tracking-tight">
              {config.site_name || '轻舟'}
            </span>
          </Link>
          <span className="hidden rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground sm:inline-flex">
            {mode === 'admin' ? '管理工作台' : '用户工作台'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          {mode === 'admin' ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/dashboard')}
              title="返回用户端"
              aria-label="返回用户端"
            >
              <UserIcon className="h-4 w-4" />
              <span className="hidden sm:inline">返回用户端</span>
            </Button>
          ) : (
            isAdmin && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => navigate('/admin')}
                title="进入管理端"
                aria-label="进入管理端"
              >
                <Shield className="h-4 w-4" />
                <span className="hidden sm:inline">管理端</span>
              </Button>
            )
          )}

          <Button
            variant="ghost"
            size="icon"
            onClick={() => setPaletteOpen(true)}
            aria-label="个人配色设置"
            title="个人配色"
          >
            <Palette className="h-4 w-4" />
          </Button>

          <Link
            to="/account"
            className="flex items-center gap-2 rounded-md border border-border bg-card px-2 py-1 text-xs hover:bg-muted"
            title={user?.username}
          >
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-border bg-muted text-xs font-semibold text-foreground">
              {avatarInitial}
            </span>
            <span className="hidden max-w-[100px] truncate font-medium sm:inline">
              {user?.username || '用户'}
            </span>
          </Link>

          <Button
            variant="ghost"
            size="icon"
            onClick={() => setLogoutOpen(true)}
            aria-label="退出登录"
            title="退出登录"
          >
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </header>

      {/* 顶部导航模式（站点主题包可选） */}
      {isTopNav && (
        <div className="hidden border-b border-border bg-[var(--nav)] px-5 py-2 lg:block">
          <div className="mx-auto flex max-w-[var(--work-max-width)] flex-wrap items-center gap-4">
            {groups.map((g) => (
              <div key={g.title} className="flex items-center gap-1">
                <span className="mr-1 text-[11px] font-medium text-muted-foreground">{g.title}:</span>
                {g.items.map((item) => {
                  const active = isActive(item)
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'inline-flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors',
                        active
                          ? 'bg-[var(--nav-active-bg)] font-medium text-[var(--nav-active-fg)]'
                          : 'text-[var(--nav-ink)] hover:bg-muted',
                      )}
                    >
                      {item.label}
                      {item.badge}
                    </Link>
                  )
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 主体：桌面固定侧栏（所有分组默认展开且不可折叠）+ 工作区 */}
      <div className="flex min-h-[calc(100dvh-3.5rem)]">
        {!isTopNav && (
          <aside className="hidden w-56 shrink-0 border-r border-border bg-[var(--nav)] px-3 py-4 lg:block">
            <div className="sticky top-[4.5rem] max-h-[calc(100dvh-5.5rem)] overflow-y-auto pr-1">
              {renderNavGroups()}
            </div>
          </aside>
        )}

        <main className="min-w-0 flex-1 px-3 py-4 sm:px-6 sm:py-5">
          <div className="mx-auto w-full max-w-[var(--work-max-width)]">{children}</div>
        </main>
      </div>

      {/* 手机端导航抽屉：打开后所有分组全部展开且不可折叠 */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-border bg-[var(--nav)] shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-border px-4">
              <div className="flex items-center gap-2">
                <BrandMark iconUri={config.brand_icon_data_uri} name={config.site_name} size={26} />
                <span className="text-sm font-semibold">{config.site_name || '轻舟'}</span>
              </div>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setMobileOpen(false)}
                aria-label="关闭导航菜单"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
              {renderNavGroups(() => setMobileOpen(false))}
            </div>
          </aside>
        </div>
      )}

      {/* 个人配色弹窗 */}
      <PaletteDialog open={paletteOpen} onOpenChange={setPaletteOpen} />

      {/* 退出登录确认 */}
      <ConfirmDialog
        open={logoutOpen}
        onOpenChange={setLogoutOpen}
        title="是否退出登录？"
        description="退出后将清除当前会话，需要重新登录后才能访问工作台。"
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
