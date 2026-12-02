/**
 * [INPUT]: depends on react, @heroui/react Button/Input/TextArea/Modal/Spinner/SearchField, useConfigStore, apiGet/apiList/apiPost
 * [OUTPUT]: exports AdminManualNotificationsView Telegram/Email batch notification sender and delivery audit view
 * [POS]: admin route /admin/manual-notifications
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Input, Modal, SearchField, Spinner, TextArea } from '@heroui/react'
import { Eye, Mail, Send, Users } from 'lucide-react'
import { apiGet, apiList, apiPost } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { BentoMetricCard, SectionCard, StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { useConfigStore } from '@/stores/config'
import { fmtDate } from '@/utils/format'

type NotifyChannel = 'telegram' | 'email' | 'both'
type TargetType = 'all' | 'selected'

export function AdminManualNotificationsView() {
  const config = useConfigStore((s) => s.config)
  const fetchConfig = useConfigStore((s) => s.fetchConfig)

  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [channel, setChannel] = useState<NotifyChannel>('telegram')
  const [targetType, setTargetType] = useState<TargetType>('all')
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [userSearch, setUserSearch] = useState('')
  const [lastFocused, setLastFocused] = useState<'title' | 'content'>('content')

  const [notifyVars, setNotifyVars] = useState<{ key: string; desc: string }[]>([])
  const [users, setUsers] = useState<any[]>([])
  const [history, setHistory] = useState<any[]>([])
  const [loadingUsers, setLoadingUsers] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [sending, setSending] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [detail, setDetail] = useState<any | null>(null)
  const [showDetail, setShowDetail] = useState(false)

  const titleRef = useRef<HTMLInputElement | null>(null)
  const contentRef = useRef<HTMLTextAreaElement | null>(null)
  const timerRef = useRef<number | null>(null)

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true)
    try {
      const [uList, vList] = await Promise.all([
        apiList('/api/admin/manual-notifications/users'),
        apiList('/api/admin/manual-notifications/vars'),
      ])
      setUsers(uList)
      setNotifyVars(vList)
    } catch (e: any) {
      appToast.error(e?.message || '读取用户列表失败')
    } finally {
      setLoadingUsers(false)
    }
  }, [])

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true)
    try {
      setHistory(await apiList('/api/admin/manual-notifications'))
    } catch (e: any) {
      appToast.error(e?.message || '读取发送历史失败')
    } finally {
      setLoadingHistory(false)
    }
  }, [])

  useEffect(() => {
    void fetchConfig()
    void loadUsers()
    void loadHistory()
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [fetchConfig, loadUsers, loadHistory])

  useEffect(() => {
    if (channel === 'telegram' && !config.telegram_enabled && config.email_enabled) {
      setChannel('email')
    } else if (channel === 'email' && !config.email_enabled && config.telegram_enabled) {
      setChannel('telegram')
    }
  }, [channel, config.telegram_enabled, config.email_enabled])

  const channelReady = useMemo(() => {
    if (channel === 'telegram') return Boolean(config.telegram_enabled)
    if (channel === 'email') return Boolean(config.email_enabled)
    return Boolean(config.telegram_enabled && config.email_enabled)
  }, [channel, config.telegram_enabled, config.email_enabled])

  const channelHint = useMemo(() => {
    if (channel === 'telegram' && !config.telegram_enabled) return '尚未配置 Telegram Bot，无法发送 Telegram 通知。'
    if (channel === 'email' && !config.email_enabled) return '尚未配置邮件服务，无法发送邮件通知。'
    if (channel === 'both' && (!config.telegram_enabled || !config.email_enabled)) {
      return '同时发送需要 Telegram Bot 与邮件服务均已配置。'
    }
    return ''
  }, [channel, config.telegram_enabled, config.email_enabled])

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase()
    if (!q) return users
    return users.filter(
      (u) =>
        String(u.username || '').toLowerCase().includes(q) ||
        String(u.email || '').toLowerCase().includes(q),
    )
  }, [users, userSearch])

  const totalSent = useMemo(() => history.reduce((acc, item) => acc + (item.sent || 0), 0), [history])
  const totalFailed = useMemo(() => history.reduce((acc, item) => acc + (item.failed || 0), 0), [history])

  function insertVar(key: string) {
    const tok = `{{${key}}}`
    const el = lastFocused === 'title' ? titleRef.current : contentRef.current
    const cur = lastFocused === 'title' ? title : content
    const setVal = lastFocused === 'title' ? setTitle : setContent
    if (!el) {
      setVal(cur + tok)
      return
    }
    const start = el.selectionStart ?? cur.length
    const end = el.selectionEnd ?? cur.length
    setVal(cur.slice(0, start) + tok + cur.slice(end))
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + tok.length, start + tok.length)
    })
  }

  function channelLabel(ch: string) {
    if (ch === 'email') return '邮件'
    if (ch === 'both') return 'Telegram + 邮件'
    return 'Telegram'
  }

  function handleSendClick() {
    if (!title.trim()) {
      appToast.warning('请填写标题')
      return
    }
    if (!channelReady) {
      appToast.warning(channelHint || '当前渠道不可用')
      return
    }
    if (targetType === 'selected' && selectedIds.length === 0) {
      appToast.warning('请选择至少一个用户')
      return
    }
    setConfirmOpen(true)
  }

  async function submitSend() {
    setSending(true)
    try {
      const created = await apiPost<any>('/api/admin/manual-notifications', {
        title,
        content,
        target_type: targetType,
        channel,
        user_ids: selectedIds,
      })
      appToast.success(`通知已创建，共 ${created.total} 条投递`)
      setTitle('')
      setContent('')
      setSelectedIds([])
      setConfirmOpen(false)
      await loadHistory()
      if (timerRef.current) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => void loadHistory(), 1200)
    } catch (e: any) {
      appToast.error(e?.message || '发送失败')
    } finally {
      setSending(false)
    }
  }

  async function openDetail(id: number) {
    try {
      setDetail(await apiGet(`/api/admin/manual-notifications/${id}`))
      setShowDetail(true)
    } catch (e: any) {
      appToast.error(e?.message || '加载发送详情失败')
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-foreground">手动通知</h2>
        <p className="mt-0.5 text-xs text-muted">
          通过 Telegram 或邮件向全部正常用户或指定用户群发消息，并追踪逐人投递结果。
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <BentoMetricCard label="可选接收用户" value={String(users.length)} icon={<Users className="h-3.5 w-3.5" />} />
        <BentoMetricCard label="历史发送任务" value={String(history.length)} icon={<Mail className="h-3.5 w-3.5" />} />
        <BentoMetricCard label="累计发送成功" value={String(totalSent)} badge="已送达" badgeTone="success" />
        <BentoMetricCard
          label="累计发送失败"
          value={String(totalFailed)}
          badge={totalFailed > 0 ? '需留意' : '正常'}
          badgeTone={totalFailed > 0 ? 'danger' : 'neutral'}
        />
      </div>

      <SectionCard title="发送通知">
        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">标题（支持变量替换）</label>
            <Input
              ref={titleRef}
              value={title}
              maxLength={100}
              onChange={(e) => setTitle(e.target.value)}
              onFocus={() => setLastFocused('title')}
              placeholder="例如：{{username}}，套餐即将到期"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-muted">正文内容（最多 3000 字）</label>
            <TextArea
              ref={contentRef}
              value={content}
              rows={5}
              maxLength={3000}
              onChange={(e) => setContent(e.target.value)}
              onFocus={() => setLastFocused('content')}
              placeholder="支持 {{username}} 等变量，发送时按每位收件人自动替换"
            />
          </div>

          {notifyVars.length ? (
            <div>
              <div className="mb-1.5 text-xs font-medium text-muted">点击插入变量到当前光标位置：</div>
              <div className="flex flex-wrap gap-1.5">
                {notifyVars.map((v) => (
                  <button
                    key={v.key}
                    type="button"
                    onClick={() => insertVar(v.key)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface-secondary/60 px-2.5 py-1 text-xs transition-colors hover:border-accent/50"
                  >
                    <code className="font-mono text-accent">{`{{${v.key}}}`}</code>
                    <span className="text-muted">{v.desc}</span>
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-muted">
                Telegram 与邮件渠道均会自动替换已知变量；订阅地址不会作为变量下发。
              </p>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <div className="mb-1.5 text-xs font-medium text-muted">发送渠道</div>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['telegram', 'Telegram', !config.telegram_enabled],
                    ['email', '邮件', !config.email_enabled],
                    ['both', 'Telegram + 邮件', !config.telegram_enabled || !config.email_enabled],
                  ] as const
                ).map(([k, label, disabled]) => (
                  <button
                    key={k}
                    type="button"
                    disabled={disabled}
                    onClick={() => setChannel(k)}
                    className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                      channel === k
                        ? 'border-accent bg-accent-soft text-accent-soft-foreground'
                        : 'border-border bg-surface-secondary text-muted hover:text-foreground'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-xs font-medium text-muted">接收用户范围</div>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['all', '全部正常用户'],
                    ['selected', '指定用户'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setTargetType(k)}
                    className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                      targetType === k
                        ? 'border-accent bg-accent-soft text-accent-soft-foreground'
                        : 'border-border bg-surface-secondary text-muted hover:text-foreground'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {targetType === 'selected' ? (
            <div className="space-y-2 rounded-2xl border border-border bg-surface-secondary/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SearchField aria-label="筛选用户" value={userSearch} onChange={setUserSearch} className="w-64">
                  <Input placeholder="搜索用户名或邮箱..." />
                </SearchField>
                <span className="text-xs text-muted">
                  已选 <strong className="text-foreground">{selectedIds.length}</strong> 位用户
                </span>
              </div>
              {loadingUsers ? (
                <div className="flex justify-center py-4">
                  <Spinner />
                </div>
              ) : (
                <div className="grid max-h-52 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                  {filteredUsers.map((u) => {
                    const checked = selectedIds.includes(u.id)
                    return (
                      <label
                        key={u.id}
                        className={`flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs ${
                          checked ? 'border-accent/50 bg-accent-soft/50' : 'border-border bg-surface'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedIds((prev) =>
                              prev.includes(u.id) ? prev.filter((id) => id !== u.id) : [...prev, u.id],
                            )
                          }
                        />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">{u.username}</div>
                          <div className="truncate text-[10.5px] text-muted">
                            {u.email || '无邮箱'} · {u.telegram_bound ? 'TG已绑' : 'TG未绑'}
                          </div>
                        </div>
                      </label>
                    )
                  })}
                </div>
              )}
            </div>
          ) : null}

          <div className="rounded-xl bg-surface-secondary/70 px-3 py-2 text-xs text-muted">
            “全部正常用户”包含所有未封禁的非管理员账号。未绑定对应渠道的用户会记入历史并标记为「未发送」。
          </div>

          {channelHint ? (
            <div className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
              {channelHint}
            </div>
          ) : null}

          <div>
            <Button variant="primary" isPending={sending} isDisabled={!channelReady} onPress={handleSendClick}>
              <Send className="h-3.5 w-3.5" />
              确认发送
            </Button>
          </div>
        </div>
      </SectionCard>

      <SectionCard title="发送历史">
        {loadingHistory ? (
          <div className="flex justify-center py-8">
            <Spinner />
          </div>
        ) : history.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted">暂无发送记录</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-separator text-muted">
                <tr>
                  <th className="px-3 py-2.5 font-medium">时间</th>
                  <th className="px-3 py-2.5 font-medium">标题</th>
                  <th className="px-3 py-2.5 font-medium">范围</th>
                  <th className="px-3 py-2.5 font-medium">渠道</th>
                  <th className="px-3 py-2.5 font-medium">总数</th>
                  <th className="px-3 py-2.5 font-medium">成功 / 未发送 / 失败</th>
                  <th className="px-3 py-2.5 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-separator">
                {history.map((r) => (
                  <tr key={r.id} className="hover:bg-surface-secondary/40">
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-muted">{fmtDate(r.created_at)}</td>
                    <td className="max-w-xs truncate px-3 py-2.5 font-medium text-foreground">{r.title}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-muted">
                      {r.target_type === 'all' ? '全部用户' : '指定用户'}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-foreground">{channelLabel(r.channel)}</td>
                    <td className="px-3 py-2.5 tabular-nums text-foreground">{r.total}</td>
                    <td className="px-3 py-2.5 tabular-nums whitespace-nowrap">
                      <span className="text-success">{r.sent}</span> /{' '}
                      <span className="text-warning">{r.skipped}</span> /{' '}
                      <span className="text-danger">{r.failed}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <Button size="sm" variant="outline" onPress={() => void openDetail(r.id)}>
                        <Eye className="h-3.5 w-3.5" />
                        详情
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <ConfirmModal
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="确认发送通知"
        description={`确定通过 ${channelLabel(channel)} 向${
          targetType === 'all' ? '全部正常用户' : `选中的 ${selectedIds.length} 个用户`
        }发送此通知吗？`}
        confirmText="确认发送"
        loading={sending}
        onConfirm={submitSend}
      />

      <Modal isOpen={showDetail} onOpenChange={setShowDetail}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="lg" placement="center">
            <Modal.Dialog className="max-h-[86vh] overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-separator pb-3">
                <Modal.Heading className="text-base font-semibold">发送详情</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="overflow-y-auto py-4 text-xs">
                {detail ? (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3 rounded-2xl border border-border bg-surface-secondary/50 p-3.5 sm:grid-cols-4">
                      <div>
                        <div className="text-muted">标题</div>
                        <div className="font-semibold text-foreground">{detail.notification.title}</div>
                      </div>
                      <div>
                        <div className="text-muted">时间</div>
                        <div className="font-semibold text-foreground">{fmtDate(detail.notification.created_at)}</div>
                      </div>
                      <div>
                        <div className="text-muted">渠道</div>
                        <div className="font-semibold text-foreground">
                          {channelLabel(detail.notification.channel)}
                        </div>
                      </div>
                      <div>
                        <div className="text-muted">投递统计</div>
                        <div className="font-semibold text-foreground">
                          成功 {detail.notification.sent} / 未发 {detail.notification.skipped} / 失败{' '}
                          {detail.notification.failed}
                        </div>
                      </div>
                      <div className="col-span-full border-t border-separator pt-2">
                        <div className="mb-1 text-muted">正文</div>
                        <div className="whitespace-pre-wrap text-foreground">{detail.notification.content || '—'}</div>
                      </div>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-border">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead className="bg-surface-secondary/70 text-muted">
                          <tr>
                            <th className="px-3 py-2">用户</th>
                            <th className="px-3 py-2">渠道</th>
                            <th className="px-3 py-2">邮箱</th>
                            <th className="px-3 py-2">状态</th>
                            <th className="px-3 py-2">发送时间</th>
                            <th className="px-3 py-2">原因</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-separator">
                          {(detail.recipients || []).map((rec: any, i: number) => {
                            const st =
                              rec.status === 'sent'
                                ? { status: 'online' as const, label: '已发送' }
                                : rec.status === 'failed'
                                  ? { status: 'offline' as const, label: '失败' }
                                  : rec.status === 'skipped'
                                    ? { status: 'warning' as const, label: '未发送' }
                                    : { status: 'info' as const, label: '发送中' }
                            return (
                              <tr key={`${rec.user_id}-${rec.channel}-${i}`}>
                                <td className="px-3 py-2 font-medium text-foreground">
                                  {rec.username} (#{rec.user_id})
                                </td>
                                <td className="px-3 py-2 text-muted">
                                  {rec.channel === 'email' ? '邮件' : 'Telegram'}
                                </td>
                                <td className="px-3 py-2 text-muted">{rec.email || '—'}</td>
                                <td className="px-3 py-2">
                                  <StatusPill status={st.status} label={st.label} />
                                </td>
                                <td className="px-3 py-2 tabular-nums text-muted">
                                  {rec.sent_at ? fmtDate(rec.sent_at) : '—'}
                                </td>
                                <td className="max-w-xs truncate px-3 py-2 text-danger">{rec.error || '—'}</td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}
              </Modal.Body>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </div>
  )
}
