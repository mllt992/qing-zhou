import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LogIn, UserPlus, KeyRound, ExternalLink } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input, SecretInput } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/contexts/AuthContext'
import { useConfig } from '@/contexts/ConfigContext'
import { useToast } from '@/contexts/ToastContext'
import { apiPost } from '@/api'

interface AuthDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultTab?: 'login' | 'register' | 'forgot'
}

export function AuthDialog({ open, onOpenChange, defaultTab = 'login' }: AuthDialogProps) {
  const { login, register } = useAuth()
  const { config } = useConfig()
  const toast = useToast()
  const navigate = useNavigate()

  const [tab, setTab] = useState<'login' | 'register' | 'forgot'>(defaultTab)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [registerUsername, setRegisterUsername] = useState('')
  const [registerPassword, setRegisterPassword] = useState('')
  const [email, setEmail] = useState('')
  const [regCode, setRegCode] = useState('')
  const [forgotEmail, setForgotEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')

  const canRegister = config.registration_open !== false && config.register_mode !== 'closed'
  const inviteRequired = config.register_mode === 'code'
  const emailRequired = !inviteRequired && config.email_verify_required
  useEffect(() => {
    if (!open) return
    setTab(defaultTab === 'register' && !canRegister ? 'login' : defaultTab)
    setError('')
    setInfo('')
  }, [open, defaultTab, canRegister])

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setInfo('')
    setSubmitting(true)
    try {
      await login(username.trim(), password)
      toast.success('登录成功')
      onOpenChange(false)
      navigate('/dashboard')
    } catch (err: any) {
      setError(err?.message || '登录失败')
    } finally {
      setSubmitting(false)
    }
  }

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setInfo('')
    setSubmitting(true)
    try {
      const res = await register(
        registerUsername.trim(),
        registerPassword,
        regCode.trim() || undefined,
        email.trim() || undefined,
      )
      setRegisterPassword('')
      if (res?.need_verify || !res?.token) {
        setUsername(registerUsername.trim())
        setPassword('')
        setInfo(res?.message || '注册成功，请查收验证邮件后再登录。')
        setTab('login')
      } else {
        toast.success('注册并登录成功')
        onOpenChange(false)
        navigate('/dashboard')
      }
    } catch (err: any) {
      setError(err?.message || '注册失败')
    } finally {
      setSubmitting(false)
    }
  }

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!config.email_enabled || submitting) return
    setError('')
    setInfo('')
    setSubmitting(true)
    try {
      await apiPost('/api/auth/forgot', { email: forgotEmail.trim() })
      setInfo('如果该邮箱已绑定账户，重置密码链接将发送至您的邮箱。')
    } catch (err: any) {
      setError(err?.message || '发送失败')
    } finally {
      setSubmitting(false)
    }
  }

  const handleOAuth = async () => {
    setError('')
    setSubmitting(true)
    try {
      const res = await apiPost<{ authorization_url: string }>('/api/auth/oauth2/start', {})
      if (!res?.authorization_url) throw new Error('认证中心未返回授权地址')
      window.location.assign(res.authorization_url)
    } catch (err: any) {
      setError(err?.message || '发起第三方登录失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{config.site_name || '轻舟'}</DialogTitle>
          <DialogDescription>登录或注册账户以访问订阅与个人工作台</DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => { setTab(v as any); setError(''); setInfo('') }}>
          <TabsList className="w-full">
            <TabsTrigger value="login" className="flex-1">
              <LogIn className="h-3.5 w-3.5" /> 登录
            </TabsTrigger>
            {canRegister && (
              <TabsTrigger value="register" className="flex-1">
                <UserPlus className="h-3.5 w-3.5" /> 注册
              </TabsTrigger>
            )}
            <TabsTrigger value="forgot" className="flex-1">
              <KeyRound className="h-3.5 w-3.5" /> 找回密码
            </TabsTrigger>
          </TabsList>

          {error && (
            <div role="alert" className="mt-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-[var(--status-danger)]">
              {error}
            </div>
          )}
          {info && (
            <div role="status" className="mt-3 rounded-md border border-border bg-muted px-3 py-2 text-xs text-foreground">
              {info}
            </div>
          )}

          <TabsContent value="login">
            <form onSubmit={handleLogin} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="auth-login-user">用户名或邮箱</Label>
                <Input
                  id="auth-login-user"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="auth-login-pass">密码</Label>
                <SecretInput
                  id="auth-login-pass"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </div>
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? '登录中…' : '登录'}
              </Button>
              {config.oauth2_enabled && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  disabled={submitting}
                  onClick={handleOAuth}
                >
                  <ExternalLink className="h-4 w-4" />
                  使用 {config.oauth2_name || '认证中心'} 登录
                </Button>
              )}
            </form>
          </TabsContent>

          {canRegister && (
            <TabsContent value="register">
              <form onSubmit={handleRegister} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="auth-reg-user">用户名</Label>
                  <Input
                    id="auth-reg-user"
                    value={registerUsername}
                    onChange={(e) => setRegisterUsername(e.target.value)}
                    autoComplete="username"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="auth-reg-pass">密码</Label>
                  <SecretInput
                    id="auth-reg-pass"
                    value={registerPassword}
                    onChange={(e) => setRegisterPassword(e.target.value)}
                    autoComplete="new-password"
                    minLength={6}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="auth-reg-email">
                    邮箱{emailRequired ? '（必填）' : '（可选）'}
                  </Label>
                  <Input
                    id="auth-reg-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required={emailRequired}
                  />
                </div>
                {inviteRequired && (
                  <div className="space-y-1.5">
                    <Label htmlFor="auth-reg-code">注册邀请码</Label>
                    <Input
                      id="auth-reg-code"
                      value={regCode}
                      onChange={(e) => setRegCode(e.target.value)}
                      required
                    />
                  </div>
                )}
                <Button type="submit" className="w-full" disabled={submitting}>
                  {submitting ? '提交中…' : '创建账户'}
                </Button>
              </form>
            </TabsContent>
          )}

          <TabsContent value="forgot">
            {!config.email_enabled ? (
              <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">本站未启用邮件服务，无法自助重置密码。请联系管理员。</p>
            ) : (
              <form onSubmit={handleForgot} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="auth-forgot-email">绑定邮箱</Label>
                  <Input
                    id="auth-forgot-email"
                    type="email"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="输入账户绑定的邮箱地址"
                    required
                  />
                </div>
                <Button type="submit" className="w-full" disabled={submitting}>
                  {submitting ? '发送中…' : '发送重置链接'}
                </Button>
              </form>
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
