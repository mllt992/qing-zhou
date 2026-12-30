import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LogIn } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { useConfig } from '@/contexts/ConfigContext'
import { useLoginDeepLink } from '@/utils/loginDeepLink'
import { AuthDialog } from '@/components/shared/AuthDialog'
import { Button } from '@/components/ui/button'

// 访客首页伪装（issue #265）。
//
// 未登录访客看到的是一张与代理业务无关的普通页面：正文由管理员填写，纯文本渲染，
// 不出现订阅、节点、机场、客户端等字样，也不请求任何公开监控接口。
// 登录入口有两种：管理员在伪装页显式放出的按钮（show_login），以及隐藏的「暗门」路径。
// 伪装只影响展示，各接口的鉴权不变。
export function StealthHome({ onOpenLogin, autoOpenLogin }: { onOpenLogin?: () => void; autoOpenLogin?: boolean }) {
  const { config } = useConfig()
  const { isLoggedIn, loaded } = useAuth()
  const navigate = useNavigate()
  const loginDeepLink = useLoginDeepLink()
  const [authOpen, setAuthOpen] = useState(Boolean(autoOpenLogin))

  const stealth = config.stealth_homepage
  const title = (stealth?.title || config.site_name || '站点维护中').trim() || '站点维护中'
  const message = (stealth?.message || '网站正在维护，请稍后再访问。').trim()
  const footer = (stealth?.footer || '').trim()
  const showLogin = Boolean(stealth?.show_login)

  useEffect(() => {
    if (!loaded || !isLoggedIn) return
    navigate('/dashboard', { replace: true })
  }, [loaded, isLoggedIn, navigate])

  // 暗门路径直达登录：这条路径本身就是入口，不需要再点一次。
  useEffect(() => {
    if (autoOpenLogin) setAuthOpen(true)
  }, [autoOpenLogin])

  // /?login=1 是既有深链（受保护页面跳转过来时使用），伪装模式下必须仍然可用，
  // 否则被登出后回到首页会无处登录。
  useEffect(() => {
    if (loginDeepLink) setAuthOpen(true)
  }, [loginDeepLink])

  return (
    <div className="qzstealth" data-site-theme={config.site_layout?.base ?? 'neutral'}>
      <main id="qzstealth-main" tabIndex={-1} className="qzstealth-main">
        <h1>{title}</h1>
        <p className="qzstealth-message">{message}</p>
        {showLogin && (
          <div className="qzstealth-actions">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (onOpenLogin) onOpenLogin()
                else setAuthOpen(true)
              }}
            >
              <LogIn size={14} aria-hidden="true" /> 登录
            </Button>
          </div>
        )}
      </main>
      {footer && <footer className="qzstealth-footer">{footer}</footer>}
      <AuthDialog open={authOpen} onOpenChange={setAuthOpen} defaultTab="login" />
    </div>
  )
}
