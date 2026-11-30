/**
 * [INPUT]: depends on Modal, Tabs, TextField, Input, Label, Button, FieldError from @heroui/react; auth/config stores and BrandMark
 * [OUTPUT]: exports LoginModal component handling login, registration, password reset, and OAuth2
 * [POS]: shared authentication modal triggered from PublicHeader or 401 redirect (?login=1)
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, FieldError, Input, Label, Modal, Tabs, TextField } from '@heroui/react'
import { apiPost } from '@/api/client'
import { useAuthStore } from '@/stores/auth'
import { useConfigStore } from '@/stores/config'
import { BrandMark } from './BrandMark'
import { appToast } from './ui/ToastProvider'

interface LoginModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function LoginModal({ open, onOpenChange }: LoginModalProps) {
  const navigate = useNavigate()
  const config = useConfigStore((s) => s.config)
  const login = useAuthStore((s) => s.login)
  const register = useAuthStore((s) => s.register)

  const [tab, setTab] = useState('login')
  const [loading, setLoading] = useState(false)
  const [oauthLoading, setOauthLoading] = useState(false)

  const [loginUser, setLoginUser] = useState('')
  const [loginPass, setLoginPass] = useState('')

  const [regUser, setRegUser] = useState('')
  const [regPass, setRegPass] = useState('')
  const [regEmail, setRegEmail] = useState('')
  const [regCode, setRegCode] = useState('')
  const [regError, setRegError] = useState('')

  const [forgotEmail, setForgotEmail] = useState('')

  useEffect(() => {
    if (open) {
      setTab('login')
      setRegError('')
    }
  }, [open])

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    if (!loginUser.trim() || !loginPass) {
      appToast.warning('请输入用户名和密码')
      return
    }
    setLoading(true)
    try {
      await login(loginUser.trim(), loginPass)
      appToast.success('登录成功')
      onOpenChange(false)
      navigate('/dashboard')
    } catch (err: any) {
      appToast.error(err?.message || '登录失败')
    } finally {
      setLoading(false)
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault()
    setRegError('')
    if (!regUser.trim()) {
      setRegError('请输入用户名')
      return
    }
    if (regPass.length < 6) {
      setRegError('密码至少 6 位')
      return
    }
    if (config.email_verify_required && config.register_mode !== 'code' && !regEmail.trim()) {
      setRegError('需要邮箱以完成验证')
      return
    }
    if (regEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(regEmail.trim())) {
      setRegError('邮箱格式不正确')
      return
    }
    setLoading(true)
    try {
      const data = await register(regUser.trim(), regPass, regCode.trim() || undefined, regEmail.trim() || undefined)
      if (data?.need_verify) {
        appToast.success(data.message || '注册成功，请查收验证邮件后激活账号')
        setTab('login')
        return
      }
      appToast.success('注册成功')
      onOpenChange(false)
      navigate('/dashboard')
    } catch (err: any) {
      appToast.error(err?.message || '注册失败')
    } finally {
      setLoading(false)
    }
  }

  async function handleForgot(e: React.FormEvent) {
    e.preventDefault()
    if (!forgotEmail.trim()) {
      appToast.warning('请输入邮箱')
      return
    }
    setLoading(true)
    try {
      const r = await apiPost<any>('/api/auth/forgot', { email: forgotEmail.trim() })
      appToast.success(r?.message || '若该邮箱已注册，我们已发送密码重置邮件')
    } catch (err: any) {
      appToast.error(err?.message || '发送失败')
    } finally {
      setLoading(false)
    }
  }

  async function handleOAuth() {
    setOauthLoading(true)
    try {
      const data = await apiPost<{ authorization_url: string }>('/api/auth/oauth2/start', {})
      window.location.assign(data.authorization_url)
    } catch (err: any) {
      appToast.error(err?.message || '启动 OAuth 登录失败')
    } finally {
      setOauthLoading(false)
    }
  }

  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="sm" placement="center">
          <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="flex flex-col items-center pb-2 text-center">
              <div className="flex items-center gap-3">
                <BrandMark size={40} />
                <div className="text-left leading-tight">
                  <Modal.Heading className="text-lg font-bold tracking-tight text-foreground">
                    {config.site_name || '轻舟'}
                  </Modal.Heading>
                  <p className="text-xs text-muted">安全连接，从这里开始</p>
                </div>
              </div>
            </Modal.Header>
            <Modal.Body className="pt-2 pb-5">
              <Tabs selectedKey={tab} onSelectionChange={(k) => setTab(String(k))} className="w-full">
                <Tabs.ListContainer>
                  <Tabs.List aria-label="账号操作" className="w-full">
                    <Tabs.Tab id="login" className="flex-1 justify-center">
                      登录
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    {config.registration_open ? (
                      <Tabs.Tab id="register" className="flex-1 justify-center">
                        注册
                        <Tabs.Indicator />
                      </Tabs.Tab>
                    ) : null}
                    <Tabs.Tab id="forgot" className="flex-1 justify-center">
                      找回密码
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>

                <Tabs.Panel id="login" className="pt-4">
                  <form onSubmit={handleLogin} className="flex flex-col gap-3.5">
                    <TextField name="username" value={loginUser} onChange={setLoginUser} fullWidth>
                      <Label>用户名</Label>
                      <Input autoComplete="username" placeholder="请输入用户名" />
                    </TextField>
                    <TextField name="password" type="password" value={loginPass} onChange={setLoginPass} fullWidth>
                      <Label>密码</Label>
                      <Input autoComplete="current-password" placeholder="请输入密码" />
                    </TextField>
                    <Button type="submit" variant="primary" fullWidth isPending={loading} className="mt-1">
                      {loading ? '登录中...' : '登录'}
                    </Button>
                  </form>
                </Tabs.Panel>

                {config.registration_open ? (
                  <Tabs.Panel id="register" className="pt-4">
                    <form onSubmit={handleRegister} className="flex flex-col gap-3">
                      <TextField name="reg-user" value={regUser} onChange={setRegUser} fullWidth>
                        <Label>用户名</Label>
                        <Input placeholder="请输入用户名" />
                      </TextField>
                      <TextField name="reg-pass" type="password" value={regPass} onChange={setRegPass} fullWidth>
                        <Label>密码</Label>
                        <Input placeholder="至少 6 位" />
                      </TextField>
                      <TextField name="reg-email" type="email" value={regEmail} onChange={setRegEmail} fullWidth>
                        <Label>邮箱</Label>
                        <Input placeholder="请输入邮箱" />
                      </TextField>
                      {config.register_mode === 'code' ? (
                        <TextField name="reg-code" value={regCode} onChange={setRegCode} fullWidth>
                          <Label>邀请码</Label>
                          <Input placeholder="请输入注册码" />
                        </TextField>
                      ) : null}
                      {regError ? (
                        <TextField isInvalid className="gap-0">
                          <FieldError>{regError}</FieldError>
                        </TextField>
                      ) : null}
                      <Button type="submit" variant="primary" fullWidth isPending={loading} className="mt-1">
                        {loading ? '提交中...' : '注册'}
                      </Button>
                    </form>
                  </Tabs.Panel>
                ) : null}

                <Tabs.Panel id="forgot" className="pt-4">
                  {!config.email_enabled ? (
                    <div className="rounded-xl border border-border bg-surface-secondary px-4 py-5 text-center text-xs leading-6 text-muted">
                      本站未配置邮件服务，无法自助重置密码。
                      <br />
                      请联系管理员为您重置。
                    </div>
                  ) : (
                    <form onSubmit={handleForgot} className="flex flex-col gap-3.5">
                      <TextField name="forgot-email" type="email" value={forgotEmail} onChange={setForgotEmail} fullWidth>
                        <Label>注册邮箱</Label>
                        <Input placeholder="请输入注册邮箱" />
                      </TextField>
                      <Button type="submit" variant="primary" fullWidth isPending={loading}>
                        发送重置邮件
                      </Button>
                    </form>
                  )}
                </Tabs.Panel>
              </Tabs>

              {config.oauth2_enabled ? (
                <Button
                  variant="secondary"
                  fullWidth
                  isPending={oauthLoading}
                  onPress={handleOAuth}
                  className="mt-3"
                >
                  使用 {config.oauth2_name || '认证中心'} 登录
                </Button>
              ) : null}
            </Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}
