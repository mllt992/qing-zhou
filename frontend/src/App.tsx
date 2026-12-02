/**
 * [INPUT]: depends on react lazy/Suspense, react-router-dom, auth/config/theme stores, DashboardLayout, ToastProvider, and all 31 lazily loaded Phase 1-3 views
 * [OUTPUT]: exports App root router with code splitting, auth, and admin guards
 * [POS]: application route coordinator matching upstream qing-zhou route map
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { Suspense, lazy, useEffect } from 'react'
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Spinner } from '@heroui/react'
import { DashboardLayout } from '@/components/DashboardLayout'
import { AppToastProvider } from '@/components/ui/ToastProvider'
import { useAuthStore } from '@/stores/auth'
import { useConfigStore } from '@/stores/config'
import '@/stores/theme'

const MonitorView = lazy(() => import('@/views/MonitorView').then((m) => ({ default: m.MonitorView })))
const OAuthCallbackView = lazy(() =>
  import('@/views/OAuthCallbackView').then((m) => ({ default: m.OAuthCallbackView })),
)
const UserDashboardView = lazy(() =>
  import('@/views/UserDashboardView').then((m) => ({ default: m.UserDashboardView })),
)
const AdminOverviewView = lazy(() =>
  import('@/views/AdminOverviewView').then((m) => ({ default: m.AdminOverviewView })),
)

// Phase 2 User Portal (7/7 complete)
const UserSubView = lazy(() => import('@/views/user/UserSubView').then((m) => ({ default: m.UserSubView })))
const UserShopView = lazy(() => import('@/views/user/UserShopView').then((m) => ({ default: m.UserShopView })))
const UserOrdersView = lazy(() => import('@/views/user/UserOrdersView').then((m) => ({ default: m.UserOrdersView })))
const UserPointsView = lazy(() => import('@/views/user/UserPointsView').then((m) => ({ default: m.UserPointsView })))
const UserNoticesView = lazy(() =>
  import('@/views/user/UserNoticesView').then((m) => ({ default: m.UserNoticesView })),
)
const UserHelpView = lazy(() => import('@/views/user/UserHelpView').then((m) => ({ default: m.UserHelpView })))
const UserAccountView = lazy(() =>
  import('@/views/user/UserAccountView').then((m) => ({ default: m.UserAccountView })),
)

// Phase 2 Admin Commerce & Operations (7 views)
const AdminPackagesView = lazy(() =>
  import('@/views/admin/AdminPackagesView').then((m) => ({ default: m.AdminPackagesView })),
)
const AdminUserGroupsView = lazy(() =>
  import('@/views/admin/AdminUserGroupsView').then((m) => ({ default: m.AdminUserGroupsView })),
)
const AdminOrdersView = lazy(() =>
  import('@/views/admin/AdminOrdersView').then((m) => ({ default: m.AdminOrdersView })),
)
const AdminPointCodesView = lazy(() =>
  import('@/views/admin/AdminPointCodesView').then((m) => ({ default: m.AdminPointCodesView })),
)
const AdminRegCodesView = lazy(() =>
  import('@/views/admin/AdminRegCodesView').then((m) => ({ default: m.AdminRegCodesView })),
)
const AdminAnnouncementsView = lazy(() =>
  import('@/views/admin/AdminAnnouncementsView').then((m) => ({ default: m.AdminAnnouncementsView })),
)
const AdminUpstreamsView = lazy(() =>
  import('@/views/admin/AdminUpstreamsView').then((m) => ({ default: m.AdminUpstreamsView })),
)
const AdminUsersView = lazy(() =>
  import('@/views/admin/AdminUsersView').then((m) => ({ default: m.AdminUsersView })),
)
const AdminAPITokensView = lazy(() =>
  import('@/views/admin/AdminAPITokensView').then((m) => ({ default: m.AdminAPITokensView })),
)
const AdminSetupView = lazy(() =>
  import('@/views/admin/AdminSetupView').then((m) => ({ default: m.AdminSetupView })),
)
const AdminNodesView = lazy(() =>
  import('@/views/admin/AdminNodesView').then((m) => ({ default: m.AdminNodesView })),
)
const AdminSingboxView = lazy(() =>
  import('@/views/admin/AdminSingboxView').then((m) => ({ default: m.AdminSingboxView })),
)
const AdminCertsView = lazy(() =>
  import('@/views/admin/AdminCertsView').then((m) => ({ default: m.AdminCertsView })),
)
const AdminServersView = lazy(() =>
  import('@/views/admin/AdminServersView').then((m) => ({ default: m.AdminServersView })),
)
const AdminMonitorView = lazy(() =>
  import('@/views/admin/AdminMonitorView').then((m) => ({ default: m.AdminMonitorView })),
)
const AdminMonitorDetailView = lazy(() =>
  import('@/views/admin/AdminMonitorDetailView').then((m) => ({ default: m.AdminMonitorDetailView })),
)
const AdminManualNotificationsView = lazy(() =>
  import('@/views/admin/AdminManualNotificationsView').then((m) => ({ default: m.AdminManualNotificationsView })),
)
const AdminHelpView = lazy(() =>
  import('@/views/admin/AdminHelpView').then((m) => ({ default: m.AdminHelpView })),
)
const AdminSettingsView = lazy(() =>
  import('@/views/admin/AdminSettingsView').then((m) => ({ default: m.AdminSettingsView })),
)
const AdminUpdateView = lazy(() =>
  import('@/views/admin/AdminUpdateView').then((m) => ({ default: m.AdminUpdateView })),
)

function RouteFallback() {
  return (
    <div className="flex min-h-[45vh] items-center justify-center">
      <Spinner />
    </div>
  )
}

function RequireAuth({ children, adminOnly = false }: { children: React.ReactNode; adminOnly?: boolean }) {
  const loaded = useAuthStore((s) => s.loaded)
  const user = useAuthStore((s) => s.user)
  const location = useLocation()

  if (!loaded) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-transparent">
        <Spinner />
      </div>
    )
  }

  if (!user) {
    return <Navigate to="/?login=1" state={{ from: location }} replace />
  }

  if (adminOnly && !user.is_admin) {
    return <Navigate to="/dashboard" replace />
  }

  return <>{children}</>
}

export function App() {
  const fetchConfig = useConfigStore((s) => s.fetchConfig)
  const initAuth = useAuthStore((s) => s.init)

  useEffect(() => {
    void fetchConfig()
    void initAuth()
  }, [fetchConfig, initAuth])

  return (
    <HashRouter>
      <AppToastProvider />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/oauth2/callback" element={<OAuthCallbackView />} />
          <Route path="/" element={<MonitorView />} />

          <Route
            element={
              <RequireAuth>
                <DashboardLayout />
              </RequireAuth>
            }
          >
            <Route path="/dashboard" element={<UserDashboardView />} />
            <Route path="/sub" element={<UserSubView />} />
            <Route path="/shop" element={<UserShopView />} />
            <Route path="/orders" element={<UserOrdersView />} />
            <Route path="/points" element={<UserPointsView />} />
            <Route path="/notices" element={<UserNoticesView />} />
            <Route path="/help" element={<UserHelpView />} />
            <Route path="/account" element={<UserAccountView />} />

            {/* Admin Routes */}
            <Route path="/admin" element={<RequireAuth adminOnly><AdminOverviewView /></RequireAuth>} />
            <Route path="/admin/packages" element={<RequireAuth adminOnly><AdminPackagesView /></RequireAuth>} />
            <Route path="/admin/user-groups" element={<RequireAuth adminOnly><AdminUserGroupsView /></RequireAuth>} />
            <Route path="/admin/orders" element={<RequireAuth adminOnly><AdminOrdersView /></RequireAuth>} />
            <Route path="/admin/point-codes" element={<RequireAuth adminOnly><AdminPointCodesView /></RequireAuth>} />
            <Route path="/admin/reg-codes" element={<RequireAuth adminOnly><AdminRegCodesView /></RequireAuth>} />
            <Route path="/admin/announcements" element={<RequireAuth adminOnly><AdminAnnouncementsView /></RequireAuth>} />
            <Route path="/admin/upstreams" element={<RequireAuth adminOnly><AdminUpstreamsView /></RequireAuth>} />

            {/* Phase 3 Infrastructure & System Admin Routes */}
            <Route path="/admin/users" element={<RequireAuth adminOnly><AdminUsersView /></RequireAuth>} />
            <Route path="/admin/api-tokens" element={<RequireAuth adminOnly><AdminAPITokensView /></RequireAuth>} />
            <Route path="/admin/setup" element={<RequireAuth adminOnly><AdminSetupView /></RequireAuth>} />
            <Route path="/admin/nodes" element={<RequireAuth adminOnly><AdminNodesView /></RequireAuth>} />
            <Route path="/admin/singbox" element={<RequireAuth adminOnly><AdminSingboxView /></RequireAuth>} />
            <Route path="/admin/certs" element={<RequireAuth adminOnly><AdminCertsView /></RequireAuth>} />
            <Route path="/admin/servers" element={<RequireAuth adminOnly><AdminServersView /></RequireAuth>} />
            <Route path="/admin/monitor" element={<RequireAuth adminOnly><AdminMonitorView /></RequireAuth>} />
            <Route path="/admin/monitor/:id" element={<RequireAuth adminOnly><AdminMonitorDetailView /></RequireAuth>} />
            <Route path="/admin/manual-notifications" element={<RequireAuth adminOnly><AdminManualNotificationsView /></RequireAuth>} />
            <Route path="/admin/help" element={<RequireAuth adminOnly><AdminHelpView /></RequireAuth>} />
            <Route path="/admin/settings" element={<RequireAuth adminOnly><AdminSettingsView /></RequireAuth>} />
            <Route path="/admin/update" element={<RequireAuth adminOnly><AdminUpdateView /></RequireAuth>} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </HashRouter>
  )
}

export default App
