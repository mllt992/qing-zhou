import React, { useEffect, useRef, useState } from 'react'
import { KeyRound, Mail, Monitor, Palette, Send, ShieldCheck, Trash2 } from 'lucide-react'
import { apiGet, apiPost, apiPut } from '@/api'
import { copyText } from '@/utils/clipboard'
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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { PaletteDialog } from '@/components/shared/PaletteDialog'
import { contacts, diffProfile, isPrivateProfile, type PrivateProfile } from '@/utils/userProfile'

interface SessionItem {
  id: string | number
  ip?: string
  user_agent?: string
  current?: boolean
  last_active_at?: number
  created_at?: number
}

type TelegramInfo = { enabled?: boolean; bound?: boolean; username?: string; telegram_id?: number; bound_at?: number; notify_expiry?: boolean; notify_traffic?: boolean }
type OAuthInfo = { enabled: boolean; name: string; bound: boolean; can_unbind?: boolean; can_reset_local_password?: boolean }

export function UserAccount() {
  const { user, fetchMe } = useAuth()
  const { config } = useConfig()
  const toast = useToast()

  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newEmail, setNewEmail] = useState(user?.email || '')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [emailPassword, setEmailPassword] = useState('')
  const [oauthPassword, setOAuthPassword] = useState('')
  const [oauth, setOAuth] = useState<OAuthInfo | null>(null)
  const [oauthError, setOAuthError] = useState('')
  const [unbindOpen, setUnbindOpen] = useState(false)
  const [unbindPassword, setUnbindPassword] = useState('')
  const [unbindBusy, setUnbindBusy] = useState(false)
  const [unbindError, setUnbindError] = useState('')
  const [sessionsError, setSessionsError] = useState('')
  const [sessionsLoading, setSessionsLoading] = useState(true)
  const [tgLink, setTgLink] = useState('')
  const [tgBusy, setTgBusy] = useState(false)
  const [emailPrefBusy, setEmailPrefBusy] = useState(false)
  const removalLock = useRef(false)
  const [removalBusy, setRemovalBusy] = useState(false)
  const [removal, setRemoval] = useState<
    { kind: 'session'; session: SessionItem; ownerId: number | undefined } |
    { kind: 'telegram'; label: string; ownerId: number | undefined } | null>(null)
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [emailPrefs, setEmailPrefs] = useState<Record<string, boolean>>({})
  const [tgInfo, setTgInfo] = useState<TelegramInfo | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [profile, setProfile] = useState<PrivateProfile | null>(null)
  const [profileDraft, setProfileDraft] = useState<PrivateProfile | null>(null)
  const [profileError, setProfileError] = useState('')
  const [profileBusy, setProfileBusy] = useState(false)
  const [profileReload, setProfileReload] = useState(0)

  useEffect(() => {
    const ctrl = new AbortController()
    setProfileError('')
    setProfile(null)
    setProfileDraft(null)
    void apiGet<unknown>('/api/user/profile', { signal: ctrl.signal })
      .then(data => {
        if (ctrl.signal.aborted) return
        if (!isPrivateProfile(data)) throw new Error('读取资料失败')
        setProfile(data)
        setProfileDraft(data)
      })
      .catch(err => { if (!ctrl.signal.aborted) setProfileError(err?.message || '读取资料失败') })
    return () => ctrl.abort()
  }, [user?.id, profileReload])

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    if (profileBusy || !profile || !profileDraft) return
    const patch = diffProfile(profileDraft, profile)
    if (!Object.keys(patch).length) return
    setProfileError('')
    setProfileBusy(true)
    try {
      const saved = await apiPut<unknown>('/api/user/profile', patch)
      if (!isPrivateProfile(saved)) throw new Error('服务器未返回已保存资料')
      setProfile(saved)
      setProfileDraft(saved)
      if (patch.nickname !== undefined) await fetchMe()
      toast.success('个人资料已保存')
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : '保存资料失败')
    } finally {
      setProfileBusy(false)
    }
  }


  const loadExtras = async () => {
    setSessionsLoading(true)
    const [sRes, eRes, tRes, oRes] = await Promise.allSettled([
      apiGet<SessionItem[] | { sessions?: SessionItem[] }>('/api/user/sessions'),
      apiGet<Record<string, boolean>>('/api/user/notifications/email'),
      config.telegram_enabled ? apiGet<TelegramInfo>('/api/user/telegram') : Promise.resolve(null),
      apiGet<OAuthInfo>('/api/user/oauth2'),
    ])
    setSessionsLoading(false)
    setSessionsError(sRes.status === 'rejected' ? sRes.reason?.message || '读取登录设备失败' : '')
    setOAuthError(oRes.status === 'rejected' ? oRes.reason?.message || '读取认证中心失败' : '')
    if (oRes.status === 'fulfilled') setOAuth(oRes.value)
    if (sRes.status === 'fulfilled' && sRes.value) {
      setSessions(Array.isArray(sRes.value) ? sRes.value : sRes.value.sessions || [])
    }
    if (eRes.status === 'fulfilled' && eRes.value) setEmailPrefs(eRes.value)
    if (tRes.status === 'fulfilled' && tRes.value) setTgInfo(tRes.value)
  }

  useEffect(() => {
    setNewEmail(user?.email || '')
    loadExtras()
  }, [user?.email, config.telegram_enabled, config.oauth2_enabled]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!tgLink) return
    let active = true
    const timer = window.setInterval(() => {
      apiGet<TelegramInfo>('/api/user/telegram').then(data => {
        if (active && data?.bound) { setTgInfo(data); setTgLink('') }
      }).catch(() => {})
    }, 2500)
    const stop = window.setTimeout(() => setTgLink(''), 15 * 60_000)
    return () => { active = false; window.clearInterval(timer); window.clearTimeout(stop) }
  }, [tgLink])

  const handlePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (newPassword !== confirmPassword) { toast.error('两次密码不一致'); return }
    setBusy(true)
    try {
      await apiPost('/api/user/password', { old_password: oldPassword, new_password: newPassword })
      toast.success('密码已修改，其他设备会话已失效')
      setOldPassword('')
      setNewPassword('')
      setConfirmPassword('')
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
      const res = await apiPost<{ message?: string; authorization_url?: string }>('/api/user/email', {
        email: newEmail.trim(), ...(user?.email_change_via_oidc ? {} : { password: emailPassword }),
      })
      setEmailPassword('')
      if (res?.authorization_url) { window.location.assign(res.authorization_url); return }
      toast.success(res?.message || '请查收新邮箱的验证邮件')
      await fetchMe()
    } catch (err: any) {
      toast.error(err?.message || '更新邮箱失败')
    } finally {
      setBusy(false)
    }
  }

  const confirmRemoval = async () => {
    if (!removal || removalLock.current || removal.ownerId !== user?.id) return
    const target = removal
    removalLock.current = true
    setRemovalBusy(true)
    try {
      if (target.kind === 'session') {
        if (target.session.current) return
        await apiPost(`/api/user/sessions/${encodeURIComponent(String(target.session.id))}/revoke`)
        setSessions(items => items.filter(item => item.id !== target.session.id))
        toast.success('已吊销该设备会话')
      } else {
        await apiPost('/api/user/telegram/unbind')
        setTgLink('')
        setTgInfo(prev => prev ? { ...prev, bound: false, username: undefined, telegram_id: undefined } : prev)
        toast.success('已解绑 Telegram')
      }
      setRemoval(null)
      await loadExtras()
    } catch (err: any) {
      toast.error(err?.message || (target.kind === 'session' ? '吊销失败' : '解绑失败'))
    } finally {
      removalLock.current = false
      setRemovalBusy(false)
    }
  }

  const toggleEmailPref = async (enabled: boolean) => {
    setEmailPrefBusy(true)
    try {
      const prefs = await apiPut<Record<string, boolean>>('/api/user/notifications/email', { enabled })
      setEmailPrefs(prefs)
      toast.success('邮件提醒偏好已保存')
    } catch (err: any) {
      toast.error(err?.message || '保存失败')
    } finally { setEmailPrefBusy(false) }
  }

  const generateTgBind = async () => {
    setTgBusy(true)
    try {
      const res = await apiPost<{ url?: string }>('/api/user/telegram/bind-token')
      if (!res?.url) throw new Error('未收到绑定链接')
      setTgLink(res.url)
      toast.success('已生成 Telegram 绑定链接')
    } catch (err: any) {
      toast.error(err?.message || '生成失败')
    } finally { setTgBusy(false) }
  }

  const saveTgPref = async (key: 'notify_expiry' | 'notify_traffic', enabled: boolean) => {
    setTgBusy(true)
    try {
      const prefs = await apiPut<TelegramInfo>('/api/user/telegram/notify', { [key]: enabled })
      setTgInfo(prev => ({ ...prev, ...prefs }))
    } catch (err: any) {
      toast.error(err?.message || '保存失败')
    } finally { setTgBusy(false) }
  }

  const bindOAuth = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      const res = await apiPost<{ authorization_url: string }>('/api/user/oauth2/bind', { password: oauthPassword })
      setOAuthPassword('')
      if (!res?.authorization_url) throw new Error('认证中心未返回授权地址')
      window.location.assign(res.authorization_url)
    } catch (err: any) {
      toast.error(err?.message || '绑定失败')
    } finally { setBusy(false) }
  }

  const changeUnbindOpen = (open: boolean) => {
    if (unbindBusy) return
    setUnbindOpen(open)
    setUnbindPassword('')
    setUnbindError('')
  }

  const unbindOAuth = async (e: React.FormEvent) => {
    e.preventDefault()
    if (unbindBusy || !oauth?.can_unbind || !unbindPassword) return
    setUnbindBusy(true)
    setUnbindError('')
    try {
      const updated = await apiPost<OAuthInfo>('/api/user/oauth2/unbind', { password: unbindPassword, confirm: true })
      if (!updated || updated.bound !== false) throw new Error('未能确认解绑，请刷新后查看绑定状态')
      setOAuth(updated)
      setUnbindOpen(false)
      toast.success('已解绑认证中心')
    } catch (err) {
      setUnbindError(err instanceof Error ? err.message : '解绑失败，请重试')
    } finally {
      setUnbindPassword('')
      setUnbindBusy(false)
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

      <Card>
        <CardHeader><CardTitle>基本信息</CardTitle></CardHeader>
        <CardContent><dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><dt>用户名</dt><dd className="break-all">{user?.username}</dd></div>
          <div><dt>邮箱</dt><dd className="break-all">{user?.email || '未绑定'}</dd></div>
          <div><dt>积分</dt><dd>{user?.points ?? 0}</dd></div>
          <div><dt>角色</dt><dd>{user?.is_admin ? '管理员' : '用户'}</dd></div>
        </dl></CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>个人资料</CardTitle>
          <CardDescription>昵称用于显示，不影响登录。联系方式仅本人和管理员可见，留空可清除。</CardDescription>
        </CardHeader>
        <CardContent>
          {profileError && <p role="status" className="mb-2 text-sm text-destructive">{profileError}</p>}
          {profile && profileDraft ? (
            <form className="space-y-3" onSubmit={saveProfile}>
              <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2" disabled={profileBusy}>
                <div className="space-y-1.5">
                  <Label htmlFor="profile-nickname">昵称</Label>
                  <Input id="profile-nickname" autoComplete="nickname" placeholder={user?.username}
                    value={profileDraft.nickname} onChange={e => setProfileDraft({ ...profileDraft, nickname: e.target.value })} />
                </div>
                {contacts.map(({key, label, placeholder}) => (
                  <div className="space-y-1.5" key={key}>
                    <Label htmlFor={key}>{label}</Label>
                    <Input id={key} autoComplete="off" placeholder={placeholder}
                      value={profileDraft[key]} onChange={e => setProfileDraft({ ...profileDraft, [key]: e.target.value })} />
                  </div>
                ))}
              </fieldset>
              <Button type="submit" size="sm" disabled={profileBusy || Object.keys(diffProfile(profileDraft, profile)).length === 0}>
                {profileBusy ? '保存中…' : '保存资料'}
              </Button>
            </form>
          ) : profileError
            ? <Button size="sm" variant="outline" onClick={() => setProfileReload(n => n + 1)}>重试读取资料</Button>
            : <p role="status" className="text-xs text-muted-foreground">正在读取个人资料…</p>}
        </CardContent>
      </Card>
      {(oauth?.enabled || oauth?.bound || (config.oauth2_enabled && oauthError)) && <Card>
        <CardHeader><CardTitle>{oauth?.name || config.oauth2_name || '认证中心'}</CardTitle></CardHeader>
        <CardContent>
          {oauthError ? <p role="alert">{oauthError}</p> : oauth?.bound
            ? <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant="ok">{oauth.enabled ? '已绑定，可使用认证中心登录此账号' : '已绑定，认证中心登录已停用'}</Badge>
                <Button size="sm" variant="outline" disabled={!oauth.can_unbind} onClick={() => changeUnbindOpen(true)}>解绑</Button>
              </div>
              {!oauth.can_unbind && <p className="text-xs text-muted-foreground">
                为避免无法登录，请先设置本地密码。
                {oauth.can_reset_local_password ? '可通过登录页「找回密码」用已验证邮箱设置。' : '请联系管理员重置本地密码。'}
              </p>}
            </div>
            : <form onSubmit={bindOAuth} className="flex flex-wrap items-end gap-3">
              <div className="space-y-1.5"><Label htmlFor="acc-oauth-pw">绑定所需的当前密码</Label>
                <SecretInput id="acc-oauth-pw" autoComplete="current-password" value={oauthPassword} onChange={e => setOAuthPassword(e.target.value)} required />
              </div>
              <Button type="submit" size="sm" disabled={busy}>前往认证中心绑定</Button>
            </form>}
        </CardContent>
      </Card>}
      <Dialog open={unbindOpen} onOpenChange={changeUnbindOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>解绑认证中心</DialogTitle>
            <DialogDescription>解绑后不能再通过此认证中心登录原账号，账号和套餐不变。请输入当前本地密码确认仍可用用户名登录。</DialogDescription>
          </DialogHeader>
          <form onSubmit={unbindOAuth} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="acc-unbind-pw">本地登录密码</Label>
              <SecretInput id="acc-unbind-pw" autoComplete="current-password" value={unbindPassword}
                onChange={e => setUnbindPassword(e.target.value)} disabled={unbindBusy} required />
            </div>
            {unbindError && <p role="alert" className="text-sm text-destructive">{unbindError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" disabled={unbindBusy} onClick={() => changeUnbindOpen(false)}>取消</Button>
              <Button type="submit" size="sm" variant="destructive" disabled={unbindBusy || !unbindPassword}>
                {unbindBusy ? '解绑中…' : '确认解绑'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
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
                  minLength={6}
                  autoComplete="new-password"
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="acc-confirm-pw">确认新密码</Label>
                <SecretInput id="acc-confirm-pw" autoComplete="new-password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} required />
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
                  required
                />
              </div>
              {!user?.email_change_via_oidc && <div className="space-y-1.5">
                <Label htmlFor="acc-email-pw">验证邮箱所需的当前密码</Label>
                <SecretInput id="acc-email-pw" autoComplete="current-password" value={emailPassword} onChange={e => setEmailPassword(e.target.value)} required />
              </div>}
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" size="sm" disabled={busy}>
                  {user?.email_change_via_oidc ? '通过认证中心确认邮箱' : '验证新邮箱'}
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
                    {emailPrefs.available === false && '（站点暂未开启，仍可保存偏好）'}
                  </span>
                  <Switch
                    checked={Boolean(emailPrefs.enabled)}
                    aria-label="接收业务提醒邮件"
                    disabled={emailPrefBusy}
                    onCheckedChange={toggleEmailPref}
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
              {tgInfo?.bound && !!tgInfo.bound_at && (
                <div className="mt-1 text-muted-foreground">绑定时间：{formatDateTime(tgInfo.bound_at)}</div>
              )}
              {tgLink && (
                <a
                  href={tgLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-3 text-primary hover:underline"
                >
                  打开绑定链接
                </a>
              )}
              {tgLink && <Button className="ml-2" variant="outline" size="sm" onClick={async () => {
                if (await copyText(tgLink)) toast.success('已复制')
                else toast.error('复制失败，请手动复制')
              }}>复制链接</Button>}
            </div>
            {tgInfo?.bound && <div className="flex flex-wrap items-center gap-3">
              <Label className="flex items-center gap-1.5"><Switch checked={Boolean(tgInfo.notify_expiry)} disabled={tgBusy} onCheckedChange={v => saveTgPref('notify_expiry', v)} />到期提醒</Label>
              <Label className="flex items-center gap-1.5"><Switch checked={Boolean(tgInfo.notify_traffic)} disabled={tgBusy} onCheckedChange={v => saveTgPref('notify_traffic', v)} />流量不足提醒</Label>
            </div>}
            <div className="flex items-center gap-2">
              {tgInfo?.bound ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={tgBusy || removalBusy}
                  onClick={() => setRemoval({ kind: 'telegram', label: tgInfo.username ? `@${tgInfo.username}` : tgInfo.telegram_id ? `ID ${tgInfo.telegram_id}` : '当前绑定的 Telegram 账号', ownerId: user?.id })}
                >
                  解除绑定
                </Button>
              ) : (
                <Button variant="outline" size="sm" disabled={tgBusy} onClick={generateTgBind}>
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
          {sessionsLoading ? <p role="status">正在读取登录设备…</p> : sessionsError ? (
            <div className="flex items-center gap-2"><p role="alert">{sessionsError}</p><Button variant="outline" size="sm" onClick={loadExtras}>重试</Button></div>
          ) : sessions.length === 0 ? (
            <p className="text-xs text-muted-foreground">没有可显示的登录设备</p>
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
                      disabled={removalBusy}
                      onClick={() => setRemoval({ kind: 'session', session: s, ownerId: user?.id })}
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

      <ConfirmDialog
        open={removal !== null}
        onOpenChange={open => { if (!open && !removalLock.current) setRemoval(null) }}
        title={removal?.kind === 'telegram' ? '解除 Telegram 绑定？' : '让此登录设备下线？'}
        description={removal?.kind === 'telegram'
          ? `将解除「${removal.label}」的绑定并停止发送 Telegram 提醒。`
          : removal ? `将撤销设备会话 #${removal.session.id}（${removal.session.user_agent || 'Web 浏览器'}，${removal.session.ip || '未知 IP'}）；该设备需要重新登录。` : ''}
        confirmText={removal?.kind === 'telegram' ? '确认解绑' : '确认下线'}
        destructive
        loading={removalBusy}
        onConfirm={confirmRemoval}
      />
      <PaletteDialog open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  )
}
