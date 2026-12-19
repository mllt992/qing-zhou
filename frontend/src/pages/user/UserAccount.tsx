import React, { useEffect, useState } from 'react'
import { KeyRound, Mail, Monitor, Palette, Send, ShieldCheck, Trash2 } from 'lucide-react'
import { apiGet, apiPost, apiPut } from '@/api'
import { formatDateTime } from '@/utils/format'
import { useAuth } from '@/contexts/AuthContext'
import { useConfig } from '@/contexts/ConfigContext'
import { useToast } from '@/contexts/ToastContext'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input, SecretInput } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { PaletteDialog } from '@/components/shared/PaletteDialog'

interface SessionItem {
  id: string | number
  ip?: string
  user_agent?: string
  current?: boolean
  last_active_at?: number
  created_at?: number
}

export function UserAccount() {
  const { user, fetchMe } = useAuth()
  const { config } = useConfig()
  const toast = useToast()

  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newEmail, setNewEmail] = useState(user?.email || '')
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [emailPrefs, setEmailPrefs] = useState<Record<string, boolean>>({})
  const [tgInfo, setTgInfo] = useState<{ bound?: boolean; username?: string; bind_url?: string } | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const loadExtras = async () => {
    const [sRes, eRes, tRes] = await Promise.allSettled([
      apiGet<SessionItem[] | { sessions?: SessionItem[] }>('/api/user/sessions'),
      apiGet<Record<string, boolean>>('/api/user/notifications/email'),
      config.telegram_enabled ? apiGet<any>('/api/user/telegram') : Promise.resolve(null),
    ])
    if (sRes.status === 'fulfilled' && sRes.value) {
      setSessions(Array.isArray(sRes.value) ? sRes.value : sRes.value.sessions || [])
    }
    if (eRes.status === 'fulfilled' && eRes.value) setEmailPrefs(eRes.value)
    if (tRes.status === 'fulfilled' && tRes.value) setTgInfo(tRes.value)
  }

  useEffect(() => {
    setNewEmail(user?.email || '')
    loadExtras()
  }, [user?.email]) // eslint-disable-line react-hooks/exhaustive-deps

  const handlePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await apiPost('/api/user/password', { old_password: oldPassword, new_password: newPassword })
      toast.success('密码已修改，其他设备会话已失效')
      setOldPassword('')
      setNewPassword('')
    } catch (err: any) {
      toast.error(err?.message || '修改密码失败')
    } finally {
      setBusy(false)
    }
  }

  const handleBindEmail = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await apiPost('/api/user/email', { email: newEmail.trim() })
      toast.success('已更新邮箱（如启用验证请查收确认邮件）')
      await fetchMe()
    } catch (err: any) {
      toast.error(err?.message || '更新邮箱失败')
    } finally {
      setBusy(false)
    }
  }

  const revokeSession = async (id: string | number) => {
    try {
      await apiPost(`/api/user/sessions/${id}/revoke`)
      toast.success('已吊销该设备会话')
      loadExtras()
    } catch (err: any) {
      toast.error(err?.message || '吊销失败')
    }
  }

  const toggleEmailPref = async (key: string, val: boolean) => {
    const next = { ...emailPrefs, [key]: val }
    setEmailPrefs(next)
    try {
      await apiPut('/api/user/notifications/email', next)
      toast.success('邮件提醒偏好已保存')
    } catch (err: any) {
      toast.error(err?.message || '保存失败')
    }
  }

  const generateTgBind = async () => {
    try {
      const res = await apiPost<{ bind_url?: string; token?: string }>('/api/user/telegram/bind-token')
      setTgInfo((prev) => ({ ...prev, bind_url: res?.bind_url }))
      toast.success('已生成 Telegram 绑定链接')
    } catch (err: any) {
      toast.error(err?.message || '生成失败')
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">账户安全与偏好</h1>
          <p className="text-xs text-muted-foreground">管理登录凭据、邮箱、设备会话、通知渠道与个人配色</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setPaletteOpen(true)}>
          <Palette className="h-4 w-4" /> 个人配色设置
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* 修改密码 */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <KeyRound className="h-4 w-4" /> 修改密码
            </CardTitle>
            <CardDescription>修改密码将自动下线其他已登录设备</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handlePassword} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="acc-old-pw">当前密码</Label>
                <SecretInput
                  id="acc-old-pw"
                  value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="acc-new-pw">新密码</Label>
                <SecretInput
                  id="acc-new-pw"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </div>
              <Button type="submit" size="sm" disabled={busy}>
                保存新密码
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* 邮箱与验证 */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <Mail className="h-4 w-4" /> 绑定邮箱
            </CardTitle>
            <CardDescription>
              状态：
              {user?.email_verified ? (
                <Badge variant="ok" className="ml-1">已验证</Badge>
              ) : (
                <Badge variant="warn" className="ml-1">未验证</Badge>
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form onSubmit={handleBindEmail} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="acc-email">邮箱地址</Label>
                <Input
                  id="acc-email"
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="name@example.com"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" size="sm" disabled={busy}>
                  保存邮箱
                </Button>
                {user?.email && !user.email_verified && config.email_enabled && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      apiPost('/api/user/resend-verify')
                        .then(() => toast.success('验证邮件已重发'))
                        .catch((e) => toast.error(e?.message || '发送失败'))
                    }
                  >
                    重发验证邮件
                  </Button>
                )}
              </div>
            </form>

            {emailPrefs && typeof emailPrefs.enabled === 'boolean' && (
              <div className="space-y-2 border-t border-border pt-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">
                    业务提醒邮件（到期/流量不足）
                    {emailPrefs.available === false && '（站点暂未开启）'}
                  </span>
                  <Switch
                    checked={Boolean(emailPrefs.enabled)}
                    disabled={emailPrefs.available === false}
                    onCheckedChange={(nv) => toggleEmailPref('enabled', nv)}
                  />
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Telegram 绑定 */}
      {config.telegram_enabled && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5">
              <Send className="h-4 w-4" /> Telegram 机器人绑定
            </CardTitle>
            <CardDescription>接收到期、流量提醒并快捷查询订阅</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              {tgInfo?.bound ? (
                <span className="font-medium text-[var(--status-ok)]">
                  已绑定 {tgInfo.username ? `@${tgInfo.username}` : 'Telegram 账户'}
                </span>
              ) : (
                <span className="text-muted-foreground">尚未绑定 Telegram</span>
              )}
              {tgInfo?.bind_url && (
                <a
                  href={tgInfo.bind_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-3 text-primary hover:underline"
                >
                  打开绑定链接
                </a>
              )}
            </div>
            <div className="flex items-center gap-2">
              {tgInfo?.bound ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    apiPost('/api/user/telegram/unbind')
                      .then(() => {
                        toast.success('已解绑 Telegram')
                        loadExtras()
                      })
                      .catch((e) => toast.error(e?.message || '解绑失败'))
                  }
                >
                  解除绑定
                </Button>
              ) : (
                <Button variant="outline" size="sm" onClick={generateTgBind}>
                  生成绑定链接
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* 登录设备与会话 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-1.5">
            <Monitor className="h-4 w-4" /> 活跃登录设备 ({sessions.length})
          </CardTitle>
          <CardDescription>如发现异常登录，可立即吊销对应设备会话</CardDescription>
        </CardHeader>
        <CardContent>
          {sessions.length === 0 ? (
            <p className="text-xs text-muted-foreground">当前仅本设备在线</p>
          ) : (
            <div className="divide-y divide-border">
              {sessions.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-medium">{s.ip || '未知 IP'}</span>
                      {s.current && <Badge variant="ok">当前设备</Badge>}
                    </div>
                    <div className="mt-0.5 truncate text-muted-foreground">
                      {s.user_agent || 'Web 浏览器'} ·{' '}
                      {formatDateTime(s.last_active_at || s.created_at || 0)}
                    </div>
                  </div>
                  {!s.current && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => revokeSession(s.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> 下线
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <PaletteDialog open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  )
}
