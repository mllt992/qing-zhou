import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { useToast } from '@/contexts/ToastContext'
import { LoadingState, ErrorState } from '@/components/shared/EmptyState'

const errors: Record<string, string> = {
  state: '登录请求已失效，请在同一浏览器重新发起登录。',
  denied: '你已取消授权，可返回重新登录。',
  provider: '认证中心验证失败，请重试或联系管理员。',
  registration: '尚未绑定轻舟账号，请先注册并在账户设置绑定认证中心。',
  email_exists: '此邮箱已有轻舟账号。请先用原账号登录，再绑定认证中心。',
  account: '轻舟账号当前不可用，请联系管理员。',
  session: '原登录会话已失效，请重新登录后绑定。',
  email_change: '无法发送换绑邮件，请检查邮箱地址并重新发起。',
  binding: '绑定失败，请检查账号绑定状态或联系管理员。',
  server: '暂时无法完成登录，请稍后重试。',
}

export function OAuthCallback() {
  const { loginFromCookie, fetchMe } = useAuth()
  const { success } = useToast()
  const navigate = useNavigate()
  const [query] = useSearchParams()
  const code = query.get('error') || ''
  const emailSent = query.get('email_sent') === '1'
  const bound = query.get('bound') === '1'
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    if (code && code !== 'state') {
      setError(Object.prototype.hasOwnProperty.call(errors, code) ? errors[code] : errors.provider)
      return
    }
    // Binding and mailbox verification preserve the original authenticated
    // session. Only OAuth login establishes a new cookie session.
    const complete = bound || emailSent ? fetchMe : loginFromCookie
    complete().then(() => {
      if (!active) return
      if (emailSent) success('验证邮件已发送。点击新邮箱链接后换绑生效。')
      if (bound) success('认证中心已绑定')
      navigate(bound || emailSent ? '/account' : '/dashboard', { replace: true })
    }).catch((err: Error) => {
      if (active) setError(code === 'state' ? errors.state : err?.message || '第三方登录回调失败')
    })
    return () => { active = false }
  }, [bound, code, emailSent, fetchMe, loginFromCookie, navigate, success])

  if (error) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background p-4">
        <ErrorState message={error} onRetry={() => navigate('/?login=1')} />
      </div>
    )
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background p-4">
      <LoadingState text="正在完成认证登录…" />
    </div>
  )
}
