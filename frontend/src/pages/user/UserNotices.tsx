import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { refreshSidebarIndicators } from '@/utils/sidebarIndicators'
import { useSearchParams } from 'react-router-dom'
import React, { useEffect, useRef, useState } from 'react'
import { ArrowRight, Bell, CheckCheck, MessageSquare, Pin, Plus, RefreshCw, Send } from 'lucide-react'
import { apiGet, apiPost } from '@/api'
import { formatDateTime } from '@/utils/format'
import { renderMarkdown } from '@/utils/markdown'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface Announcement {
  id: number
  title: string
  content: string
  pinned?: boolean
  read?: boolean
  created_at: number
}

interface InboxPage {
  items: InAppNotice[]
  unread_count: number
  has_more?: boolean
  next_before_id?: number
}

function inboxURL(unread:boolean, before:number) {
  const params = new URLSearchParams()
  if (unread) params.set('unread','1')
  if (before) params.set('before_id', String(before))
  return '/api/user/notifications' + (params.size ? '?' + params.toString() : '')
}

interface InAppNotice {
  id: number
  title: string
  content: string
  category: string
  read_at: number
  created_at: number
}

type ReadableNotice = Announcement | InAppNotice

function readableSummary(raw: string) {
  const normalized = raw.slice(0, 4096)
    .replace(/!?\[([^\]\n]+)\]\([^\s)]*(?:\)|$)/g, '$1')
    .replace(/https?:\/\/[^\s)]+/g, '链接')
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+])\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*|`([^`]+)`/g, '$1$2')
    .replace(/\s+/g, ' ').trim()
  if (!normalized) return '暂无正文'
  return normalized.length > 210 ? normalized.slice(0, 210).trimEnd() + '…' : normalized
}

function NoticeCard({ item, onOpen, disabled }: { item: ReadableNotice; disabled?:boolean; onOpen: (opener: HTMLButtonElement) => void }) {
  const isInbox = 'read_at' in item
  const heading = `user-${isInbox ? 'inbox' : 'announcement'}-${item.id}`
  return (
    <article aria-labelledby={heading} className="relative flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-3 text-card-foreground shadow-xs transition-colors hover:border-primary/40 sm:p-4">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        {!isInbox && item.pinned && <Badge variant="info"><Pin className="size-3" />置顶</Badge>}
        {(isInbox ? !item.read_at : !item.read) && <Badge variant="warn">未读</Badge>}
        {isInbox && <Badge variant="outline">{item.category === 'ticket' ? '工单' : item.category === 'refund' ? '退款' : '通知'}</Badge>}
        {!!item.created_at && <time dateTime={new Date(item.created_at * 1000).toISOString()} className="tabular-nums">{formatDateTime(item.created_at)}</time>}
      </div>
      <h2 id={heading} className="line-clamp-2 min-w-0 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{item.title}</h2>
      <p className="line-clamp-3 min-w-0 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{readableSummary(item.content || '')}</p>
      <footer className="mt-auto flex min-w-0 border-t border-border pt-2">
        <Button size="sm" disabled={disabled} variant="ghost" className="after:absolute after:inset-0 after:rounded-lg after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-ring" aria-label={`查看详情：${item.title}`} onClick={(event) => onOpen(event.currentTarget)}>
          查看详情 <ArrowRight className="size-3.5" />
        </Button>
      </footer>
    </article>
  )
}

interface Ticket {
  id: number
  subject: string
  category: string
  priority: string
  status: string
  last_message?: string
  message_count: number
  created_at: number
  updated_at: number
}

interface TicketMessage {
  id: number
  author_role: string
  author_name: string
  body: string
  created_at: number
}

const TICKET_STATUS: Record<string, { label: string; variant: 'ok' | 'warn' | 'info' | 'default' }> = {
  open: { label: '待处理', variant: 'warn' },
  replied: { label: '已回复', variant: 'info' },
  closed: { label: '已关闭', variant: 'default' },
}

const CATEGORY_LABEL: Record<string, string> = {
  general: '常规',
  node: '节点线路',
  billing: '积分订单',
  account: '账号安全',
  other: '其他',
}

export function UserNotices({ ticketsOnly = false }: { ticketsOnly?: boolean }) {
  const toast = useToast()
  const [params] = useSearchParams()
  const requestedAnnouncement = ticketsOnly ? null : params.get('announcement')
  const openedAnnouncement = useRef<string | null>(null)
  const [tab, setTab] = useState<'announcements' | 'inbox' | 'tickets'>(ticketsOnly ? 'tickets' : 'announcements')
  const [items, setItems] = useState<Announcement[]>([])
  const [inbox, setInbox] = useState<InAppNotice[]>([])
  const [unreadInbox, setUnreadInbox] = useState(0)
  const [unreadOnly,setUnreadOnly] = useState(false)
  const [cursors,setCursors] = useState([0])
  const [nextCursor,setNextCursor] = useState(0)
  const [inboxBusy,setInboxBusy] = useState(false)
  const [confirmAll,setConfirmAll] = useState(false)
  const inboxRequest = useRef(0)

  const applyPage = (data:InboxPage, unread:boolean, history:number[]) => {
    setInbox(data.items ?? [])
    setUnreadInbox(data.unread_count)
    setUnreadOnly(unread)
    setCursors(history)
    setNextCursor(data.has_more ? data.next_before_id ?? 0 : 0)
  }
  const changePage = async (unread:boolean, history:number[]) => {
    const request = ++inboxRequest.current
    setInboxBusy(true)
    try {
      const data = await apiGet<InboxPage>(inboxURL(unread, history[history.length-1]))
      if (request === inboxRequest.current) applyPage(data,unread,history)
    } catch(e:any) {
      if (request === inboxRequest.current) toast.error(e?.message || '加载通知失败，请重试。')
    } finally {
      if (request === inboxRequest.current) setInboxBusy(false)
    }
  }
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [loading, setLoading] = useState(true)
  const [errors, setErrors] = useState<{ announcements?: string; inbox?: string; tickets?: string }>({})
  const ticketRequest = useRef(0)
  const [reading, setReading] = useState<ReadableNotice | null>(null)
  const noticeOpener = useRef<HTMLButtonElement | null>(null)

  const ticketOpener = useRef<HTMLButtonElement | null>(null)

  const [createOpen, setCreateOpen] = useState(false)
  const [newSubject, setNewSubject] = useState('')
  const [newCategory, setNewCategory] = useState('node')
  const [newPriority, setNewPriority] = useState('normal')
  const [newBody, setNewBody] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const [activeTicket, setActiveTicket] = useState<Ticket | null>(null)
  const [ticketMsgs, setTicketMsgs] = useState<TicketMessage[]>([])
  const [replyBody, setReplyBody] = useState('')

  const load = async () => {
    const request = ++inboxRequest.current
    setLoading(true)
    setErrors({})
    try {
      const [aRes, iRes, tRes] = await Promise.allSettled([
        ticketsOnly ? Promise.resolve(undefined) : apiGet<Announcement[] | { announcements?: Announcement[] }>('/api/user/announcements'),
        ticketsOnly ? Promise.resolve(undefined) : apiGet<InboxPage>(inboxURL(unreadOnly, 0)),
        ticketsOnly ? apiGet<{ items?: Ticket[] }>('/api/user/tickets') : Promise.resolve(undefined),
      ])
      setErrors({
        announcements: aRes.status === 'rejected' ? aRes.reason?.message || '读取公告失败' : undefined,
        inbox: iRes.status === 'rejected' ? iRes.reason?.message || '读取站内通知失败' : undefined,
        tickets: tRes.status === 'rejected' ? tRes.reason?.message || '读取工单失败' : undefined,
      })
      if (aRes.status === 'fulfilled') {
        setItems(Array.isArray(aRes.value) ? aRes.value : aRes.value?.announcements || [])
      }
      if (request === inboxRequest.current && iRes.status === 'fulfilled' && iRes.value) applyPage(iRes.value,unreadOnly,[0])
      if (tRes.status === 'fulfilled') {
        setTickets(tRes.value?.items || [])
      }
    } catch (e: any) {
      const message = e?.message || '加载通知失败'
      setErrors({ announcements: message, inbox: message, tickets: message })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  useEffect(() => {
    if (!requestedAnnouncement) {
      openedAnnouncement.current = null
      return
    }
    if (openedAnnouncement.current === requestedAnnouncement) return
    const announced = items.find(item => String(item.id) === requestedAnnouncement)
    if (!announced) return
    openedAnnouncement.current = requestedAnnouncement
    noticeOpener.current = null
    setTab('announcements')
    setReading(announced)
  }, [items, requestedAnnouncement])

  const markAllRead = async () => {
    try {
      if (tab === 'inbox') {
        setInboxBusy(true)
        const data = await apiPost<{unread_count:number}>('/api/user/notifications/read', { all: true })
        refreshSidebarIndicators()
        setInbox((prev) => prev.map((n) => ({ ...n, read_at: Date.now() / 1000 })))
        setUnreadInbox(data.unread_count)
        setConfirmAll(false)
        if (unreadOnly) await changePage(true,[0])
      } else {
        await apiPost('/api/user/announcements/read', {})
        refreshSidebarIndicators()
        setItems((prev) => prev.map((a) => ({ ...a, read: true })))
      }
      toast.success('已全部标为已读')
    } catch (e: any) {
      toast.error(e?.message || '操作失败')
    } finally {
      setInboxBusy(false)
    }
  }

  const markOneInboxRead = async (n: InAppNotice) => {
    if (n.read_at > 0) return
    try {
      setInboxBusy(true)
      const data = await apiPost<{unread_count?:number}>('/api/user/notifications/read', { ids: [n.id] })
      refreshSidebarIndicators()
      setInbox((prev) => prev.map((x) => (x.id === n.id ? { ...x, read_at: Math.floor(Date.now() / 1000) } : x)))
      setUnreadInbox((v) => data?.unread_count ?? Math.max(0, v - 1))
    } catch {
      toast.error('标记已读失败，请重新打开通知。')
    } finally {
      setInboxBusy(false)
    }
  }

  const openNotice = (item: ReadableNotice, opener: HTMLButtonElement) => {
    noticeOpener.current = opener
    setReading(item)
    if ('read_at' in item) void markOneInboxRead(item)
  }

  const openTicket = async (t: Ticket) => {
    const request = ++ticketRequest.current
    setActiveTicket(t)
    setTicketMsgs([])
    setReplyBody('')
    try {
      const res = await apiGet<{ ticket: Ticket; messages: TicketMessage[] }>(`/api/user/tickets/${t.id}`)
      if (ticketRequest.current !== request) return
      setActiveTicket(res.ticket)
      setTicketMsgs(res.messages || [])
    } catch (e: any) {
      if (ticketRequest.current === request) toast.error(e?.message || '加载工单详情失败')
    }
  }

  const createTicket = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newSubject.trim() || !newBody.trim()) return
    setSubmitting(true)
    try {
      const res = await apiPost<{ ticket: Ticket; messages: TicketMessage[] }>('/api/user/tickets', {
        subject: newSubject.trim(),
        category: newCategory,
        priority: newPriority,
        body: newBody.trim(),
      })
      refreshSidebarIndicators()
      toast.success('工单已提交')
      setCreateOpen(false)
      setNewSubject('')
      setNewBody('')
      await load()
      if (res?.ticket) {
        setActiveTicket(res.ticket)
        setTicketMsgs(res.messages || [])
      }
    } catch (e: any) {
      toast.error(e?.message || '提交工单失败')
    } finally {
      setSubmitting(false)
    }
  }

  const sendReply = async () => {
    if (!activeTicket || !replyBody.trim()) return
    setSubmitting(true)
    try {
      await apiPost(`/api/user/tickets/${activeTicket.id}/messages`, { body: replyBody.trim() })
      refreshSidebarIndicators()
      setReplyBody('')
      toast.success('回复已发送')
      await openTicket(activeTicket)
      load()
    } catch (e: any) {
      toast.error(e?.message || '发送回复失败')
    } finally {
      setSubmitting(false)
    }
  }

  const closeTicket = async () => {
    if (!activeTicket) return
    try {
      await apiPost(`/api/user/tickets/${activeTicket.id}/close`, {})
      refreshSidebarIndicators()
      toast.success('工单已关闭')
      setActiveTicket((prev) => (prev ? { ...prev, status: 'closed' } : null))
      load()
    } catch (e: any) {
      toast.error(e?.message || '关闭失败')
    }
  }

  if (loading && items.length === 0 && inbox.length === 0 && tickets.length === 0) {
    return <LoadingState text="加载公告通知与工单…" />
  }
  const error = errors[tab]
  const visibleInbox = unreadOnly ? inbox.filter(item => !item.read_at) : inbox

  return (
    <div className="min-w-0 max-w-full space-y-4 max-sm:px-0.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{ticketsOnly ? '我的工单' : '通知公告'}</h1>
          <p className="text-xs text-muted-foreground">{ticketsOnly ? '提交并跟进支持请求' : '查看站点公告与站内提醒'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tab === 'tickets' ? (
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> 提交工单
            </Button>
          ) : (
            <Button variant="outline" size="sm" disabled={loading || inboxBusy} onClick={() => tab === 'inbox' ? setConfirmAll(true) : void markAllRead()}>
              <CheckCheck className="h-3.5 w-3.5" /> 全部已读
            </Button>
          )}
          <Button variant="outline" size="icon" disabled={loading || inboxBusy} onClick={load} aria-label="刷新">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {!ticketsOnly && <div className="flex flex-wrap items-center gap-1 border-b border-border pb-2">
        <button
          type="button"
          onClick={() => setTab('announcements')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
            tab === 'announcements' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'
          }`}
        >
          <Pin className="h-3.5 w-3.5" /> 站点公告 ({items.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('inbox')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
            tab === 'inbox' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'
          }`}
        >
          <Bell className="h-3.5 w-3.5" /> 站内通知
          {unreadInbox > 0 && <Badge variant="warn">{unreadInbox}</Badge>}
        </button>
      </div>}

      {error && <ErrorState message={error} onRetry={load} />}
      {!error && tab === 'announcements' && (
        items.length === 0 ? (
          <EmptyState title="暂无公告" description="站点发布维护或更新通知后将在此展示。" />
        ) : (
          <div className="grid min-w-0 max-w-full grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-3">
            {items.map(item => <NoticeCard key={item.id} item={item} onOpen={opener => openNotice(item, opener)} />)}
          </div>
        )
      )}

      <ConfirmDialog open={confirmAll} onOpenChange={setConfirmAll} title="将全部站内通知标为已读？"
        description="包括未加载的历史通知和当前筛选之外的通知。不会删除通知、工单或退款记录。"
        confirmText="全部标为已读" loading={inboxBusy} onConfirm={markAllRead} />
      {!error && tab === 'inbox' && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant={unreadOnly ? 'default' : 'outline'} size="sm" aria-pressed={unreadOnly} disabled={loading || inboxBusy}
              onClick={() => changePage(!unreadOnly,[0])}>仅看未读</Button>
            <span className="text-xs text-muted-foreground">第 {cursors.length} 页 · 未读 {unreadInbox}</span>
          </div>
          {visibleInbox.length === 0 ? (
            <EmptyState title={unreadOnly ? '本页暂无未读通知' : '暂无站内通知'} description="工单回复、退款进度和管理员通知会出现在这里。" />
          ) : (
            <div className="grid min-w-0 max-w-full grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-3">
              {visibleInbox.map(item => <NoticeCard key={item.id} item={item} disabled={inboxBusy || loading} onOpen={opener => openNotice(item, opener)} />)}
            </div>
          )}
          {(nextCursor > 0 || cursors.length > 1) && <nav aria-label="站内通知分页" className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" size="sm" disabled={loading || inboxBusy || cursors.length === 1} onClick={() => changePage(unreadOnly, cursors.slice(0,-1))}>上一页</Button>
            <Button variant="outline" size="sm" disabled={loading || inboxBusy || !nextCursor} onClick={() => changePage(unreadOnly, [...cursors,nextCursor])}>下一页</Button>
          </nav>}
        </>
      )}

      {!error && tab === 'tickets' && (
        tickets.length === 0 ? (
          <EmptyState
            title="暂无工单"
            description="遇到节点、订阅或订单问题时可随时提交工单联系管理员。"
            action={
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" /> 提交工单
              </Button>
            }
          />
        ) : (
          <div className="space-y-2.5">
            {tickets.map((t) => {
              const st = TICKET_STATUS[t.status] || { label: t.status, variant: 'default' as const }
              return (
                <Card
                  key={t.id}
                  className="relative p-4 transition-colors hover:bg-muted/30 focus-within:ring-2 focus-within:ring-ring"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-muted-foreground">#{t.id}</span>
                      <Badge variant={st.variant}>{st.label}</Badge>
                      <Badge variant="outline">{CATEGORY_LABEL[t.category] || t.category}</Badge>
                      <h2 className="text-sm font-semibold">{t.subject}</h2>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted-foreground tabular-nums">
                        更新于 {formatDateTime(t.updated_at)}
                      </span>
                      <Button size="sm" variant="outline" aria-label={`查看工单：${t.subject}`} onClick={event => {
                        ticketOpener.current = event.currentTarget
                        void openTicket(t)
                      }} className="after:absolute after:inset-0">查看详情<ArrowRight size={14}/></Button>
                    </div>
                  </div>
                  {t.last_message && (
                    <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">{t.last_message}</p>
                  )}
                </Card>
              )
            })}
          </div>
        )
      )}

      {/* 公告与站内通知共享全文抽屉；仅站内通知沿用打开标为已读。 */}
      <Sheet open={!!reading} onOpenChange={(o) => !o && setReading(null)}>
        <SheetContent size="lg" onCloseAutoFocus={(event) => {
          const opener = noticeOpener.current
          noticeOpener.current = null
          if (opener?.isConnected) {
            event.preventDefault()
            opener.focus({ preventScroll: true })
          }
        }}>
          <SheetHeader>
            <SheetTitle className="overflow-visible whitespace-normal [overflow-wrap:anywhere]">{reading?.title}</SheetTitle>
            <SheetDescription>
              {reading && 'read_at' in reading ? '站内通知' : '站点公告'}{reading?.created_at ? ` · ${formatDateTime(reading.created_at)}` : ''}
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="min-w-0">
            <div
              className="md-body min-w-0 max-w-full text-sm leading-relaxed text-foreground [overflow-wrap:anywhere] [&_img]:h-auto [&_img]:max-w-full [&_pre]:max-w-full"
              dangerouslySetInnerHTML={{ __html: renderMarkdown(reading?.content || '暂无正文') }}
            />
          </SheetBody>
          <SheetFooter><Button variant="outline" onClick={() => setReading(null)}>返回列表</Button></SheetFooter>
        </SheetContent>
      </Sheet>

      {/* 新建工单抽屉 */}
      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>提交工单</SheetTitle>
            <SheetDescription>详细描述遇到的问题，管理员会尽快回复</SheetDescription>
          </SheetHeader>
          <SheetBody>
            <form onSubmit={createTicket} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="tkt-subject">标题</Label>
                <Input
                  id="tkt-subject"
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  placeholder="简要概括问题"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="tkt-cat">分类</Label>
                  <select
                    id="tkt-cat"
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="node">节点线路</option>
                    <option value="billing">积分订单</option>
                    <option value="account">账号安全</option>
                    <option value="general">常规咨询</option>
                    <option value="other">其他</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="tkt-pri">优先级</Label>
                  <select
                    id="tkt-pri"
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value)}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="low">低</option>
                    <option value="normal">普通</option>
                    <option value="high">高</option>
                    <option value="urgent">紧急</option>
                  </select>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tkt-body">问题描述</Label>
                <Textarea
                  id="tkt-body"
                  rows={6}
                  value={newBody}
                  onChange={(e) => setNewBody(e.target.value)}
                  placeholder="请填写客户端类型、出错时间或订单号等信息"
                  required
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                  取消
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting ? '提交中…' : '提交工单'}
                </Button>
              </div>
            </form>
          </SheetBody>
        </SheetContent>
      </Sheet>

      {/* 工单会话抽屉 */}
      <Sheet open={!!activeTicket} onOpenChange={(o) => { if (!o) { ticketRequest.current++; setActiveTicket(null) } }}>
        <SheetContent size="md" onCloseAutoFocus={event => {
          const opener = ticketOpener.current
          ticketOpener.current = null
          if (opener?.isConnected) { event.preventDefault(); opener.focus() }
        }}>
          <SheetHeader>
            <SheetTitle>
              #{activeTicket?.id} {activeTicket?.subject}
            </SheetTitle>
            <SheetDescription className="flex flex-wrap items-center gap-2">
              {activeTicket && (
                <>
                  <Badge variant={(TICKET_STATUS[activeTicket.status] || { variant: 'default' }).variant}>
                    {(TICKET_STATUS[activeTicket.status] || { label: activeTicket.status }).label}
                  </Badge>
                  <span>{CATEGORY_LABEL[activeTicket.category] || activeTicket.category}</span>
                </>
              )}
            </SheetDescription>
          </SheetHeader>
          <SheetBody className="flex h-full flex-col gap-3">
            <div className="flex-1 space-y-2.5 overflow-y-auto">
              {ticketMsgs.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-lg border p-3 text-xs ${
                    m.author_role === 'admin'
                      ? 'border-primary/30 bg-primary/5'
                      : 'border-border bg-muted/30'
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
                    <span className="font-medium text-foreground">
                      {m.author_role === 'admin' ? `管理员 (${m.author_name || '支持'})` : m.author_name || '我'}
                    </span>
                    <span className="tabular-nums">{formatDateTime(m.created_at)}</span>
                  </div>
                  <div className="whitespace-pre-wrap leading-relaxed">{m.body}</div>
                </div>
              ))}
            </div>
            <div className="space-y-2 border-t border-border pt-3">
              <Label htmlFor="ticket-reply">回复内容</Label>
              <Textarea
                id="ticket-reply"
                rows={3}
                value={replyBody}
                onChange={(e) => setReplyBody(e.target.value)}
                placeholder="输入补充说明或回复…"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                {activeTicket?.status !== 'closed' ? (
                  <Button variant="outline" size="sm" onClick={closeTicket}>
                    关闭工单
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">工单已关闭，回复将重新开启</span>
                )}
                <Button size="sm" onClick={sendReply} disabled={submitting || !replyBody.trim()}>
                  <Send className="h-3.5 w-3.5" /> 发送回复
                </Button>
              </div>
            </div>
          </SheetBody>
        </SheetContent>
      </Sheet>
    </div>
  )
}
