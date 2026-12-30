import React, { lazy, Suspense } from 'react'
import { HashRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { AuthProvider, useAuth } from '@/contexts/AuthContext'
import { ConfigProvider, useConfig } from '@/contexts/ConfigContext'
import { ThemeProvider, useTheme } from '@/contexts/ThemeContext'
import { ToastProvider } from '@/contexts/ToastContext'
import { WorkspaceShell } from '@/components/shared/WorkspaceShell'
import { LoadingState } from '@/components/shared/EmptyState'

import { PublicHome } from '@/pages/PublicHome'
import { StealthHome } from '@/pages/StealthHome'
import { OAuthCallback } from '@/pages/OAuthCallback'
const UserDashboard = lazy(() => import('@/pages/user/UserDashboard').then(page => ({ default: page.UserDashboard })))
const UserSub = lazy(() => import('@/pages/user/UserSub').then(page => ({ default: page.UserSub })))
const UserRouting = lazy(() => import('@/pages/user/UserRouting').then(page => ({ default: page.UserRouting })))
const UserShop = lazy(() => import('@/pages/user/UserShop').then(page => ({ default: page.UserShop })))
const UserOrders = lazy(() => import('@/pages/user/UserOrders').then(page => ({ default: page.UserOrders })))
const UserPoints = lazy(() => import('@/pages/user/UserPoints').then(page => ({ default: page.UserPoints })))
const UserNotices = lazy(() => import('@/pages/user/UserNotices').then(page => ({ default: page.UserNotices })))
const UserHelp = lazy(() => import('@/pages/user/UserHelp').then(page => ({ default: page.UserHelp })))
const UserAccount = lazy(() => import('@/pages/user/UserAccount').then(page => ({ default: page.UserAccount })))

const StaffConsole = lazy(() => import('@/pages/admin/StaffConsole').then(page => ({ default: page.StaffConsole })))
const AdminOverview = lazy(() => import('@/pages/admin/AdminOverview').then(page => ({ default: page.AdminOverview })))
const AdminUsers = lazy(() => import('@/pages/admin/AdminUsers').then(page => ({ default: page.AdminUsers })))
const AdminPackages = lazy(() => import('@/pages/admin/AdminPackages').then(page => ({ default: page.AdminPackages })))
const AdminCodes = lazy(() => import('@/pages/admin/AdminCodes').then(page => ({ default: page.AdminCodes })))
const AdminOrders = lazy(() => import('@/pages/admin/AdminOrders').then(page => ({ default: page.AdminOrders })))
const AdminRefunds = lazy(() => import('@/pages/admin/AdminRefunds').then(page => ({ default: page.AdminRefunds })))
const AdminRouting = lazy(() => import('@/pages/admin/AdminRouting').then(page => ({ default: page.AdminRouting })))
const AdminServers = lazy(() => import('@/pages/admin/AdminServers').then(page => ({ default: page.AdminServers })))
const AdminSingbox = lazy(() => import('@/pages/admin/AdminSingbox').then(page => ({ default: page.AdminSingbox })))
const AdminNodes = lazy(() => import('@/pages/admin/AdminNodes').then(page => ({ default: page.AdminNodes })))
const AdminCerts = lazy(() => import('@/pages/admin/AdminCerts').then(page => ({ default: page.AdminCerts })))
const AdminSetup = lazy(() => import('@/pages/admin/AdminSetup').then(page => ({ default: page.AdminSetup })))
const AdminContent = lazy(() => import('@/pages/admin/AdminContent').then(page => ({ default: page.AdminContent })))
const AdminUpstreams = lazy(() => import('@/pages/admin/AdminUpstreams').then(page => ({ default: page.AdminUpstreams })))
const AdminSettings = lazy(() => import('@/pages/admin/AdminSettings').then(page => ({ default: page.AdminSettings })))
const AdminUpdate = lazy(() => import('@/pages/admin/AdminUpdate').then(page => ({ default: page.AdminUpdate })))

// 未登录用户被受保护页面挡回时该去哪里。
//
// 默认是 /?login=1（直接弹出登录框）。但访客首页伪装开启时，这条默认路径会把真实
// 首页和登录框直接摆给任何随手输入 /#/admin 的陌生人，伪装就白做了——此时回到伪装页，
// 管理员仍有隐藏登录入口与手输 /?login=1 两条路可走。
function useLoginRedirectTarget(): string | null {
  const { config, configLoaded } = useConfig()
  const { isLoggedIn } = useAuth()
  if (configLoaded === false) return null // 配置未落地前不决定去向，否则会先跳错一次
  const disguised = Boolean(config.stealth_homepage?.enabled) && !isLoggedIn
  return disguised ? '/' : '/?login=1'
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { loaded, isLoggedIn } = useAuth()
  const loginTarget = useLoginRedirectTarget()
  if (!loaded) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background">
        <LoadingState text="正在恢复会话…" />
      </div>
    )
  }
  if (!isLoggedIn) return loginTarget === null ? null : <Navigate to={loginTarget} replace />
  return <>{children}</>
}

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { loaded, isLoggedIn, isAdmin, user } = useAuth()
  const location = useLocation()
  const loginTarget = useLoginRedirectTarget()
  if (!loaded) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background">
        <LoadingState text="正在校验权限…" />
      </div>
    )
  }
  if (!isLoggedIn) return loginTarget === null ? null : <Navigate to={loginTarget} replace />
  if (!isAdmin) return <Navigate to={user?.staff_role ? "/operations" : "/"} replace />
  if (location.pathname === '/admin' && new URLSearchParams(location.search).get('checklist') === '1') {
    return <Navigate to="/admin/setup" replace />
  }
  return <>{children}</>
}

function UserRoute({ element }: { element: React.ReactNode }) {
  return (
    <RequireAuth>
      <WorkspaceShell mode="user"><Suspense fallback={<LoadingState text="正在加载页面…" />}>{element}</Suspense></WorkspaceShell>
    </RequireAuth>
  )
}

function AdminRoute({ element }: { element: React.ReactNode }) {
  return (
    <RequireAdmin>
      <WorkspaceShell mode="admin"><Suspense fallback={<LoadingState text="正在加载页面…" />}>{element}</Suspense></WorkspaceShell>
    </RequireAdmin>
  )
}

// 隐藏的登录入口（issue #265）。管理员可在设置里指定一条路径（如 /#/portal-8f3a），
// 只有知道该路径的人才会看到登录框。路径不合法或未配置时不注册任何东西，
// 访问它就落到通配路由回首页，与任何不存在的地址没有区别。
function StealthLoginDoor() {
  const { config } = useConfig()
  const { loaded, isLoggedIn } = useAuth()
  const navigate = useNavigate()
  const stealth = config.stealth_homepage
  const [authOpen, setAuthOpen] = React.useState(true)
  if (!stealth?.enabled || !stealth.login_path) return <Navigate to="/" replace />
  React.useEffect(() => {
    if (loaded && isLoggedIn) navigate('/dashboard', { replace: true })
  }, [loaded, isLoggedIn, navigate])
  return <StealthHome onOpenLogin={() => setAuthOpen(true)} autoOpenLogin={authOpen} />
}


// 把管理员配置的暗门路径转成 react-router 可匹配的绝对路径。
function stealthLoginRoute(configured?: string): string | null {
  const raw = (configured || '').trim()
  if (!raw || !raw.startsWith('/') || raw === '/') return null
  const trimmed = raw.replace(/\/+$/, '')
  if (!/^\/[A-Za-z0-9._\-/]+$/.test(trimmed) || trimmed.includes('..')) return null
  return trimmed
}

export function AppRoutes() {
  const { config } = useConfig()
  const loginDoor = config.stealth_homepage?.enabled ? stealthLoginRoute(config.stealth_homepage.login_path) : null
  return (
    <Routes>
      <Route path="/" element={<PublicHome />} />
      {loginDoor && <Route path={loginDoor} element={<StealthLoginDoor />} />}
      <Route path="/oauth2/callback" element={<OAuthCallback />} />

      {/* 用户端工作台 */}
      <Route path="/operations" element={<UserRoute element={<StaffConsole />} />} />
      <Route path="/dashboard" element={<UserRoute element={<UserDashboard />} />} />
      <Route path="/sub" element={<UserRoute element={<UserSub />} />} />
      <Route path="/routing" element={<UserRoute element={<UserRouting />} />} />
      <Route path="/shop" element={<UserRoute element={<UserShop />} />} />
      <Route path="/orders" element={<UserRoute element={<UserOrders />} />} />
      <Route path="/points" element={<UserRoute element={<UserPoints />} />} />
      <Route path="/notices" element={<UserRoute element={<UserNotices key="notices" />} />} />
      <Route path="/tickets" element={<UserRoute element={<UserNotices key="tickets" ticketsOnly />} />} />
      <Route path="/help" element={<UserRoute element={<UserHelp />} />} />
      <Route path="/account" element={<UserRoute element={<UserAccount />} />} />

      {/* 管理端工作台（13+ 一级入口及旧路径平滑兼容） */}
      <Route path="/admin" element={<AdminRoute element={<AdminOverview />} />} />
      <Route path="/admin/users" element={<AdminRoute element={<AdminUsers />} />} />
      <Route path="/admin/user-groups" element={<AdminRoute element={<AdminUsers />} />} />
      <Route path="/admin/packages" element={<AdminRoute element={<AdminPackages />} />} />
      <Route path="/admin/codes" element={<AdminRoute element={<AdminCodes />} />} />
      <Route path="/admin/point-codes" element={<AdminRoute element={<AdminCodes />} />} />
      <Route path="/admin/reg-codes" element={<AdminRoute element={<AdminCodes />} />} />
      <Route path="/admin/orders" element={<AdminRoute element={<AdminOrders />} />} />
      <Route path="/admin/refunds" element={<AdminRoute element={<AdminRefunds />} />} />
      <Route path="/admin/routing" element={<AdminRoute element={<AdminRouting />} />} />
      <Route path="/admin/servers" element={<AdminRoute element={<AdminServers />} />} />
      <Route path="/admin/monitor" element={<AdminRoute element={<AdminServers />} />} />
      <Route path="/admin/monitor/:id" element={<AdminRoute element={<AdminServers />} />} />
      <Route path="/admin/singbox" element={<AdminRoute element={<AdminSingbox />} />} />
      <Route path="/admin/nodes" element={<AdminRoute element={<AdminNodes />} />} />
      <Route path="/admin/certs" element={<AdminRoute element={<AdminCerts />} />} />
      <Route path="/admin/setup" element={<AdminRoute element={<AdminSetup />} />} />
      <Route path="/admin/content" element={<AdminRoute element={<AdminContent />} />} />
      <Route path="/admin/announcements" element={<AdminRoute element={<AdminContent />} />} />
      <Route path="/admin/manual-notifications" element={<AdminRoute element={<AdminContent />} />} />
      <Route path="/admin/tickets" element={<AdminRoute element={<AdminContent />} />} />
      <Route path="/admin/help" element={<AdminRoute element={<AdminContent />} />} />
      <Route path="/admin/settings" element={<AdminRoute element={<AdminSettings />} />} />
      <Route path="/admin/api-tokens" element={<AdminRoute element={<AdminSettings />} />} />
      <Route path="/admin/upstreams" element={<AdminRoute element={<AdminUpstreams />} />} />
      <Route path="/admin/update" element={<AdminRoute element={<AdminUpdate />} />} />

      <Route path="*" element={<HomeRedirect />} />
    </Routes>
  )
}

// 未知路径回首页，但保留查询串——否则管理员配置的隐藏登录入口（如 /#/portal-8f3a?…）
// 与 /?login=1 这类带参数的深链会被 Navigate to="/" 悄悄丢掉。
function HomeRedirect() {
  const { search } = useLocation()
  // /api/config 落地前不能跳：隐藏登录入口这条路由只有在拿到配置后才注册，
  // 提前跳走会把 #/portal-8f3a 换成 #/，管理员就永远进不了自己的登录页。
  const { configLoaded } = useConfig()
  if (configLoaded === false) return null
  return <Navigate to={{ pathname: '/', search }} replace />
}

function SiteLayoutBridge() {
  const { config } = useConfig()
  const { syncSiteTheme } = useTheme()
  React.useEffect(() => {
    if (config.site_layout !== undefined) {
      try { syncSiteTheme(config.site_layout) } catch { syncSiteTheme(null) }
    }
  }, [config.site_layout, syncSiteTheme])
  return null
}

export default function App() {
  return (
    <ThemeProvider>
      <ConfigProvider>
        <SiteLayoutBridge />
        <AuthProvider>
          <ToastProvider>
            <HashRouter>
              <AppRoutes />
            </HashRouter>
          </ToastProvider>
        </AuthProvider>
      </ConfigProvider>
    </ThemeProvider>
  )
}
