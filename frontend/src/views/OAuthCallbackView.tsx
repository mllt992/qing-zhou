/**
 * [INPUT]: depends on react, react-router-dom, @heroui/react Button/Spinner, appToast, useAuthStore
 * [OUTPUT]: exports OAuthCallbackView completing cookie-based OAuth2 login, binding, and OIDC email rebind callbacks
 * [POS]: OAuth2 callback route (/oauth2/callback) handler
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Button, Spinner } from '@heroui/react'
import { appToast } from '@/components/ui/ToastProvider'
import { useAuthStore } from '@/stores/auth'

const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  state: '登录请求已过期或失效，请在同一浏览器重新发起登录。',
  provider: '认证中心返回异常，请稍后重试。',
  email_exists: '此邮箱已有轻舟账号。请先用原账号登录，在账户设置中绑定认证中心。',
  account: '轻舟账号当前不可用，请联系管理员。',
  session: '原登录会话已失效，请重新登录后绑定。',
  email_change: '无法发送换绑邮件，请检查邮箱地址并重新发起。',
  binding: '绑定失败：该账号可能已有绑定，请联系管理员核实。',
  server: '暂时无法完成登录，请稍后重试。',
}

export function OAuthCallbackView() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const loginFromCookie = useAuthStore((s) => s.loginFromCookie)
  const [error, setError] = useState('')

  useEffect(() => {
    const errCode = searchParams.get('error')
    if (errCode) {
      setError(OAUTH_ERROR_MESSAGES[errCode] || OAUTH_ERROR_MESSAGES.provider)
      return
    }
    ;(async () => {
      try {
        await loginFromCookie()
        const bound = searchParams.get('bound') === '1'
        const emailSent = searchParams.get('email_sent') === '1'
        if (emailSent) {
          appToast.success('验证邮件已发送。点击新邮箱中的链接后换绑生效。')
        }
        navigate(bound || emailSent ? '/account' : '/dashboard', { replace: true })
      } catch (err: any) {
        setError(err?.message || 'OAuth 登录失败，请重试')
      }
    })()
  }, [loginFromCookie, navigate, searchParams])

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-transparent px-4 text-foreground">
      {error ? (
        <div className="max-w-sm rounded-2xl border border-border bg-surface p-6 text-center shadow-surface">
          <p className="text-sm font-semibold text-danger">{error}</p>
          <Button size="sm" variant="primary" className="mt-4" onPress={() => navigate('/?login=1', { replace: true })}>
            返回首页登录
          </Button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 text-sm text-muted">
          <Spinner />
          <span>正在完成登录验证...</span>
        </div>
      )}
    </div>
  )
}
