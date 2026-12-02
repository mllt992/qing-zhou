/**
 * [INPUT]: depends on react, Button/Chip/Spinner from @heroui/react, BentoMetricCard/SectionCard, apiGet/apiList/apiPost/apiPut, useAuthStore, fmtDateTime/yuan, copyText
 * [OUTPUT]: exports UserAccountView (/account) profile, OAuth2 binding, email, Telegram, password, and active sessions manager
 * [POS]: user identity, notification channels, security credentials, and session revocation page
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Chip, Spinner } from '@heroui/react'
import { Copy, ExternalLink, KeyRound, Mail, Send, ShieldCheck, Smartphone } from 'lucide-react'
import { apiGet, apiList, apiPost, apiPut } from '@/api/client'
import { BentoMetricCard, SectionCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { useAuthStore } from '@/stores/auth'
import { copyText } from '@/utils/clipboard'
import { fmtDateTime, yuan } from '@/utils/format'

function parseUA(ua: string): string {
  if (!ua) return '未知设备'
  const os = ua.includes('Windows')
    ? 'Windows'
    : ua.includes('Mac')
      ? 'macOS'
      : ua.includes('Linux')
        ? 'Linux'
        : ua.includes('Android')
          ? 'Android'
          : ua.includes('iPhone') || ua.includes('iOS')
            ? 'iOS'
            : '未知'
  const br = ua.includes('Edg/')
    ? 'Edge'
    : ua.includes('Chrome')
      ? 'Chrome'
      : ua.includes('Firefox')
        ? 'Firefox'
        : ua.includes('Safari')
          ? 'Safari'
          : ua.includes('curl')
            ? 'curl'
            : '浏览器'
  return `${os} · ${br}`
}

export function UserAccountView() {
  const user = useAuthStore((s) => s.user)
  const fetchMe = useAuthStore((s) => s.fetchMe)

  // OAuth2
  const [oauthState, setOauthState] = useState({ enabled: false, name: '认证中心', bound: false })
  const [oauthPassword, setOauthPassword] = useState('')
  const [oauthBusy, setOauthBusy] = useState(false)
  const [oauthError, setOauthError] = useState('')

  // Email & notification preference
  const [emailInput, setEmailInput] = useState(user?.email || '')
  const [emailPassword, setEmailPassword] = useState('')
  const [bindingEmail, setBindingEmail] = useState(false)
  const [resendingVerify, setResendingVerify] = useState(false)
  const [emailNotify, setEmailNotify] = useState({ enabled: true, available: false })
  const [emailNotifyLoading, setEmailNotifyLoading] = useState(true)
  const [emailNotifySaving, setEmailNotifySaving] = useState(false)

  // Telegram
  const [tg, setTg] = useState({
    enabled: false,
    bound: false,
    username: '',
    telegram_id: 0,
    notify_expiry: true,
    notify_traffic: true,
    bound_at: 0,
  })
  const [tgLink, setTgLink] = useState('')
  const [bindingTg, setBindingTg] = useState(false)
  const tgPollRef = useRef<number | null>(null)

  // Password
  const [pwForm, setPwForm] = useState({ old: '', next: '', confirm: '' })
  const [changingPw, setChangingPw] = useState(false)

  // Sessions
  const [sessions, setSessions] = useState<any[]>([])
  const [loadingSessions, setLoadingSessions] = useState(false)

  const stopTgPoll = useCallback(() => {
    if (tgPollRef.current !== null) {
      window.clearInterval(tgPollRef.current)
      tgPollRef.current = null
    }
  }, [])

  const loadTelegram = useCallback(async () => {
    try {
      const data = await apiGet<any>('/api/user/telegram')
      if (data) {
        setTg((prev) => ({ ...prev, ...data }))
        if (data.bound) {
          setTgLink('')
          stopTgPoll()
        }
      }
    } catch {}
  }, [stopTgPoll])

  useEffect(() => {
    setEmailInput(user?.email || '')
  }, [user?.email])

  useEffect(() => {
    apiGet<any>('/api/user/oauth2')
      .then((d) => d && setOauthState((prev) => ({ ...prev, ...d })))
      .catch((err: any) => setOauthError(err?.message || ''))

    apiGet<any>('/api/user/notifications/email')
      .then((d) => d && setEmailNotify(d))
      .catch(() => appToast.error('读取邮件提醒偏好失败，请刷新重试'))
      .finally(() => setEmailNotifyLoading(false))

    void loadTelegram()

    setLoadingSessions(true)
    apiList('/api/user/sessions')
      .then(setSessions)
      .catch(() => {})
      .finally(() => setLoadingSessions(false))

    return () => stopTgPoll()
  }, [loadTelegram, stopTgPoll])

  async function handleBindOAuth(e: React.FormEvent) {
    e.preventDefault()
    if (!oauthPassword) return
    setOauthBusy(true)
    setOauthError('')
    try {
      const data = await apiPost<{ authorization_url: string }>('/api/user/oauth2/bind', {
        password: oauthPassword,
      })
      setOauthPassword('')
      window.location.assign(data.authorization_url)
    } catch (err: any) {
      setOauthError(err?.message || '绑定失败')
    } finally {
      setOauthBusy(false)
    }
  }

  async function handleBindEmail(e: React.FormEvent) {
    e.preventDefault()
    if (!emailInput.trim()) {
      appToast.warning('请输入邮箱')
      return
    }
    if (!user?.email_change_via_oidc && !emailPassword) {
      appToast.warning('请输入当前密码')
      return
    }
    setBindingEmail(true)
    try {
      const data = await apiPost<{ message?: string; authorization_url?: string }>('/api/user/email', {
        email: emailInput.trim(),
        password: emailPassword,
      })
      setEmailPassword('')
      if (data?.authorization_url) {
        window.location.assign(data.authorization_url)
        return
      }
      appToast.success(data?.message || '请查看新邮箱中的验证邮件')
      await fetchMe()
    } catch (err: any) {
      appToast.error(err?.message || '绑定失败')
    } finally {
      setBindingEmail(false)
    }
  }

  async function handleResendVerify() {
    setResendingVerify(true)
    try {
      await apiPost('/api/user/resend-verify')
      appToast.success('验证邮件已发送')
    } catch (err: any) {
      appToast.error(err?.message || '发送失败')
    } finally {
      setResendingVerify(false)
    }
  }

  async function toggleEmailNotify(enabled: boolean) {
    if (emailNotifySaving) return
    setEmailNotifySaving(true)
    try {
      const updated = await apiPut<any>('/api/user/notifications/email', { enabled })
      if (updated) setEmailNotify((prev) => ({ ...prev, ...updated }))
      appToast.success('邮件提醒偏好已保存')
    } catch (err: any) {
      appToast.error(err?.message || '保存失败')
    } finally {
      setEmailNotifySaving(false)
    }
  }

  async function handleBindTg() {
    setBindingTg(true)
    try {
      const data = await apiPost<{ url: string }>('/api/user/telegram/bind-token')
      const url = data?.url || ''
      setTgLink(url)
      if (url) {
        appToast.success('绑定链接已生成')
        stopTgPoll()
        tgPollRef.current = window.setInterval(() => {
          void loadTelegram()
        }, 2500)
      }
    } catch (err: any) {
      appToast.error(err?.message || '生成失败')
    } finally {
      setBindingTg(false)
    }
  }

  async function copyTgLink() {
    if (!tgLink) return
    if (await copyText(tgLink)) appToast.success('已复制')
    else appToast.error('复制失败，请手动复制')
  }

  async function handleUnbindTg() {
    try {
      await apiPost('/api/user/telegram/unbind')
      setTg((prev) => ({ ...prev, bound: false, username: '' }))
      setTgLink('')
      appToast.success('已解绑')
    } catch (err: any) {
      appToast.error(err?.message || '解绑失败')
    }
  }

  async function saveTgNotify(patch: { notify_expiry?: boolean; notify_traffic?: boolean }) {
    try {
      const data = await apiPut<any>('/api/user/telegram/notify', patch)
      if (data) {
        setTg((prev) => ({
          ...prev,
          notify_expiry: typeof data.notify_expiry === 'boolean' ? data.notify_expiry : prev.notify_expiry,
          notify_traffic: typeof data.notify_traffic === 'boolean' ? data.notify_traffic : prev.notify_traffic,
        }))
      }
    } catch (err: any) {
      appToast.error(err?.message || '更新失败')
      await loadTelegram()
    }
  }

  async function handleChangePw(e: React.FormEvent) {
    e.preventDefault()
    if (pwForm.next !== pwForm.confirm) {
      appToast.error('两次密码不一致')
      return
    }
    if (!pwForm.next || pwForm.next.length < 6) {
      appToast.error('密码至少 6 位')
      return
    }
    setChangingPw(true)
    try {
      await apiPost('/api/user/password', { old_password: pwForm.old, new_password: pwForm.next })
      appToast.success('密码已修改，其他设备需重新登录')
      setPwForm({ old: '', next: '', confirm: '' })
    } catch (err: any) {
      appToast.error(err?.message || '修改失败')
    } finally {
      setChangingPw(false)
    }
  }

  const isCurrentDevice = useCallback(
    (s: any) => sessions.length > 0 && s.id === sessions[0]?.id,
    [sessions],
  )

  const sortedSessions = useMemo(
    () =>
      [...sessions].sort((a, b) => {
        if (isCurrentDevice(a)) return -1
        if (isCurrentDevice(b)) return 1
        return (b.created_at || 0) - (a.created_at || 0)
      }),
    [sessions, isCurrentDevice],
  )

  async function revokeSession(id: number) {
    try {
      await apiPost(`/api/user/sessions/${id}/revoke`)
      setSessions((prev) => prev.filter((s) => s.id !== id))
      appToast.success('已撤销')
    } catch (err: any) {
      appToast.error(err?.message || '撤销失败')
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">账户设置</h1>
        <p className="mt-1 text-xs text-muted">身份信息、通知渠道、密码与登录设备集中管理</p>
      </div>

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <BentoMetricCard
          label="可用积分"
          value={String(user?.points || 0)}
          sub={yuan(user?.points || 0)}
        />
        <BentoMetricCard
          label="账户邮箱"
          value={user?.email_verified ? '已验证' : user?.email ? '待验证' : '未绑定'}
          sub={user?.email || '建议绑定邮箱接收提醒'}
          badgeTone={user?.email_verified ? 'success' : 'warning'}
          badge={user?.email_verified ? '安全' : '待完善'}
        />
        <BentoMetricCard
          label="Telegram 通知"
          value={tg.bound ? '已绑定' : tg.enabled ? '可绑定' : '未启用'}
          sub={tg.bound ? (tg.username ? `@${tg.username}` : `ID ${tg.telegram_id}`) : 'Bot 提醒与快捷查询'}
          badgeTone={tg.bound ? 'success' : 'neutral'}
          badge={tg.bound ? '已连接' : '未连接'}
        />
        <BentoMetricCard label="登录会话" value={String(sessions.length)} sub="支持逐个踢出其他设备" />
      </div>

      <SectionCard
        title={
          <span className="inline-flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-accent" />
            基本信息
          </span>
        }
      >
        <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-xl border border-separator bg-surface-secondary/50 px-3.5 py-2.5">
            <span className="text-muted">用户名</span>
            <strong className="font-semibold text-foreground">{user?.username}</strong>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-separator bg-surface-secondary/50 px-3.5 py-2.5">
            <span className="text-muted">角色</span>
            <strong className="font-semibold text-foreground">{user?.is_admin ? '管理员' : '普通用户'}</strong>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-separator bg-surface-secondary/50 px-3.5 py-2.5">
            <span className="text-muted">积分余额</span>
            <strong className="font-semibold text-foreground tabular-nums">
              {user?.points || 0} ({yuan(user?.points || 0)})
            </strong>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-xl border border-separator bg-surface-secondary/50 px-3.5 py-2.5">
            <span className="text-muted">邮箱</span>
            <div className="flex items-center gap-2 truncate">
              <strong className="truncate font-semibold text-foreground">{user?.email || '未绑定'}</strong>
              {user?.email ? (
                <Chip size="sm" variant="soft" color={user.email_verified ? 'success' : 'warning'}>
                  {user.email_verified ? '已验证' : '未验证'}
                </Chip>
              ) : null}
            </div>
          </div>
        </div>
      </SectionCard>

      {oauthState.enabled || oauthError ? (
        <SectionCard title={oauthState.name || '认证中心'}>
          {oauthError ? <p className="mb-2 text-xs text-danger">{oauthError}</p> : null}
          {oauthState.bound ? (
            <Chip size="sm" variant="soft" color="success">
              已绑定，可使用认证中心登录此账号
            </Chip>
          ) : oauthState.enabled ? (
            <form onSubmit={handleBindOAuth} className="max-w-md space-y-3 text-xs">
              <p className="text-muted">绑定后可通过认证中心登录当前轻舟账号。请输入当前轻舟密码，再前往认证中心授权。</p>
              <input
                type="password"
                value={oauthPassword}
                onChange={(e) => setOauthPassword(e.target.value)}
                autoComplete="current-password"
                placeholder="当前轻舟密码"
                className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
              />
              <Button type="submit" size="sm" variant="primary" isPending={oauthBusy} isDisabled={!oauthPassword}>
                前往认证中心绑定
              </Button>
            </form>
          ) : null}
        </SectionCard>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard
          title={
            <span className="inline-flex items-center gap-2">
              <Mail className="h-4 w-4 text-accent" />
              邮箱与提醒偏好
            </span>
          }
        >
          <form onSubmit={handleBindEmail} className="space-y-3 text-xs">
            <div className="space-y-2">
              <input
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="输入邮箱地址"
                className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
              />
              {!user?.email_change_via_oidc ? (
                <input
                  type="password"
                  autoComplete="current-password"
                  value={emailPassword}
                  onChange={(e) => setEmailPassword(e.target.value)}
                  placeholder="当前密码"
                  className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                />
              ) : null}
              <Button type="submit" size="sm" variant="primary" isPending={bindingEmail}>
                {user?.email_change_via_oidc ? '通过认证中心确认邮箱' : '验证新邮箱'}
              </Button>
            </div>
            {user?.email && !user.email_verified ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-warning">
                <span>验证邮件可能需要几分钟，请检查垃圾邮件文件夹</span>
                <Button size="sm" variant="secondary" className="h-7" isPending={resendingVerify} onPress={() => void handleResendVerify()}>
                  发送验证邮件
                </Button>
              </div>
            ) : null}
          </form>

          <div className="mt-4 border-t border-separator pt-3.5 text-xs">
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <span className="font-medium text-foreground">接收套餐到期、流量不足及管理员业务通知</span>
              <input
                type="checkbox"
                checked={emailNotify.enabled}
                disabled={emailNotifyLoading || emailNotifySaving}
                onChange={(e) => void toggleEmailNotify(e.target.checked)}
                className="h-4 w-4 rounded border-field-border accent-[var(--accent)]"
              />
            </label>
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
              自动提醒仅发送到已验证邮箱。关闭后仍会收到邮箱验证、找回密码和账号安全邮件。
              {!emailNotify.available ? ' 管理员尚未启用业务提醒邮件，偏好仍可保存。' : ''}
            </p>
          </div>
        </SectionCard>

        <SectionCard
          title={
            <span className="inline-flex items-center gap-2">
              <Send className="h-4 w-4 text-accent" />
              Telegram 绑定
            </span>
          }
        >
          {!tg.enabled ? (
            <p className="text-xs leading-relaxed text-muted">
              管理员尚未配置 Telegram Bot，绑定后可在聊天里查询订阅、套餐和流量，并接收到期 / 流量不足提醒。
            </p>
          ) : tg.bound ? (
            <div className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-separator bg-surface-secondary/50 px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <strong className="text-foreground">
                    {tg.username ? `@${tg.username}` : `ID ${tg.telegram_id}`}
                  </strong>
                  <Chip size="sm" variant="soft" color="success">
                    已绑定
                  </Chip>
                </div>
                <span className="text-[11px] text-muted tabular-nums">绑定于 {fmtDateTime(tg.bound_at)}</span>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={tg.notify_expiry}
                    onChange={(e) => void saveTgNotify({ notify_expiry: e.target.checked })}
                    className="h-3.5 w-3.5 rounded border-field-border accent-[var(--accent)]"
                  />
                  <span className="text-muted">到期提醒</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={tg.notify_traffic}
                    onChange={(e) => void saveTgNotify({ notify_traffic: e.target.checked })}
                    className="h-3.5 w-3.5 rounded border-field-border accent-[var(--accent)]"
                  />
                  <span className="text-muted">流量不足提醒</span>
                </label>
              </div>

              <Button size="sm" variant="outline" onPress={() => void handleUnbindTg()}>
                解除绑定
              </Button>
            </div>
          ) : (
            <div className="space-y-3 text-xs">
              <p className="leading-relaxed text-muted">
                绑定后可在 Telegram 里发送 <code className="rounded bg-surface-secondary px-1">/sub</code>、
                <code className="rounded bg-surface-secondary px-1">/plan</code>、
                <code className="rounded bg-surface-secondary px-1">/traffic</code> 查询，并接收到期通知。
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="primary" isPending={bindingTg} onPress={() => void handleBindTg()}>
                  生成绑定链接
                </Button>
                {tgLink ? (
                  <>
                    <a
                      href={tgLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-1 rounded-xl border border-border bg-surface-secondary px-3 text-xs font-medium text-foreground hover:border-accent"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      打开 Telegram
                    </a>
                    <Button size="sm" variant="ghost" onPress={() => void copyTgLink()}>
                      <Copy className="h-3.5 w-3.5" />
                      复制链接
                    </Button>
                  </>
                ) : null}
              </div>
              {tgLink ? <p className="text-[11px] text-muted">链接 15 分钟内有效，打开后点「开始」即可完成绑定。</p> : null}
            </div>
          )}
        </SectionCard>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[360px_1fr]">
        <SectionCard
          title={
            <span className="inline-flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-accent" />
              修改密码
            </span>
          }
          subtitle="修改后其他设备需重新登录"
        >
          <form onSubmit={handleChangePw} className="space-y-2.5 text-xs">
            <input
              type="password"
              value={pwForm.old}
              onChange={(e) => setPwForm((f) => ({ ...f, old: e.target.value }))}
              placeholder="旧密码"
              autoComplete="current-password"
              className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
            />
            <input
              type="password"
              value={pwForm.next}
              onChange={(e) => setPwForm((f) => ({ ...f, next: e.target.value }))}
              placeholder="新密码（至少 6 位）"
              autoComplete="new-password"
              className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
            />
            <input
              type="password"
              value={pwForm.confirm}
              onChange={(e) => setPwForm((f) => ({ ...f, confirm: e.target.value }))}
              placeholder="确认新密码"
              autoComplete="new-password"
              className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
            />
            <Button type="submit" size="sm" variant="primary" fullWidth isPending={changingPw}>
              {changingPw ? '修改中...' : '修改密码'}
            </Button>
          </form>
        </SectionCard>

        <SectionCard
          title={
            <span className="inline-flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-accent" />
              登录会话
            </span>
          }
          subtitle="撤销不认识或不再使用的设备会话"
        >
          {loadingSessions ? (
            <div className="flex justify-center py-8">
              <Spinner />
            </div>
          ) : sortedSessions.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[460px] border-collapse text-xs">
                <thead>
                  <tr className="border-b border-separator text-left text-[11px] text-muted">
                    <th className="py-2 pr-3 font-medium">设备</th>
                    <th className="px-3 py-2 font-medium">IP</th>
                    <th className="px-3 py-2 font-medium">登录时间</th>
                    <th className="py-2 pl-3 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator">
                  {sortedSessions.map((s) => {
                    const current = isCurrentDevice(s)
                    return (
                      <tr key={s.id}>
                        <td className="py-2.5 pr-3 font-medium text-foreground">
                          <span className="mr-2">{parseUA(s.user_agent)}</span>
                          {current ? (
                            <Chip size="sm" variant="soft" color="success">
                              当前设备
                            </Chip>
                          ) : null}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-muted">{s.ip || '—'}</td>
                        <td className="px-3 py-2.5 text-muted tabular-nums">{fmtDateTime(s.created_at)}</td>
                        <td className="py-2.5 pl-3 text-right">
                          {!current ? (
                            <Button size="sm" variant="danger-soft" className="h-7 px-2.5 text-xs" onPress={() => void revokeSession(s.id)}>
                              撤销
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="py-8 text-center text-xs text-muted">暂无会话记录</div>
          )}
        </SectionCard>
      </div>
    </div>
  )
}
