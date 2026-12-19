import React from 'react'
import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from '@/contexts/AuthContext'
import { ConfigProvider } from '@/contexts/ConfigContext'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { ToastProvider } from '@/contexts/ToastContext'
import { WorkspaceShell } from '@/components/shared/WorkspaceShell'
import { LoadingState } from '@/components/shared/EmptyState'

import { PublicHome } from '@/pages/PublicHome'
import { OAuthCallback } from '@/pages/OAuthCallback'
import { UserDashboard } from '@/pages/user/UserDashboard'
import { UserSub } from '@/pages/user/UserSub'
import { UserRouting } from '@/pages/user/UserRouting'
import { UserShop } from '@/pages/user/UserShop'
import { UserOrders } from '@/pages/user/UserOrders'
import { UserPoints } from '@/pages/user/UserPoints'
import { UserNotices } from '@/pages/user/UserNotices'
import { UserHelp } from '@/pages/user/UserHelp'
import { UserAccount } from '@/pages/user/UserAccount'

import { AdminOverview } from '@/pages/admin/AdminOverview'
import { AdminUsers } from '@/pages/admin/AdminUsers'
import { AdminPackages } from '@/pages/admin/AdminPackages'
import { AdminCodes } from '@/pages/admin/AdminCodes'
import { AdminOrders } from '@/pages/admin/AdminOrders'
import { AdminRefunds } from '@/pages/admin/AdminRefunds'
import { AdminRouting } from '@/pages/admin/AdminRouting'
import { AdminServers } from '@/pages/admin/AdminServers'
import { AdminSingbox } from '@/pages/admin/AdminSingbox'
import { AdminNodes } from '@/pages/admin/AdminNodes'
import { AdminCerts } from '@/pages/admin/AdminCerts'
import { AdminSetup } from '@/pages/admin/AdminSetup'
import { AdminContent } from '@/pages/admin/AdminContent'
import { AdminSettings } from '@/pages/admin/AdminSettings'
import { AdminUpdate } from '@/pages/admin/AdminUpdate'

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { loaded, isLoggedIn } = useAuth()
  if (!loaded) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background">
        <LoadingState text="正在恢复会话…" />
      </div>
    )
  }
  if (!isLoggedIn) return <Navigate to="/?login=1" replace />
  return <>{children}</>
}

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { loaded, isLoggedIn, isAdmin } = useAuth()
  const location = useLocation()
  if (!loaded) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background">
        <LoadingState text="正在校验权限…" />
      </div>
    )
  }
  if (!isLoggedIn) return <Navigate to="/?login=1" replace />
  if (!isAdmin) return <Navigate to="/" replace />
  if (location.pathname === '/admin' && new URLSearchParams(location.search).get('checklist') === '1') {
    return <Navigate to="/admin/setup" replace />
  }
  return <>{children}</>
}

function UserRoute({ element }: { element: React.ReactNode }) {
  return (
    <RequireAuth>
      <WorkspaceShell mode="user">{element}</WorkspaceShell>
    </RequireAuth>
  )
}

function AdminRoute({ element }: { element: React.ReactNode }) {
  return (
    <RequireAdmin>
      <WorkspaceShell mode="admin">{element}</WorkspaceShell>
    </RequireAdmin>
  )
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<PublicHome />} />
      <Route path="/oauth2/callback" element={<OAuthCallback />} />

      {/* 用户端工作台 */}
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
      <Route path="/admin/help" element={<AdminRoute element={<AdminContent />} />} />
      <Route path="/admin/settings" element={<AdminRoute element={<AdminSettings />} />} />
      <Route path="/admin/api-tokens" element={<AdminRoute element={<AdminSettings />} />} />
      <Route path="/admin/upstreams" element={<AdminRoute element={<AdminSettings />} />} />
      <Route path="/admin/update" element={<AdminRoute element={<AdminUpdate />} />} />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export default function App() {
  return (
    <ThemeProvider>
      <ConfigProvider>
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
