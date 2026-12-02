/**
 * [INPUT]: depends on react-router-dom, HeroUI Button/Drawer/Dropdown/Input/Kbd/Modal/SearchField, navigationConfig, auth/config stores
 * [OUTPUT]: exports DashboardLayout console shell with role switcher, collapsible sidebar groups, drawer search, and Ctrl+K command jump
 * [POS]: authenticated console shell separating user service and admin management portals
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Button, Drawer, Dropdown, Input, Kbd, Modal, SearchField } from '@heroui/react'
import { ChevronRight, LogOut, Menu, Search, User as UserIcon } from 'lucide-react'
import { useAuthStore } from '@/stores/auth'
import { useConfigStore } from '@/stores/config'
import { BrandMark } from './BrandMark'
import { ThemeControls } from './ThemeControls'
import {
  ADMIN_COLLAPSIBLE,
  ADMIN_PINNED,
  USER_COLLAPSIBLE,
  USER_FOOTER,
  USER_PINNED,
  getRoleSearchCatalog,
  isAdminPath,
  isNavItemActive,
  resolvePageTitle,
  type NavGroup,
  type NavItem,
} from './navigationConfig'

export function DashboardLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const user = useAuthStore((s) => s.user)
  const logout = useAuthStore((s) => s.logout)
  const config = useConfigStore((s) => s.config)

  const isAdmin = Boolean(user?.is_admin)
  const routeIsAdmin = isAdmin && isAdminPath(location.pathname)

  const [menuMode, setMenuMode] = useState<'user' | 'admin'>(routeIsAdmin ? 'admin' : 'user')
  const prevRouteIsAdminRef = useRef(routeIsAdmin)

  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set())
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerQuery, setDrawerQuery] = useState('')
  const [cmdOpen, setCmdOpen] = useState(false)
  const [query, setQuery] = useState('')

  // Follow URL boundary transitions (bookmarks, direct links, back/forward) without locking switcher clicks
  useEffect(() => {
    if (!isAdmin) {
      setMenuMode('user')
      prevRouteIsAdminRef.current = false
      return
    }
    if (prevRouteIsAdminRef.current !== routeIsAdmin) {
      setMenuMode(routeIsAdmin ? 'admin' : 'user')
      prevRouteIsAdminRef.current = routeIsAdmin
    }
  }, [isAdmin, routeIsAdmin])

  const effectiveMode: 'user' | 'admin' = isAdmin ? menuMode : 'user'

  const allCollapsible = useMemo(
    () => (effectiveMode === 'admin' ? ADMIN_COLLAPSIBLE : USER_COLLAPSIBLE),
    [effectiveMode],
  )

  // Ensure the group owning the active route opens automatically on load or route change
  useEffect(() => {
    const groups = [...USER_COLLAPSIBLE, ...ADMIN_COLLAPSIBLE]
    const match = groups.find((g) => g.items.some((item) => isNavItemActive(item, location.pathname)))
    if (match) {
      setExpandedGroups((prev) => {
        if (prev.has(match.id)) return prev
        const next = new Set(prev)
        next.add(match.id)
        return next
      })
    }
  }, [location.pathname])

  const roleCatalog = useMemo(() => getRoleSearchCatalog(isAdmin), [isAdmin])

  const currentTitle = useMemo(
    () => resolvePageTitle(location.pathname, isAdmin, config.site_name),
    [location.pathname, isAdmin, config.site_name],
  )

  const filterCatalog = (raw: string, limit = 12) => {
    const q = raw.trim().toLowerCase()
    if (!q) return roleCatalog.slice(0, limit)
    return roleCatalog.filter(
      (r) =>
        r.label.toLowerCase().includes(q) ||
        r.path.toLowerCase().includes(q) ||
        (r.keywords || []).some((kw) => kw.toLowerCase().includes(q)),
    )
  }

  const filteredCmdRoutes = useMemo(() => filterCatalog(query, 12), [roleCatalog, query])
  const filteredDrawerRoutes = useMemo(() => filterCatalog(drawerQuery, 32), [roleCatalog, drawerQuery])

  function go(path: string) {
    setDrawerOpen(false)
    setDrawerQuery('')
    setCmdOpen(false)
    setQuery('')
    if (path === '/help' && config.help_docs_mode === 'external' && config.help_docs_url) {
      try {
        const u = new URL(config.help_docs_url.trim())
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          window.open(u.href, '_blank', 'noopener,noreferrer')
          return
        }
      } catch {}
    }
    navigate(path)
  }

  function toggleGroup(id: string) {
    setExpandedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCmdOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  function renderNavLink(item: NavItem, indented = false) {
    const active = isNavItemActive(item, location.pathname)
    const Icon = item.icon
    const externalHelp = item.path === '/help' && config.help_docs_mode === 'external' && Boolean(config.help_docs_url)

    return (
      <Link
        key={item.path}
        to={item.path}
        aria-current={active ? 'page' : undefined}
        onClick={(e) => {
          if (externalHelp) {
            e.preventDefault()
          }
          setDrawerOpen(false)
          setDrawerQuery('')
          if (externalHelp) go(item.path)
        }}
        className={`flex w-full items-center gap-2.5 rounded-full py-2 text-[13px] transition-colors ${
          indented ? 'pr-3 pl-9' : 'px-3.5'
        } ${
          active
            ? 'bg-default font-semibold text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
            : 'font-medium text-muted hover:bg-surface-secondary hover:text-foreground'
        }`}
      >
        <Icon className="h-4 w-4 shrink-0" />
        <span className="truncate">{item.label}</span>
      </Link>
    )
  }

  function renderCollapsibleGroup(group: NavGroup) {
    const isOpen = expandedGroups.has(group.id)
    const Icon = group.icon
    return (
      <div key={group.id} className="space-y-0.5">
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() => toggleGroup(group.id)}
          className="flex w-full cursor-pointer items-center justify-between rounded-full px-3.5 py-2 text-left text-[13px] font-medium text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <Icon className="h-4 w-4 shrink-0" />
            <span className="truncate">{group.title}</span>
          </span>
          <ChevronRight
            className={`h-3.5 w-3.5 shrink-0 text-muted transition-transform ${isOpen ? 'rotate-90' : ''}`}
          />
        </button>
        {isOpen ? (
          <div className="flex flex-col gap-0.5">{group.items.map((item) => renderNavLink(item, true))}</div>
        ) : null}
      </div>
    )
  }

  function SidebarBody({ mobile = false }: { mobile?: boolean }) {
    const pinned = effectiveMode === 'admin' ? ADMIN_PINNED : USER_PINNED
    const showDrawerSearch = mobile && drawerQuery.trim().length > 0

    return (
      <div className="flex h-full flex-col">
        <Link
          to="/"
          onClick={() => {
            setDrawerOpen(false)
            setDrawerQuery('')
          }}
          className="flex h-16 shrink-0 items-center gap-3 border-b border-separator px-4 text-left transition-opacity hover:opacity-85"
        >
          <BrandMark size={32} />
          <div className="min-w-0">
            <div className="truncate text-sm font-bold tracking-tight text-foreground">
              {config.site_name || '轻舟'}
            </div>
            <div className="text-[11px] font-medium text-muted">站点首页</div>
          </div>
        </Link>

        {mobile ? (
          <div className="border-b border-separator px-3 py-2.5">
            <SearchField aria-label="搜索导航页面" value={drawerQuery} onChange={setDrawerQuery} fullWidth>
              <Input placeholder="搜索页面..." />
            </SearchField>
          </div>
        ) : null}

        {isAdmin && !showDrawerSearch ? (
          <div className="px-3 pt-3">
            <div
              role="group"
              aria-label="导航视角"
              className="grid grid-cols-2 gap-1 rounded-full border border-border bg-surface-secondary/80 p-0.5 text-xs"
            >
              <button
                type="button"
                aria-pressed={effectiveMode === 'user'}
                onClick={() => setMenuMode('user')}
                className={`cursor-pointer rounded-full py-1.5 font-medium transition-colors ${
                  effectiveMode === 'user' ? 'bg-segment font-semibold text-segment-foreground shadow-xs' : 'text-muted hover:text-foreground'
                }`}
              >
                个人服务
              </button>
              <button
                type="button"
                aria-pressed={effectiveMode === 'admin'}
                onClick={() => setMenuMode('admin')}
                className={`cursor-pointer rounded-full py-1.5 font-medium transition-colors ${
                  effectiveMode === 'admin' ? 'bg-segment font-semibold text-segment-foreground shadow-xs' : 'text-muted hover:text-foreground'
                }`}
              >
                面板管理
              </button>
            </div>
          </div>
        ) : null}

        <nav aria-label="主导航" className="flex flex-1 flex-col overflow-y-auto px-2.5 py-3">
          {showDrawerSearch ? (
            <div className="flex flex-col gap-0.5">
              {filteredDrawerRoutes.length === 0 ? (
                <div className="py-8 text-center text-xs text-muted">未找到匹配页面</div>
              ) : (
                filteredDrawerRoutes.map((item) => renderNavLink(item))
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-0.5">
                {pinned.map((item) => renderNavLink(item))}
                {allCollapsible.map((group) => renderCollapsibleGroup(group))}
              </div>

              {effectiveMode === 'user' ? (
                <div className="mt-auto border-t border-separator pt-2.5">
                  <div className="flex flex-col gap-0.5">{USER_FOOTER.map((item) => renderNavLink(item))}</div>
                </div>
              ) : null}
            </>
          )}
        </nav>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen bg-transparent text-foreground">
      {/* Desktop Sticky Sidebar */}
      <aside className="qz-shell-sidebar sticky top-0 hidden h-screen w-60 shrink-0 border-r border-separator md:block">
        <SidebarBody />
      </aside>

      {/* Mobile Drawer */}
      <Drawer isOpen={drawerOpen} onOpenChange={setDrawerOpen}>
        <Drawer.Backdrop variant="blur">
          <Drawer.Content placement="left">
            <Drawer.Dialog className="h-full w-64 max-w-[85vw] bg-surface p-0 sm:w-64">
              <SidebarBody mobile />
            </Drawer.Dialog>
          </Drawer.Content>
        </Drawer.Backdrop>
      </Drawer>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="qz-shell-header sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-separator px-3 sm:gap-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label="打开导航菜单"
              className="md:hidden"
              onPress={() => setDrawerOpen(true)}
            >
              <Menu className="h-4 w-4" />
            </Button>
            <h1 className="truncate text-sm font-semibold tracking-tight text-foreground sm:text-base">
              {currentTitle}
            </h1>
          </div>

          <button
            type="button"
            onClick={() => setCmdOpen(true)}
            className="hidden h-8 w-56 cursor-pointer items-center justify-between rounded-lg border border-border bg-surface px-3 text-xs text-muted transition-colors hover:border-accent/40 hover:text-foreground sm:flex lg:w-72"
          >
            <span className="flex items-center gap-2">
              <Search className="h-3.5 w-3.5" />
              快速跳转功能...
            </span>
            <Kbd>
              <Kbd.Abbr keyValue="command" />
              <Kbd.Content>K</Kbd.Content>
            </Kbd>
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            <div className="lg:hidden">
              <ThemeControls compact />
            </div>
            <div className="hidden lg:block">
              <ThemeControls />
            </div>

            <Dropdown>
              <Button
                size="sm"
                variant="outline"
                aria-label={`账户菜单：${user?.username || '账户'}`}
                className="h-8 shrink-0 px-2"
              >
                <UserIcon className="h-3.5 w-3.5" />
                <span className="hidden max-w-24 truncate sm:inline">{user?.username || '账户'}</span>
              </Button>
              <Dropdown.Popover placement="bottom end">
                <Dropdown.Menu
                  aria-label="账户操作"
                  onAction={(k) => {
                    const v = String(k)
                    if (v === '__logout') {
                      logout()
                      navigate('/')
                    } else {
                      go(v)
                    }
                  }}
                >
                  <Dropdown.Item id="/account" textValue="账户设置">
                    账户设置
                  </Dropdown.Item>
                  <Dropdown.Item id="__logout" variant="danger" textValue="退出登录">
                    <LogOut className="h-3.5 w-3.5" />
                    退出登录
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>

      {/* Ctrl+K Quick Jump Modal */}
      <Modal isOpen={cmdOpen} onOpenChange={setCmdOpen}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="md" placement="top">
            <Modal.Dialog className="mt-12 border border-border bg-overlay shadow-overlay">
              <Modal.Header className="pb-2">
                <Modal.Heading className="text-sm font-semibold">快速跳转</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="pb-4">
                <SearchField aria-label="搜索功能" value={query} onChange={setQuery} autoFocus fullWidth>
                  <Input
                    placeholder="输入页面名称、别名或路径（回车打开第一项）..."
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && filteredCmdRoutes[0]) {
                        go(filteredCmdRoutes[0].path)
                      }
                    }}
                  />
                </SearchField>
                <div className="mt-3 flex max-h-72 flex-col gap-1 overflow-y-auto">
                  {filteredCmdRoutes.length === 0 ? (
                    <div className="py-6 text-center text-xs text-muted">未找到匹配的页面</div>
                  ) : (
                    filteredCmdRoutes.map((r) => {
                      const Icon = r.icon
                      return (
                        <button
                          key={r.path}
                          type="button"
                          onClick={() => go(r.path)}
                          className="flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-surface-secondary"
                        >
                          <span className="flex items-center gap-2.5 font-medium text-foreground">
                            <Icon className="h-4 w-4 text-muted" />
                            {r.label}
                          </span>
                          <span className="font-mono text-xs text-muted">{r.path}</span>
                        </button>
                      )
                    })
                  )}
                </div>
              </Modal.Body>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </div>
  )
}
