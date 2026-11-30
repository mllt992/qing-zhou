/**
 * [INPUT]: depends on Button, Dropdown from @heroui/react; react-router-dom; auth/config/theme stores; LoginModal & BrandMark
 * [OUTPUT]: exports PublicHeader sticky navigation bar for public monitor homepage with 320px-safe compact controls
 * [POS]: top bar of MonitorView managing site home link, compact appearance popover, login trigger, and user/admin console entry
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Button, Dropdown } from '@heroui/react'
import { LayoutDashboard, LogOut, Shield, User as UserIcon } from 'lucide-react'
import { useAuthStore } from '@/stores/auth'
import { useConfigStore } from '@/stores/config'
import { BrandMark } from './BrandMark'
import { LoginModal } from './LoginModal'
import { ThemeControls } from './ThemeControls'

export function PublicHeader() {
  const navigate = useNavigate()
  const location = useLocation()
  const user = useAuthStore((s) => s.user)
  const logout = useAuthStore((s) => s.logout)
  const siteName = useConfigStore((s) => s.config.site_name)

  const [loginOpen, setLoginOpen] = useState(false)

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (params.get('login') === '1') {
      setLoginOpen(true)
    }
  }, [location.search])

  return (
    <>
      <header className="qz-shell-header sticky top-0 z-40 border-b border-separator">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-2 px-3 sm:h-16 sm:gap-4 sm:px-6 lg:px-8">
          <Link
            to="/"
            className="flex min-w-0 flex-1 items-center gap-2 text-left transition-opacity hover:opacity-85"
          >
            <BrandMark size={30} />
            <span className="truncate text-sm font-bold tracking-tight text-foreground sm:text-base">
              {siteName || '轻舟'}
            </span>
            <span className="hidden shrink-0 rounded-full bg-surface-secondary px-2 py-0.5 text-[11px] font-medium text-muted sm:inline-block">
              站点首页
            </span>
          </Link>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <div className="lg:hidden">
              <ThemeControls compact />
            </div>
            <div className="hidden lg:block">
              <ThemeControls />
            </div>

            {user ? (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label="控制台"
                  className="h-8 shrink-0 px-2.5 whitespace-nowrap"
                  onPress={() => navigate('/dashboard')}
                >
                  <LayoutDashboard className="h-3.5 w-3.5" />
                  <span className="hidden min-[380px]:inline">控制台</span>
                </Button>

                {user.is_admin ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="面板管理"
                    className="h-8 shrink-0 px-2.5 whitespace-nowrap"
                    onPress={() => navigate('/admin')}
                  >
                    <Shield className="h-3.5 w-3.5" />
                    <span className="hidden min-[380px]:inline">管理</span>
                  </Button>
                ) : null}

                <Dropdown>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`账户菜单：${user.username}`}
                    className="h-8 shrink-0 px-2"
                  >
                    <UserIcon className="h-3.5 w-3.5" />
                    <span className="hidden max-w-24 truncate sm:inline">{user.username}</span>
                  </Button>
                  <Dropdown.Popover placement="bottom end">
                    <Dropdown.Menu
                      aria-label="账户菜单"
                      onAction={(key) => {
                        const k = String(key)
                        if (k === '__logout') {
                          logout()
                          navigate('/')
                        } else {
                          navigate(k)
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
              </>
            ) : (
              <Button
                size="sm"
                variant="primary"
                className="h-8 shrink-0 px-3 whitespace-nowrap"
                onPress={() => setLoginOpen(true)}
              >
                登录
              </Button>
            )}
          </div>
        </div>
      </header>

      <LoginModal open={loginOpen} onOpenChange={setLoginOpen} />
    </>
  )
}
