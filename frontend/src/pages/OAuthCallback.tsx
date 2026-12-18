import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { LoadingState, ErrorState } from '@/components/shared/EmptyState'

export function OAuthCallback() {
  const { loginFromCookie } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    loginFromCookie()
      .then(() => {
        if (active) navigate('/dashboard', { replace: true })
      })
      .catch((err: any) => {
        if (active) setError(err?.message || '第三方登录回调失败')
      })
    return () => {
      active = false
    }
  }, [loginFromCookie, navigate])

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
