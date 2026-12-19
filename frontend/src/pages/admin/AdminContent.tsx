import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Edit3, Mail, MessageSquare, Pin, Plus, RefreshCw, Save, Send, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost, apiPut } from '@/api'
import { fmtDateTime } from '@/utils/format'
import { mdToHtml } from '@/utils/markdown'
import { useToast } from '@/contexts/ToastContext'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { EmptyState, LoadingState } from '@/components/shared/EmptyState'
import { cn } from '@/lib/utils'

interface TicketItem {
  id: number
  user_id: number
  username?: string
  subject: string
  category: string
  priority: string
  status: string
  last_message?: string
  message_count: number
  updated_at: number
}

interface TicketMsg {
  id: number
  author_role: string
  author_name: string
  body: string
  created_at: number
}

interface EmailTpl {
  key: string
  label: string
  subject: string
  body: string
}

const TICKET_STATUS_MAP: Record<string, { label: string; variant: 'ok' | 'warn' | 'info' | 'default' }> = {
  open: { label: '待处理', variant: 'warn' },
  replied: { label: '已回复', variant: 'info' },
  closed: { label: '已关闭', variant: 'default' },
}

export function AdminContent() {
  const location = useLocation()
  const toast = useToast()

  const [tab, setTab] = useState<'announcements' | 'notify' | 'tickets' | 'help' | 'email'>(
    location.pathname.includes('help')
      ? 'help'
      : location.pathname.includes('manual-notifications')
        ? 'notify'
        : location.pathname.includes('tickets')
          ? 'tickets'
          : 'announcements',
  )
  const [announcements, setAnnouncements] = useState<any[]>([])
  const [notifications, setNotifications] = useState<any[]>([])
  const [helpDocs, setHelpDocs] = useState<any[]>([])
  const [tickets, setTickets] = useState<TicketItem[]>([])
  const [ticketCounts, setTicketCounts] = useState<Record<string, number>>({})
  const [emailTpls, setEmailTpls] = useState<EmailTpl[]>([])
  const [emailSettings, setEmailSettings] = useState<Record<string, string>>({})
  const [selectedDocId, setSelectedDocId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)

  const [drawerMode, setDrawerMode] = useState<null | 'announcement' | 'notify' | 'help' | 'ticket'>(null)
  const [editId, setEditId] = useState<number | null>(null)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [notifyChannel, setNotifyChannel] = useState<'in_app' | 'telegram' | 'email' | 'both'>('in_app')
  const [published, setPublished] = useState(true)
  const [previewInDrawer, setPreviewInDrawer] = useState(false)
  const [saving, setSaving] = useState(false)

  const [activeTicket, setActiveTicket] = useState<TicketItem | null>(null)
  const [ticketMsgs, setTicketMsgs] = useState<TicketMsg[]>([])
  const [ticketUser, setTicketUser] = useState<any>(null)
  const [ticketReply, setTicketReply] = useState('')
  const [ticketFilter, setTicketFilter] = useState('')

  const load = async () => {
    setLoading(true)
    const [aRes, nRes, hRes, tRes, dRes, sRes] = await Promise.allSettled([
      apiList<any>('/api/admin/announcements'),
      apiList<any>('/api/admin/manual-notifications'),
      apiList<any>('/api/admin/help'),
      apiGet<{ items?: TicketItem[]; counts?: Record<string, number> }>(
        `/api/admin/tickets${ticketFilter ? `?status=${ticketFilter}` : ''}`,
      ),
      apiGet<{ email?: EmailTpl[] }>('/api/admin/settings/default-templates'),
      apiGet<Record<string, string>>('/api/admin/settings'),
    ])
    if (aRes.status === 'fulfilled') setAnnouncements(aRes.value)
    if (nRes.status === 'fulfilled') setNotifications(nRes.value)
    if (hRes.status === 'fulfilled') {
      setHelpDocs(hRes.value)
      if (hRes.value.length > 0 && selectedDocId === null) setSelectedDocId(hRes.value[0].id)
    }
    if (tRes.status === 'fulfilled') {
      setTickets(tRes.value?.items || [])
      setTicketCounts(tRes.value?.counts || {})
    }
    if (dRes.status === 'fulfilled' && Array.isArray(dRes.value?.email)) {
      setEmailTpls(dRes.value.email)
    }
    if (sRes.status === 'fulfilled' && sRes.value) {
      setEmailSettings(sRes.value)
    }
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [ticketFilter]) // eslint-disable-line react-hooks/exhaustive-deps

  const openAnn = (item?: any) => {
    setEditId(item?.id ?? null)
    setTitle(item?.title || '')
    setContent(item?.content || '')
    setPublished(item ? item.enabled !== false : true)
    setPreviewInDrawer(false)
    setDrawerMode('announcement')
  }

  const openNotify = () => {
    setEditId(null)
    setTitle('')
    setContent('')
    setNotifyChannel('in_app')
    setPreviewInDrawer(false)
    setDrawerMode('notify')
  }

  const openHelp = (doc?: any) => {
    setEditId(doc?.id ?? null)
    setTitle(doc?.title || '')
    setContent(doc?.content || '')
    setPublished(doc ? doc.published !== false : true)
    setPreviewInDrawer(false)
    setDrawerMode('help')
  }

  const openTicket = async (t: TicketItem) => {
    setActiveTicket(t)
    setTicketReply('')
    setDrawerMode('ticket')
    try {
      const res = await apiGet<{ ticket: TicketItem; messages: TicketMsg[]; user?: any }>(
        `/api/admin/tickets/${t.id}`,
      )
      setActiveTicket(res.ticket)
      setTicketMsgs(res.messages || [])
      setTicketUser(res.user || null)
    } catch (e: any) {
      toast.error(e?.message || '读取工单详情失败')
    }
  }

  const handleSave = async () => {
    if (!title.trim()) {
      toast.error('请填写标题')
      return
    }
    setSaving(true)
    try {
      if (drawerMode === 'announcement') {
        const body = { title: title.trim(), content, enabled: published }
        if (editId) await apiPut(`/api/admin/announcements/${editId}`, body)
        else await apiPost('/api/admin/announcements', body)
        toast.success(editId ? '公告已更新' : '公告已发布')
      } else if (drawerMode === 'notify') {
        await apiPost('/api/admin/manual-notifications', {
          title: title.trim(),
          content,
          target_type: 'all',
          channel: notifyChannel,
        })
        toast.success('通知任务已提交')
      } else if (drawerMode === 'help') {
        const body = { title: title.trim(), content, published, sort_order: 0 }
        if (editId) await apiPut(`/api/admin/help/${editId}`, body)
        else await apiPost('/api/admin/help', body)
        toast.success(editId ? '帮助文档已保存' : '帮助文档已创建')
      }
      setDrawerMode(null)
      load()
    } catch (e: any) {
      toast.error(e?.message || '操作失败')
    } finally {
      setSaving(false)
    }
  }

  const sendAdminTicketReply = async (nextStatus = 'replied') => {
    if (!activeTicket || !ticketReply.trim()) return
    setSaving(true)
    try {
      await apiPost(`/api/admin/tickets/${activeTicket.id}/reply`, {
        body: ticketReply.trim(),
        status: nextStatus,
      })
      toast.success('回复已发送并推送站内通知')
      setTicketReply('')
      await openTicket(activeTicket)
      load()
    } catch (e: any) {
      toast.error(e?.message || '发送失败')
    } finally {
      setSaving(false)
    }
  }

  const setTicketStatus = async (id: number, status: string) => {
    try {
      await apiPut(`/api/admin/tickets/${id}/status`, { status })
      toast.success('工单状态已更新')
      if (activeTicket?.id === id) setActiveTicket((p) => (p ? { ...p, status } : null))
      load()
    } catch (e: any) {
      toast.error(e?.message || '更新状态失败')
    }
  }

  const saveEmailTemplates = async () => {
    setSaving(true)
    try {
      const payload: Record<string, string> = {}
      for (const t of emailTpls) {
        payload[`${t.key}_subject`] = emailSettings[`${t.key}_subject`] ?? ''
        payload[`${t.key}_body`] = emailSettings[`${t.key}_body`] ?? ''
      }
      await apiPut('/api/admin/settings', payload)
      toast.success('邮件提醒模板已保存（留空则使用内置默认模板）')
    } catch (e: any) {
      toast.error(e?.message || '保存模板失败')
    } finally {
      setSaving(false)
    }
  }

  if (loading && announcements.length === 0 && helpDocs.length === 0 && tickets.length === 0) {
    return <LoadingState text="加载内容通知…" />
  }
  const currentDoc = helpDocs.find((d) => d.id === selectedDocId) || helpDocs[0] || null

  return (
    <div className="stack">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">内容通知</h1>
          <p className="text-xs text-muted-foreground">公告、站内通知、工单处理、帮助文档与邮件提醒模板</p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
        <TabsList>
          <TabsTrigger value="announcements">公告 ({announcements.length})</TabsTrigger>
          <TabsTrigger value="notify">站内通知 ({notifications.length})</TabsTrigger>
          <TabsTrigger value="tickets">工单处理 ({ticketCounts.open ?? tickets.length})</TabsTrigger>
          <TabsTrigger value="help">帮助文档 ({helpDocs.length})</TabsTrigger>
          <TabsTrigger value="email">邮件提醒</TabsTrigger>
        </TabsList>

        <TabsContent value="announcements" className="stack">
          <div className="flex justify-end">
            <Button size="sm" onClick={() => openAnn()}>
              <Plus className="h-3.5 w-3.5" /> 新建公告
            </Button>
          </div>
          {announcements.length === 0 ? (
            <EmptyState title="暂无公告" />
          ) : (
            <div className="panel divide-y divide-border bg-card">
              {announcements.map((a) => (
                <div key={a.id} className="qz881-content-row">
                  <div className="min-w-0 flex-1">
                    <div className="qz881-content-head">
                      <strong className="text-sm">{a.title}</strong>
                      {a.pinned && <Badge variant="info">已置顶</Badge>}
                      {a.enabled === false && <Badge variant="default">已停用</Badge>}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {a.content} · {fmtDateTime(a.created_at)}
                    </p>
                  </div>
                  <div className="qz881-content-actions">
                    <Button
                      variant={a.pinned ? 'secondary' : 'ghost'}
                      size="icon"
                      aria-pressed={Boolean(a.pinned)}
                      aria-label={a.pinned ? '取消置顶' : '置顶公告'}
                      onClick={async () => {
                        await apiPut(`/api/admin/announcements/${a.id}`, { ...a, pinned: !a.pinned })
                        load()
                      }}
                    >
                      <Pin className={cn('h-3.5 w-3.5', a.pinned && 'fill-current')} />
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => openAnn(a)}>
                      <Edit3 className="h-3.5 w-3.5" /> 编辑
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`删除公告 ${a.title}`}
                      onClick={async () => {
                        await apiDelete(`/api/admin/announcements/${a.id}`)
                        toast.success('已删除公告')
                        load()
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="notify" className="stack">
          <div className="flex justify-end">
            <Button size="sm" onClick={openNotify}>
              <Send className="h-3.5 w-3.5" /> 新建通知
            </Button>
          </div>
          {notifications.length === 0 ? (
            <EmptyState title="暂无发送记录" />
          ) : (
            <div className="panel divide-y divide-border bg-card text-xs">
              {notifications.map((n) => (
                <div key={n.id} className="qz881-content-row">
                  <div>
                    <div className="qz881-content-head">
                      <strong className="text-sm">{n.title}</strong>
                      <Badge variant="outline">
                        {n.channel === 'in_app' ? '站内通知' : n.channel === 'email' ? '邮件' : n.channel === 'both' ? 'Telegram+邮件' : 'Telegram'}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground tabular-nums">
                      共 {n.total ?? 0} · 成功 {n.sent ?? 0} · 失败 {n.failed ?? 0} · 跳过 {n.skipped ?? 0} · {fmtDateTime(n.created_at)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="tickets" className="stack">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { key: '', label: `全部 (${ticketCounts.total ?? tickets.length})` },
                { key: 'open', label: `待处理 (${ticketCounts.open ?? 0})` },
                { key: 'replied', label: `已回复 (${ticketCounts.replied ?? 0})` },
                { key: 'closed', label: `已关闭 (${ticketCounts.closed ?? 0})` },
              ].map((f) => (
                <Button
                  key={f.key}
                  variant={ticketFilter === f.key ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setTicketFilter(f.key)}
                >
                  {f.label}
                </Button>
              ))}
            </div>
          </div>
          {tickets.length === 0 ? (
            <EmptyState title="暂无工单" description="用户提交的支持工单将在此展示。" />
          ) : (
            <div className="panel divide-y divide-border bg-card">
              {tickets.map((t) => {
                const st = TICKET_STATUS_MAP[t.status] || { label: t.status, variant: 'default' as const }
                return (
                  <div key={t.id} className="qz881-content-row">
                    <div className="min-w-0 flex-1">
                      <div className="qz881-content-head">
                        <span className="font-mono text-xs text-muted-foreground">#{t.id}</span>
                        <Badge variant={st.variant}>{st.label}</Badge>
                        <strong className="text-sm">{t.subject}</strong>
                        <span className="text-xs text-muted-foreground">{t.username || `UID ${t.user_id}`}</span>
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        {t.last_message || '—'} · 更新于 {fmtDateTime(t.updated_at)}
                      </p>
                    </div>
                    <div className="qz881-content-actions">
                      <Button variant="outline" size="sm" onClick={() => openTicket(t)}>
                        <MessageSquare className="h-3.5 w-3.5" /> 处理
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`删除工单 #${t.id}`}
                        onClick={async () => {
                          await apiDelete(`/api/admin/tickets/${t.id}`)
                          toast.success('工单已删除')
                          load()
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="help" className="stack">
          <div className="flex justify-end">
            <Button size="sm" onClick={() => openHelp()}>
              <Plus className="h-3.5 w-3.5" /> 新建文档
            </Button>
          </div>
          {helpDocs.length === 0 ? (
            <EmptyState title="暂无帮助文档" />
          ) : (
            <div className="wiki">
              <aside className="panel qz881-doc-menu bg-card">
                <h3>目录</h3>
                {helpDocs.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setSelectedDocId(d.id)}
                    className={cn(
                      'flex items-center gap-2 rounded-md px-2 py-1.5 text-xs',
                      currentDoc?.id === d.id ? 'bg-accent font-semibold text-foreground' : 'text-muted-foreground hover:bg-muted',
                    )}
                  >
                    <span className="truncate">{d.title}</span>
                    {d.published === false && <Badge variant="warn">草稿</Badge>}
                  </button>
                ))}
              </aside>
              <article className="panel reading-doc bg-card">
                {currentDoc && (
                  <>
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                      <h2 className="text-lg font-semibold">{currentDoc.title}</h2>
                      <div className="flex items-center gap-2">
                        <Button variant="outline" size="sm" onClick={() => openHelp(currentDoc)}>
                          <Edit3 className="h-3.5 w-3.5" /> 编辑
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="删除文档"
                          onClick={async () => {
                            await apiDelete(`/api/admin/help/${currentDoc.id}`)
                            toast.success('文档已删除')
                            setSelectedDocId(null)
                            load()
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                        </Button>
                      </div>
                    </div>
                    <div
                      className="md-body text-sm leading-relaxed"
                      dangerouslySetInnerHTML={{ __html: mdToHtml(currentDoc.content || '') }}
                    />
                  </>
                )}
              </article>
            </div>
          )}
        </TabsContent>

        <TabsContent value="email" className="stack">
          <div className="panel space-y-4 bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-muted-foreground" />
                <div>
                  <h2 className="text-sm font-semibold">业务提醒邮件模板</h2>
                  <p className="text-xs text-muted-foreground">支持变量：&#123;&#123;plan&#125;&#125;、&#123;&#123;expiry&#125;&#125;、&#123;&#123;remaining&#125;&#125;、&#123;&#123;remain_pct&#125;&#125;；留空使用内置默认。SMTP 服务由系统管理维护。</p>
                </div>
              </div>
              <Button size="sm" disabled={saving} onClick={saveEmailTemplates}>
                <Save className="h-3.5 w-3.5" /> {saving ? '保存中…' : '保存模板'}
              </Button>
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {emailTpls.map((t) => (
                <div key={t.key} className="space-y-2 rounded-md border border-border p-3 text-xs">
                  <div className="font-semibold">{t.label}</div>
                  <div className="space-y-1">
                    <Label htmlFor={`${t.key}-sub`}>邮件标题</Label>
                    <Input
                      id={`${t.key}-sub`}
                      value={emailSettings[`${t.key}_subject`] ?? ''}
                      onChange={(e) =>
                        setEmailSettings((p) => ({ ...p, [`${t.key}_subject`]: e.target.value }))
                      }
                      placeholder={t.subject}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${t.key}-body`}>邮件正文</Label>
                    <Textarea
                      id={`${t.key}-body`}
                      rows={3}
                      value={emailSettings[`${t.key}_body`] ?? ''}
                      onChange={(e) =>
                        setEmailSettings((p) => ({ ...p, [`${t.key}_body`]: e.target.value }))
                      }
                      placeholder={t.body}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </TabsContent>
      </Tabs>

      {/* 公告 / 通知 / 文档 右侧抽屉 */}
      <Sheet open={drawerMode !== null && drawerMode !== 'ticket'} onOpenChange={(o) => !o && setDrawerMode(null)}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>
              {drawerMode === 'announcement'
                ? editId ? '编辑公告' : '新建公告'
                : drawerMode === 'notify'
                  ? '发送通知'
                  : editId ? '编辑帮助文档' : '新建帮助文档'}
            </SheetTitle>
            <SheetDescription>关闭保留列表筛选，取消不保存</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3 text-xs">
            <div className="space-y-1">
              <Label htmlFor="cnt-title">标题</Label>
              <Input id="cnt-title" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            {drawerMode === 'notify' && (
              <div className="space-y-1">
                <Label htmlFor="cnt-channel">发送渠道</Label>
                <select
                  id="cnt-channel"
                  value={notifyChannel}
                  onChange={(e) => setNotifyChannel(e.target.value as any)}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-xs"
                >
                  <option value="in_app">站内通知（写入用户收件箱，无需 SMTP/TG）</option>
                  <option value="telegram">Telegram 机器人</option>
                  <option value="email">邮件通知</option>
                  <option value="both">Telegram + 邮件</option>
                </select>
              </div>
            )}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label htmlFor="cnt-body">正文（支持 Markdown）</Label>
                <Button variant="ghost" size="sm" onClick={() => setPreviewInDrawer((v) => !v)}>
                  {previewInDrawer ? '返回编辑' : '预览'}
                </Button>
              </div>
              {previewInDrawer ? (
                <div
                  className="md-body min-h-[200px] rounded-md border border-border p-3 text-sm"
                  dangerouslySetInnerHTML={{ __html: mdToHtml(content) }}
                />
              ) : (
                <Textarea
                  id="cnt-body"
                  rows={10}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                />
              )}
            </div>
            {drawerMode !== 'notify' && (
              <div className="flex items-center justify-between rounded-md border border-border p-2.5">
                <span>{drawerMode === 'announcement' ? '立即启用' : '立即发布'}</span>
                <Switch checked={published} onCheckedChange={setPublished} />
              </div>
            )}
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={() => setDrawerMode(null)}>取消</Button>
            <Button disabled={saving} onClick={handleSave}>
              {saving ? '提交中…' : drawerMode === 'notify' ? '立即发送' : '保存'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* 工单处理抽屉 */}
      <Sheet open={drawerMode === 'ticket'} onOpenChange={(o) => !o && setDrawerMode(null)}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>
              工单 #{activeTicket?.id} · {activeTicket?.subject}
            </SheetTitle>
            <SheetDescription>
              {ticketUser
                ? `用户：${ticketUser.username} · ${ticketUser.email || '未绑邮箱'} · 积分 ${ticketUser.points}`
                : activeTicket?.username || ''}
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="flex h-full flex-col gap-3">
            <div className="flex-1 space-y-2.5 overflow-y-auto">
              {ticketMsgs.map((m) => (
                <div
                  key={m.id}
                  className={cn(
                    'rounded-lg border p-3 text-xs',
                    m.author_role === 'admin'
                      ? 'border-primary/30 bg-primary/5'
                      : 'border-border bg-muted/30',
                  )}
                >
                  <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
                    <strong className="text-foreground">
                      {m.author_role === 'admin' ? `管理员 (${m.author_name})` : m.author_name || '用户'}
                    </strong>
                    <span className="tabular-nums">{fmtDateTime(m.created_at)}</span>
                  </div>
                  <div className="whitespace-pre-wrap leading-relaxed">{m.body}</div>
                </div>
              ))}
            </div>
            <div className="space-y-2 border-t border-border pt-3">
              <Textarea
                rows={4}
                value={ticketReply}
                onChange={(e) => setTicketReply(e.target.value)}
                placeholder="输入管理员回复（将自动推送站内通知给用户）"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-1.5">
                  {activeTicket && activeTicket.status !== 'closed' && (
                    <Button variant="outline" size="sm" onClick={() => setTicketStatus(activeTicket.id, 'closed')}>
                      关闭工单
                    </Button>
                  )}
                  {activeTicket && activeTicket.status === 'closed' && (
                    <Button variant="outline" size="sm" onClick={() => setTicketStatus(activeTicket.id, 'open')}>
                      重新打开
                    </Button>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" disabled={saving || !ticketReply.trim()} onClick={() => sendAdminTicketReply('replied')}>
                    <Send className="h-3.5 w-3.5" /> 回复
                  </Button>
                  <Button variant="secondary" size="sm" disabled={saving || !ticketReply.trim()} onClick={() => sendAdminTicketReply('closed')}>
                    回复并关闭
                  </Button>
                </div>
              </div>
            </div>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </div>
  )
}
