import { refreshSidebarIndicators } from '@/utils/sidebarIndicators'
import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { ArrowRight, Bold, Code, CodeXml, Edit3, Heading, Italic, Link2, List, ListOrdered, Minus, Quote, Table2, Mail, MessageSquare, Pin, Plus, RefreshCw, Save, Send, Trash2 } from 'lucide-react'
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
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { EmptyState, LoadingState } from '@/components/shared/EmptyState'
import { cn } from '@/lib/utils'

const markdownActions = [
  { label: '插入标题', Icon: Heading, before: '## ' },
  { label: '粗体', Icon: Bold, before: '**', after: '**' },
  { label: '斜体', Icon: Italic, before: '*', after: '*' },
  { label: '链接', Icon: Link2, before: '[', after: '](url)' },
  { label: '行内代码', Icon: Code, before: '`', after: '`' },
  { label: '代码块', Icon: CodeXml, before: '```\n', after: '\n```' },
  { label: '无序列表', Icon: List, before: '- ' },
  { label: '有序列表', Icon: ListOrdered, before: '1. ' },
  { label: '引用', Icon: Quote, before: '> ' },
  { label: '表格', Icon: Table2, before: '| 列1 | 列2 |\n|------|------|\n| 内容 | 内容 |' },
  { label: '分割线', Icon: Minus, before: '\n---\n' },
]

function replaceSelection(field: HTMLInputElement | HTMLTextAreaElement, apply: (value: string) => void, prefix: string, suffix = '', preserve = false) {
  const value = field.value
  const start = field.selectionStart ?? value.length
  const end = field.selectionEnd ?? start
  const body = preserve ? value.slice(start, end) : ''
  const next = value.slice(0, start) + prefix + body + suffix + value.slice(end)
  if (field.maxLength >= 0 && next.length > field.maxLength) return false
  apply(next)
  requestAnimationFrame(() => {
    if (!field.isConnected) return
    field.focus()
    field.setSelectionRange(start + prefix.length, start + prefix.length + body.length)
  })
  return true
}

interface AnnouncementItem {
  id: number
  title: string
  content: string
  pinned: boolean
  enabled: boolean
  start_at?: number
  end_at?: number
  created_at?: number
}

function announcementSummary(raw: string) {
  const normalized = raw.slice(0, 4096)
    .replace(/!?\[([^\]\n]+)\]\([^\s)]*(?:\)|$)/g, '$1')
    .replace(/https?:\/\/[^\s)]+/g, '链接')
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+])\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*|`([^`]+)`/g, '$1$2')
    .replace(/\s+/g, ' ').trim()
  if (!normalized) return '暂无正文'
  return normalized.length > 210 ? normalized.slice(0, 210).trimEnd() + '…' : normalized
}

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

interface NoticeUser { id: number; username: string; email?: string }
interface NoticeVar { key: string; desc: string }
interface NoticeDelivery { notification: { title: string; scheduled_at?: number }; recipients: { id?: number; user_id?: number; username?: string; status?: string; error?: string; error_message?: string }[] }

export function announcementTimeValue(ts?: number) {
  if (!ts) return ''
  const dt = new Date(ts * 1000)
  const local = new Date(dt.getTime() - dt.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 19)
}

export function serializeAnnouncementDates(start: string, end: string) {
  const start_at = start ? Math.floor(Date.parse(start) / 1000) : 0
  const end_at = end ? Math.floor(Date.parse(end) / 1000) : 0
  if (!Number.isFinite(start_at) || !Number.isFinite(end_at) || (start_at && end_at && start_at >= end_at)) {
    throw new Error('结束时间必须晚于开始时间')
  }
  return { start_at, end_at }
}

const TICKET_STATUS_MAP: Record<string, { label: string; variant: 'ok' | 'warn' | 'info' | 'default' }> = {
  open: { label: '待处理', variant: 'warn' },
  replied: { label: '已回复', variant: 'info' },
  closed: { label: '已关闭', variant: 'default' },
}

type HelpRevision = { id: number; title: string; category: string; content?: string; published: boolean; recorded_at: number }

function HelpHistory({ docId }: { docId: number }) {
  const [items, setItems] = useState<HelpRevision[]>([])
  const [next, setNext] = useState(0)
  const [selected, setSelected] = useState<HelpRevision | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const path = `/api/admin/help/${docId}/revisions`
  const load = async (before = 0) => {
    setBusy(true)
    setError('')
    try {
      const page = await apiGet<{ items: HelpRevision[]; next_before: number }>(path + (before ? '?before=' + before : ''))
      setItems(old => before ? [...old, ...page.items] : page.items)
      setNext(page.next_before)
    } catch (e: any) { setError(e?.message || '读取版本历史失败') }
    finally { setBusy(false) }
  }
  const open = async (id: number) => {
    setBusy(true)
    setError('')
    try { setSelected(await apiGet<HelpRevision>(`${path}/${id}`)) }
    catch (e: any) { setError(e?.message || '读取版本失败') }
    finally { setBusy(false) }
  }
  useEffect(() => { void load() }, [docId]) // eslint-disable-line react-hooks/exhaustive-deps
  return <section className="space-y-2" aria-label="版本历史">
    {error && <p role="alert">{error}</p>}
    {busy && <p role="status">读取中…</p>}
    {selected ? <>
      <Button variant="outline" size="sm" onClick={() => setSelected(null)}>返回版本列表</Button>
      <h3 className="font-semibold">{selected.title}</h3>
      <p className="text-xs text-muted-foreground">{selected.category || '使用指南'} · {selected.published ? '已发布' : '草稿'} · {new Date(selected.recorded_at * 1000).toLocaleString()}</p>
      <div className="md-body text-sm" dangerouslySetInnerHTML={{ __html: mdToHtml(selected.content || '') }} />
    </> : <>
      {!busy && !error && !items.length && <p className="text-sm text-muted-foreground">暂无版本记录</p>}
      {error && !items.length && <Button size="sm" variant="outline" disabled={busy} onClick={() => void load()}>重试</Button>}
      <ul className="space-y-2">{items.map(v => <li key={v.id}><Button size="sm" variant="outline" disabled={busy} onClick={() => void open(v.id)}>#{v.id} · {new Date(v.recorded_at * 1000).toLocaleString()} · {v.title} · {v.published ? '已发布' : '草稿'}</Button></li>)}</ul>
      {!!next && <Button size="sm" variant="outline" disabled={busy} onClick={() => void load(next)}>更早版本</Button>}
    </>}
  </section>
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
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([])
  const [detailAnnouncement, setDetailAnnouncement] = useState<AnnouncementItem | null>(null)
  const detailOpener = useRef<HTMLButtonElement | null>(null)
  const [notifications, setNotifications] = useState<any[]>([])
  const [helpDocs, setHelpDocs] = useState<any[]>([])
  const [tickets, setTickets] = useState<TicketItem[]>([])
  const [ticketCounts, setTicketCounts] = useState<Record<string, number>>({})
  const [emailTpls, setEmailTpls] = useState<EmailTpl[]>([])
  const [emailSettings, setEmailSettings] = useState<Record<string, string>>({})
  const [emailBaseline, setEmailBaseline] = useState<Record<string, string>>({})
  const [contentFailures, setContentFailures] = useState<string[]>([])
  const [selectedDocId, setSelectedDocId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)

  const [drawerMode, setDrawerMode] = useState<null | 'announcement' | 'announcement-detail' | 'notify' | 'help' | 'ticket' | 'delivery'>(null)
  const [editId, setEditId] = useState<number | null>(null)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [notifyChannel, setNotifyChannel] = useState<'in_app' | 'telegram' | 'email' | 'both'>('in_app')
  const [published, setPublished] = useState(true)
  const [previewInDrawer, setPreviewInDrawer] = useState(false)
  const [helpMode, setHelpMode] = useState<'write' | 'split' | 'preview'>('write')
  const helpBody = useRef<HTMLTextAreaElement>(null)
  const noticeTitle = useRef<HTMLInputElement>(null)
  const noticeBody = useRef<HTMLTextAreaElement>(null)
  const noticeField = useRef<'title' | 'body'>('body')
  const insertNoticeVariable = (key: string) => {
    const isTitle = noticeField.current === 'title'
    const field = isTitle ? noticeTitle.current : noticeBody.current
    if (field && !replaceSelection(field, isTitle ? setTitle : setContent, '{{' + key + '}}')) {
      toast.error(isTitle ? '插入后标题不能超过 100 字' : '插入后正文不能超过 3000 字')
    }
  }
  const [saving, setSaving] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [startAt, setStartAt] = useState('')
  const [endAt, setEndAt] = useState('')
  const [docOrder, setDocOrder] = useState('0')
  const [docCategory, setDocCategory] = useState('')
  const [historyDocId, setHistoryDocId] = useState<number | null>(null)
  const [docSearch, setDocSearch] = useState('')
  const [notifyTarget, setNotifyTarget] = useState<'selected' | 'all'>('selected')
  const [selectedRecipients, setSelectedRecipients] = useState<NoticeUser[]>([])
  const [recipientSearch, setRecipientSearch] = useState('')
  const [recipientOptions, setRecipientOptions] = useState<NoticeUser[]>([])
  const [noticeVars, setNoticeVars] = useState<NoticeVar[]>([])
  const [recipientError, setRecipientError] = useState('')
  const [confirmSend, setConfirmSend] = useState(false)
  const [sendMode, setSendMode] = useState<'now' | 'scheduled'>('now')
  const [sendAt, setSendAt] = useState('')
  const [delivery, setDelivery] = useState<NoticeDelivery | null>(null)
  const [deleteAction, setDeleteAction] = useState<{ path: string; label: string; onDeleted?: () => void } | null>(null)


  const [activeTicket, setActiveTicket] = useState<TicketItem | null>(null)
  const [ticketMsgs, setTicketMsgs] = useState<TicketMsg[]>([])
  const [ticketUser, setTicketUser] = useState<any>(null)
  const [ticketReply, setTicketReply] = useState('')
  const [ticketFilter, setTicketFilter] = useState('')
  const [ticketDetailPending, setTicketDetailPending] = useState(false)
  const [ticketDetailError, setTicketDetailError] = useState('')
  const ticketRequest = useRef<AbortController | null>(null)
  const ticketWritePending = useRef(false)
  const ticketID = useRef<number | null>(null)
  useEffect(() => () => ticketRequest.current?.abort(), [])

  const closeTicket = () => {
    ticketID.current = null
    ticketRequest.current?.abort()
    setDrawerMode(null)
  }

  const load = async () => {
    setLoading(true)
    const [aRes, nRes, hRes, tRes, dRes, sRes] = await Promise.allSettled([
      apiList<AnnouncementItem>('/api/admin/announcements'),
      apiList<any>('/api/admin/manual-notifications'),
      apiList<any>('/api/admin/help'),
      apiGet<{ items?: TicketItem[]; counts?: Record<string, number> }>(
        `/api/admin/tickets${ticketFilter ? `?status=${ticketFilter}` : ''}`,
      ),
      apiGet<{ email?: EmailTpl[] }>('/api/admin/settings/default-templates'),
      apiGet<Record<string, string>>('/api/admin/settings'),
    ])
    setContentFailures([
      ...(aRes.status === 'rejected' ? ['announcements'] : []),
      ...(nRes.status === 'rejected' ? ['notify'] : []),
      ...(hRes.status === 'rejected' ? ['help'] : []),
      ...(tRes.status === 'rejected' ? ['tickets'] : []),
      ...(dRes.status === 'rejected' || sRes.status === 'rejected' ? ['email'] : []),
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
      setEmailBaseline(sRes.value)
    }
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [ticketFilter]) // eslint-disable-line react-hooks/exhaustive-deps

  const openAnn = (item?: AnnouncementItem) => {
    setEditId(item?.id ?? null)
    setTitle(item?.title || '')
    setContent(item?.content || '')
    setPublished(item ? item.enabled !== false : true)
    setPinned(Boolean(item?.pinned))
    setStartAt(announcementTimeValue(item?.start_at))
    setEndAt(announcementTimeValue(item?.end_at))
    setPreviewInDrawer(false)
    setDrawerMode('announcement')
  }

  const openNotify = () => {
    noticeField.current = 'body'
    setEditId(null)
    setTitle('')
    setContent('')
    setNotifyChannel('in_app')
    setSendMode('now')
    setSendAt('')
    setNotifyTarget('selected')
    setSelectedRecipients([])
    setRecipientSearch('')
    setRecipientOptions([])
    setRecipientError('')
    setConfirmSend(false)
    apiList<NoticeVar>('/api/admin/manual-notifications/vars').then(setNoticeVars).catch(() => setNoticeVars([]))
    setPreviewInDrawer(false)
    setDrawerMode('notify')
  }

  const openHelp = (doc?: any, category = '') => {
    setHelpMode('write')
    setEditId(doc?.id ?? null)
    setTitle(doc?.title || '')
    setContent(doc?.content || '')
    setPublished(doc ? doc.published !== false : false)
    setHistoryDocId(null)
    setDocCategory(doc?.category || category)
    setDocOrder(String(doc?.sort_order ?? 0))
    setPreviewInDrawer(false)
    setDrawerMode('help')
  }

  const openTicket = async (t: TicketItem) => {
    ticketRequest.current?.abort()
    const ctrl = new AbortController()
    ticketRequest.current = ctrl
    ticketID.current = t.id
    setActiveTicket(t)
    setTicketReply('')
    setTicketMsgs([])
    setTicketUser(null)
    setTicketDetailError('')
    setTicketDetailPending(true)
    setDrawerMode('ticket')
    try {
      const res = await apiGet<{ ticket: TicketItem; messages: TicketMsg[]; user?: any }>(
        `/api/admin/tickets/${t.id}`, { signal: ctrl.signal },
      )
      if (ctrl.signal.aborted) return
      if (res?.ticket?.id !== t.id) throw new Error('返回的工单与所选工单不一致')
      setActiveTicket(res.ticket)
      setTicketMsgs(res.messages || [])
      setTicketUser(res.user || null)
    } catch (e: any) {
      if (!ctrl.signal.aborted) setTicketDetailError(e?.message || '读取工单详情失败')
    } finally {
      if (!ctrl.signal.aborted) setTicketDetailPending(false)
    }
  }

  useEffect(() => {
    if (drawerMode !== 'notify' || notifyTarget !== 'selected') return
    let current = true
    const timer = window.setTimeout(() => {
      apiList<NoticeUser>(`/api/admin/manual-notifications/users?q=${encodeURIComponent(recipientSearch.trim())}`)
        .then((items) => { if (current) { setRecipientOptions(items); setRecipientError('') } })
        .catch(() => { if (current) { setRecipientOptions([]); setRecipientError('无法读取接收人，请重新搜索。') } })
    }, 180)
    return () => { current = false; window.clearTimeout(timer) }
  }, [drawerMode, notifyTarget, recipientSearch])

  const openDelivery = async (id: number) => {
    try {
      setDelivery(await apiGet<NoticeDelivery>(`/api/admin/manual-notifications/${id}`))
      setDrawerMode('delivery')
    } catch (e: any) {
      toast.error(e?.message || '读取发送明细失败')
    }
  }

  const confirmDelete = async () => {
    if (!deleteAction || saving) return
    setSaving(true)
    try {
      await apiDelete(deleteAction.path)
      refreshSidebarIndicators()
      deleteAction.onDeleted?.()
      toast.success('已删除' + deleteAction.label)
      setDeleteAction(null)
      load()
    } catch (e: any) {
      toast.error(e?.message || '删除失败')
    } finally { setSaving(false) }
  }

  const handleSave = async () => {
    if (!title.trim()) {
      toast.error('请填写标题')
      return
    }
    let scheduledAt = 0
    if (drawerMode === 'notify') {
      if (sendMode === 'scheduled') {
        scheduledAt = Math.floor(Date.parse(sendAt) / 1000)
        const now = Math.floor(Date.now() / 1000)
        if (!Number.isSafeInteger(scheduledAt) || scheduledAt <= now) { toast.error('请选择晚于当前时间的发送时间'); return }
        if (scheduledAt > now + 365 * 86400) { toast.error('定时发送时间最多可提前 365 天设置'); return }
      }
      if (!content.trim()) { toast.error('请填写通知正文'); return }
      if (notifyTarget === 'selected' && !selectedRecipients.length) { toast.error('请选择至少一位接收人'); return }
      if (!confirmSend) { setConfirmSend(true); return }
    }
    if (drawerMode === 'help' && (!docOrder.trim() || !Number.isSafeInteger(Number(docOrder)) || Number(docOrder) < 0)) {
      toast.error('排序必须是非负整数')
      return
    }
    setSaving(true)
    try {
      if (drawerMode === 'announcement') {
        const body = { title: title.trim(), content, enabled: published, pinned, ...serializeAnnouncementDates(startAt, endAt) }
        if (editId) await apiPut(`/api/admin/announcements/${editId}`, body)
        else await apiPost('/api/admin/announcements', body)
        toast.success(editId ? '公告已更新' : '公告已发布')
      } else if (drawerMode === 'notify') {
        await apiPost('/api/admin/manual-notifications', {
          title: title.trim(),
          content,
          target_type: notifyTarget,
          channel: notifyChannel,
          ...(scheduledAt ? { scheduled_at: scheduledAt } : {}),
          user_ids: notifyTarget === 'selected' ? selectedRecipients.map((u) => u.id) : [],
        })
        toast.success(scheduledAt ? '定时通知已排期' : '通知任务已提交')
      } else if (drawerMode === 'help') {
        const body = { title: title.trim(), content, category: docCategory.trim(), published, sort_order: Number(docOrder) }
        if (editId) await apiPut(`/api/admin/help/${editId}`, body)
        else {
          const result = await apiPost<{id: number}>('/api/admin/help', body)
          setDocSearch('')
          setSelectedDocId(result.id)
        }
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
    if (!activeTicket || ticketDetailPending || ticketDetailError || saving || ticketWritePending.current || !ticketReply.trim()) return
    const target = activeTicket
    ticketWritePending.current = true
    setSaving(true)
    try {
      await apiPost(`/api/admin/tickets/${target.id}/reply`, {
        body: ticketReply.trim(),
        status: nextStatus,
      })
      toast.success('回复已发送')
      refreshSidebarIndicators()
      if (ticketID.current === target.id) await openTicket(target)
      load()
    } catch (e: any) {
      toast.error(e?.message || '发送失败')
    } finally {
      ticketWritePending.current = false
      setSaving(false)
    }
  }

  const setTicketStatus = async (id: number, status: string) => {
    if (ticketWritePending.current || saving || ticketID.current !== id || ticketDetailPending || ticketDetailError) return
    ticketWritePending.current = true
    setSaving(true)
    try {
      await apiPut(`/api/admin/tickets/${id}/status`, { status })
      refreshSidebarIndicators()
      toast.success('工单状态已更新')
      if (ticketID.current === id) setActiveTicket((p) => (p?.id === id ? { ...p, status } : p))
      load()
    } catch (e: any) {
      toast.error(e?.message || '更新状态失败')
    } finally {
      ticketWritePending.current = false
      setSaving(false)
    }
  }

  const lockedTemplateKeys = new Set((emailBaseline._env_keys || '').split(','))
  const changedTemplates = Object.fromEntries(emailTpls.flatMap(t => [`${t.key}_subject`, `${t.key}_body`])
    .filter(key => !lockedTemplateKeys.has(key) && (emailSettings[key] ?? '') !== (emailBaseline[key] ?? ''))
    .map(key => [key, emailSettings[key] ?? '']))
  const saveEmailTemplates = async () => {
    if (saving || loading || contentFailures.includes('email') || !Object.keys(changedTemplates).length) return
    setSaving(true)
    try {
      await apiPut('/api/admin/settings', changedTemplates)
      setEmailBaseline(previous => ({ ...previous, ...changedTemplates }))
      toast.success('邮件提醒模板已保存（留空则使用内置默认模板）')
    } catch (e: any) {
      toast.error(e?.message || '保存模板失败')
    } finally {
      setSaving(false)
    }
  }

  if (loading && drawerMode !== 'help' && announcements.length === 0 && helpDocs.length === 0 && tickets.length === 0) {
    return <LoadingState text="加载内容通知…" />
  }
  const visibleDocs = helpDocs.filter((d) => `${d.title} ${d.category || ''} ${d.content}`.toLowerCase().includes(docSearch.trim().toLowerCase()))
  const currentDoc = visibleDocs.find((d) => d.id === selectedDocId) || visibleDocs[0] || null
  const docChapters = new Map<string, typeof visibleDocs>()
  for (const d of visibleDocs) {
    const chapter = d.category || '使用指南'
    docChapters.set(chapter, [...(docChapters.get(chapter) || []), d])
  }
  const editingHelp = drawerMode === 'help'


  return (
    <div className="stack min-w-0 max-w-full max-sm:px-0.5">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">内容通知</h1>
          <p className="text-xs text-muted-foreground">公告、站内通知、工单处理、帮助文档与邮件提醒模板</p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button>
      </div>

      {contentFailures.includes(tab) && <p role="alert">无法读取当前分类的数据。请重新刷新；失败不代表没有数据。</p>}
      <Tabs className="min-w-0 max-w-full" value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
        <TabsList>
          <TabsTrigger value="announcements">公告 ({announcements.length})</TabsTrigger>
          <TabsTrigger value="notify">站内通知 ({notifications.length})</TabsTrigger>
          <TabsTrigger value="tickets">工单处理 ({ticketCounts.open ?? tickets.length})</TabsTrigger>
          <TabsTrigger value="help">帮助文档 ({helpDocs.length})</TabsTrigger>
          <TabsTrigger value="email">邮件提醒</TabsTrigger>
        </TabsList>

        <TabsContent value="announcements" className="stack min-w-0 max-w-full">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">公告列表</h2>
            <Button size="sm" onClick={() => openAnn()}>
              <Plus className="h-3.5 w-3.5" /> 新建公告
            </Button>
          </div>
          {contentFailures.includes('announcements') ? null : announcements.length === 0 ? (
            <EmptyState title="暂无公告" />
          ) : (
            <div className="grid min-w-0 max-w-full grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-3">
              {announcements.map((a) => (
                <article key={a.id} aria-labelledby={`admin-announcement-title-${a.id}`} className="relative flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-3 shadow-xs transition-colors hover:border-primary/40 sm:p-4">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    {a.pinned && <Badge variant="info">已置顶</Badge>}
                    {a.enabled === false && <Badge variant="default">已停用</Badge>}
                    {!!a.created_at && <time dateTime={new Date(a.created_at * 1000).toISOString()} className="text-xs text-muted-foreground">{fmtDateTime(a.created_at)}</time>}
                  </div>
                  <h3 id={`admin-announcement-title-${a.id}`} className="line-clamp-2 min-w-0 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{a.title}</h3>
                  <p className="line-clamp-3 min-w-0 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{announcementSummary(a.content)}</p>
                  {((a.start_at || 0) > 0 || (a.end_at || 0) > 0) && <p className="text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">展示时间：{a.start_at ? fmtDateTime(a.start_at) : '不限开始'} 至 {a.end_at ? fmtDateTime(a.end_at) : '不限结束'}</p>}
                  <footer className="mt-auto flex min-w-0 flex-wrap items-center justify-between gap-1 border-t border-border pt-2">
                    <Button size="sm" variant="ghost" className="after:absolute after:inset-0 after:rounded-lg after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-ring" aria-label={`查看详情：${a.title}`} onClick={(e) => {
                      detailOpener.current = e.currentTarget
                      setDetailAnnouncement(a)
                      setDrawerMode('announcement-detail')
                    }}>查看详情 <ArrowRight className="size-3.5" /></Button>
                    <div className="relative z-10 ml-auto flex flex-wrap items-center justify-end gap-0.5">
                      <Button
                        variant={a.pinned ? 'secondary' : 'ghost'}
                        size="icon"
                        aria-pressed={Boolean(a.pinned)}
                        aria-label={(a.pinned ? '取消置顶 ' : '置顶公告 ') + a.title}
                        title={a.pinned ? '取消置顶' : '置顶公告'}
                        onClick={async () => {
                          try {
                            await apiPut(`/api/admin/announcements/${a.id}`, { ...a, pinned: !a.pinned })
                            load()
                          } catch (e: any) { toast.error(e?.message || '更新置顶状态失败') }
                        }}
                      >
                        <Pin className={cn('h-3.5 w-3.5', a.pinned && 'fill-current')} />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={'编辑公告 ' + a.title} title="编辑公告" onClick={() => openAnn(a)}>
                        <Edit3 className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`删除公告 ${a.title}`}
                        title="删除公告"
                        onClick={() => setDeleteAction({ path: `/api/admin/announcements/${a.id}`, label: '公告「' + a.title + '」' })}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                      </Button>
                    </div>
                  </footer>
                </article>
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
          {contentFailures.includes('notify') ? null : notifications.length === 0 ? (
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
                      共 {n.total ?? 0} · 待处理 {n.pending ?? 0} · 成功 {n.sent ?? 0} · 失败 {n.failed ?? 0} · 跳过 {n.skipped ?? 0} · 创建于 {fmtDateTime(n.created_at)}
                    </p>
                    <p className="text-muted-foreground">
                      {n.scheduled_at > 0 ? `定时发送 · ${fmtDateTime(n.scheduled_at)}` : '立即发送'}
                      {n.scheduled_at * 1000 > Date.now() && n.pending > 0 && ' · 等待执行'}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => openDelivery(n.id)}>发送明细</Button>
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
          {contentFailures.includes('tickets') ? null : tickets.length === 0 ? (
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
                        onClick={() => setDeleteAction({ path: `/api/admin/tickets/${t.id}`, label: '工单 #' + t.id })}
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Input className="max-w-xs" aria-label="搜索帮助文档" placeholder="搜索帮助文档" value={docSearch} disabled={editingHelp} onChange={(e) => { setDocSearch(e.target.value); setSelectedDocId(null); setHistoryDocId(null) }} />
            <Button size="sm" disabled={editingHelp} onClick={() => openHelp()}>
              <Plus className="h-3.5 w-3.5" /> 新建文档
            </Button>
          </div>
          {contentFailures.includes('help') ? null : helpDocs.length === 0 && !editingHelp ? (
            <EmptyState title="暂无帮助文档" />
          ) : (
            <div className="wiki">
              <aside className="panel qz881-doc-menu bg-card">
                <h3>目录</h3>
                {!visibleDocs.length && <p className="text-xs text-muted-foreground">没有匹配的文档。</p>}
                {Array.from(docChapters, ([chapter, docs]) => (
                  <section key={chapter} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3>{chapter}</h3>
                      <Button variant="ghost" size="sm" aria-label={`在${chapter}新建文档`} disabled={editingHelp} onClick={() => openHelp(undefined, chapter)}><Plus className="size-3.5" /></Button>
                    </div>
                    {docs.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    disabled={editingHelp} onClick={() => { setSelectedDocId(d.id); setHistoryDocId(null) }}
                    className={cn(
                      'flex items-center gap-2 rounded-md px-2 py-1.5 text-xs',
                      currentDoc?.id === d.id ? 'bg-accent font-semibold text-foreground' : 'text-muted-foreground hover:bg-muted',
                    )}
                  >
                    <span className="truncate">{d.title}</span>
                    {d.published === false && <Badge variant="warn">草稿</Badge>}
                  </button>
                    ))}
                  </section>
                ))}
              </aside>
              <article className="panel reading-doc bg-card">
                {editingHelp ? (
                  <form className="space-y-3" onSubmit={e => { e.preventDefault(); void handleSave() }}>
                    <h2 className="text-lg font-semibold">{editId ? '编辑帮助文档' : '新建帮助文档'}</h2>
                    <div className="grid gap-1.5"><Label htmlFor="doc-title">标题</Label><Input id="doc-title" value={title} onChange={e => setTitle(e.target.value)} /></div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="grid gap-1.5"><Label htmlFor="doc-chapter">章节</Label><Input id="doc-chapter" list="help-chapter-names" placeholder="使用指南" maxLength={80} value={docCategory} onChange={e => setDocCategory(e.target.value)} /><datalist id="help-chapter-names">{[...new Set(helpDocs.map(d => d.category || '使用指南'))].map(c => <option key={c} value={c} />)}</datalist></div>
                      <div className="grid gap-1.5"><Label htmlFor="doc-order">排序</Label><Input id="doc-order" type="number" min="0" step="1" value={docOrder} onChange={e => setDocOrder(e.target.value)} /></div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {helpMode === 'preview' ? <span className="font-medium">正文（支持 Markdown）</span> : <Label htmlFor="doc-body">正文（支持 Markdown）</Label>}
                      <span className="text-xs text-muted-foreground" aria-label="正文字数">{content.trim().length} 字</span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div role="group" aria-label="Markdown 格式工具" className="flex flex-wrap gap-1">
                        {markdownActions.map(({ label, Icon, before, after }) => <Button key={label} type="button" variant="outline" size="icon" aria-label={label} title={label} disabled={helpMode === 'preview'} onClick={() => helpBody.current && replaceSelection(helpBody.current, setContent, before, after, true)}><Icon className="size-4" /></Button>)}
                      </div>
                      <div role="group" aria-label="编辑器视图" className="flex flex-wrap gap-1">
                        {([['write', '编辑'], ['split', '分栏'], ['preview', '预览']] as const).map(([mode, label]) => <Button key={mode} type="button" variant={helpMode === mode ? 'default' : 'outline'} size="sm" aria-pressed={helpMode === mode} onClick={() => setHelpMode(mode)}>{label}</Button>)}
                      </div>
                    </div>
                    <div className={cn('grid min-w-0 gap-3', helpMode === 'split' && 'lg:grid-cols-2')}>
                      {helpMode !== 'preview' && <Textarea ref={helpBody} id="doc-body" rows={10} value={content} onChange={e => setContent(e.target.value)} />}
                      {helpMode !== 'write' && <div role="region" aria-label="Markdown 预览" className="md-body min-w-0 rounded-md border p-3 [overflow-wrap:anywhere] [&_img]:h-auto [&_img]:max-w-full" dangerouslySetInnerHTML={{ __html: mdToHtml(content) }} />}
                    </div>
                    <div className="flex items-center gap-2"><Switch id="doc-published" checked={published} onCheckedChange={setPublished} /><Label htmlFor="doc-published">发布给用户</Label></div>
                    <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={saving} onClick={() => setDrawerMode(null)}>取消</Button><Button type="submit" disabled={saving}>{saving ? '保存中…' : published ? '保存并发布' : '保存草稿'}</Button></div>
                  </form>
                ) : currentDoc && (
                  <>
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                      <h2 className="text-lg font-semibold">{currentDoc.title}</h2>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button variant="outline" size="sm" onClick={() => setHistoryDocId(id => id === currentDoc.id ? null : currentDoc.id)}>{historyDocId === currentDoc.id ? '返回正文' : '版本历史'}</Button>
                        <Button variant="outline" size="sm" onClick={() => openHelp(currentDoc)}>
                          <Edit3 className="h-3.5 w-3.5" /> 编辑
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="删除文档"
                          onClick={() => setDeleteAction({ path: `/api/admin/help/${currentDoc.id}`, label: '文档「' + currentDoc.title + '」', onDeleted: () => setSelectedDocId(null) })}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                        </Button>
                      </div>
                    </div>
                    {historyDocId === currentDoc.id ? <HelpHistory key={currentDoc.id} docId={currentDoc.id} /> : <div
                      className="md-body text-sm leading-relaxed"
                      dangerouslySetInnerHTML={{ __html: mdToHtml(currentDoc.content || '') }}
                    />}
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
              <Button size="sm" disabled={saving || loading || contentFailures.includes('email') || !Object.keys(changedTemplates).length} onClick={saveEmailTemplates}>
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
                      disabled={contentFailures.includes('email') || lockedTemplateKeys.has(`${t.key}_subject`)}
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
                      disabled={contentFailures.includes('email') || lockedTemplateKeys.has(`${t.key}_body`)}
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

      {/* 公告 / 通知右侧抽屉 */}
      <Sheet open={drawerMode === 'announcement' || drawerMode === 'announcement-detail' || drawerMode === 'notify'} onOpenChange={(o) => !o && setDrawerMode(null)}>
        <SheetContent size={drawerMode === 'announcement-detail' ? 'lg' : 'md'} onCloseAutoFocus={(event) => {
          const opener = detailOpener.current
          detailOpener.current = null
          if (opener?.isConnected) {
            event.preventDefault()
            opener.focus({ preventScroll: true })
          }
        }}>
          {drawerMode === 'announcement-detail' && detailAnnouncement ? <>
            <SheetHeader>
              <SheetTitle className="overflow-visible whitespace-normal [overflow-wrap:anywhere]">{detailAnnouncement.title}</SheetTitle>
              <SheetDescription>公告详情{detailAnnouncement.created_at ? ` · ${fmtDateTime(detailAnnouncement.created_at)}` : ''}</SheetDescription>
            </SheetHeader>
            <SheetBody className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {detailAnnouncement.pinned && <Badge variant="info">已置顶</Badge>}
                {detailAnnouncement.enabled === false && <Badge variant="default">已停用</Badge>}
                {((detailAnnouncement.start_at || 0) > 0 || (detailAnnouncement.end_at || 0) > 0) && <span>展示时间：{detailAnnouncement.start_at ? fmtDateTime(detailAnnouncement.start_at) : '不限开始'} 至 {detailAnnouncement.end_at ? fmtDateTime(detailAnnouncement.end_at) : '不限结束'}</span>}
              </div>
              <div className="md-body min-w-0 max-w-full text-sm leading-relaxed [overflow-wrap:anywhere] [&_img]:h-auto [&_img]:max-w-full [&_pre]:max-w-full"
                dangerouslySetInnerHTML={{ __html: mdToHtml(detailAnnouncement.content || '暂无正文') }} />
            </SheetBody>
            <SheetFooter>
              <Button variant="outline" onClick={() => setDrawerMode(null)}>返回列表</Button>
              <Button onClick={() => openAnn(detailAnnouncement)}><Edit3 className="size-3.5" /> 编辑公告</Button>
            </SheetFooter>
          </> : <>
          <SheetHeader>
            <SheetTitle>
              {drawerMode === 'announcement'
                ? editId ? '编辑公告' : '新建公告'
                : '发送通知'}
            </SheetTitle>
            <SheetDescription>关闭保留列表筛选，取消不保存</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-3 text-xs">
            {drawerMode === 'notify' && confirmSend ? <section className="space-y-2" aria-label="核对通知发送设置">
              <h3 className="text-sm font-semibold">{title}</h3>
              <p>接收范围：{notifyTarget === 'all' ? '全部正常用户' : selectedRecipients.map((u) => u.username).join('、')}</p>
              <p>渠道：{({ in_app: '站内通知', telegram: 'Telegram', email: '邮件', both: 'Telegram + 邮件' })[notifyChannel]}</p>
              <p>发送时间：{sendMode === 'scheduled' ? fmtDateTime(Math.floor(Date.parse(sendAt) / 1000)) : '立即发送'}</p>
              {sendMode === 'scheduled' && <p>现在确定接收名单，到点投递；已停用或更换联系方式的接收人会被跳过。</p>}
              <div className="md-body rounded-md border border-border p-3" dangerouslySetInnerHTML={{ __html: mdToHtml(content) }} />
            </section> : <>
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2"><Label htmlFor="cnt-title">标题</Label>{drawerMode === 'notify' && <span id="cnt-title-count" className="text-muted-foreground">{title.length}/100</span>}</div>
              <Input id="cnt-title" ref={noticeTitle} onFocus={() => { noticeField.current = 'title' }} aria-describedby={drawerMode === 'notify' ? 'cnt-title-count' : undefined} maxLength={drawerMode === 'notify' ? 100 : undefined} value={title} onChange={(e) => setTitle(e.target.value)} />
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
            {drawerMode === 'announcement' && <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-1.5"><Label htmlFor="cnt-start">开始时间（可选）</Label><Input id="cnt-start" type="datetime-local" step="1" value={startAt} onChange={(e) => setStartAt(e.target.value)} /></div>
              <div className="grid gap-1.5"><Label htmlFor="cnt-end">结束时间（可选）</Label><Input id="cnt-end" type="datetime-local" step="1" value={endAt} onChange={(e) => setEndAt(e.target.value)} /></div>
              <div className="flex items-center gap-2"><Switch id="cnt-pin" checked={pinned} onCheckedChange={setPinned} /><Label htmlFor="cnt-pin">置顶公告</Label></div>
            </div>}
            {drawerMode === 'notify' && !confirmSend && <div className="grid gap-2">
              <Label htmlFor="cnt-send-mode">发送时间</Label>
              <select id="cnt-send-mode" className="h-9 rounded-md border border-input bg-background px-2" value={sendMode} onChange={e => setSendMode(e.target.value as 'now' | 'scheduled')}><option value="now">立即发送</option><option value="scheduled">定时发送</option></select>
              {sendMode === 'scheduled' && <div className="grid gap-1.5"><Label htmlFor="cnt-send-at">计划发送时间（本地时间）</Label><Input id="cnt-send-at" type="datetime-local" max={announcementTimeValue(Math.floor(Date.now() / 1000) + 365 * 86400).slice(0, 16)} value={sendAt} onChange={e => setSendAt(e.target.value)} /></div>}
              <Label htmlFor="cnt-target">接收范围</Label><select id="cnt-target" className="h-9 rounded-md border border-input bg-background px-2" value={notifyTarget} onChange={(e) => setNotifyTarget(e.target.value as 'selected' | 'all')}><option value="selected">指定用户</option><option value="all">全部正常用户</option></select>
              {notifyTarget === 'selected' && <><Input aria-label="搜索通知接收人" placeholder="按用户名搜索" value={recipientSearch} onChange={(e) => setRecipientSearch(e.target.value)} /><p>已选 {selectedRecipients.length} 人{selectedRecipients.length > 0 && '：' + selectedRecipients.map((u) => u.username).join('、')}</p><div aria-label="通知接收人" className="grid max-h-40 gap-1 overflow-y-auto">
                {recipientOptions.map((u) => <label key={u.id} className="flex items-center gap-2"><input type="checkbox" checked={selectedRecipients.some((x) => x.id === u.id)} onChange={(e) => setSelectedRecipients((old) => e.target.checked ? [...old, u] : old.filter((x) => x.id !== u.id))} />{u.username}</label>)}
                {recipientError && <p role="alert">{recipientError}</p>}
              </div></>}
              {noticeVars.length > 0 && <div className="flex flex-wrap items-center gap-1"><span>插入变量（先在标题或正文定位）</span>{noticeVars.map(({ key, desc }) => <Button key={key} type="button" variant="outline" size="sm" title={desc} disabled={previewInDrawer} onClick={() => insertNoticeVariable(key)}>{key}</Button>)}</div>}
            </div>}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                {previewInDrawer ? <span className="font-medium">正文（支持 Markdown）</span> : <Label htmlFor="cnt-body">正文（支持 Markdown）</Label>}
                {drawerMode === 'notify' && <span id="cnt-body-count" className="ml-auto text-muted-foreground">{content.length}/3000</span>}
                <Button variant="ghost" size="sm" onClick={() => setPreviewInDrawer((v) => !v)}>
                  {previewInDrawer ? '返回编辑' : '预览'}
                </Button>
              </div>
              {previewInDrawer ? (
                <div
                  className="md-body min-h-[200px] min-w-0 max-w-full rounded-md border border-border p-3 text-sm [overflow-wrap:anywhere] [&_img]:h-auto [&_img]:max-w-full"
                  dangerouslySetInnerHTML={{ __html: mdToHtml(content) }}
                />
              ) : (
                <Textarea
                  id="cnt-body"
                  ref={noticeBody}
                  onFocus={() => { noticeField.current = 'body' }}
                  aria-describedby={drawerMode === 'notify' ? 'cnt-body-count' : undefined}
                  rows={10}
                  maxLength={drawerMode === 'notify' ? 3000 : undefined}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                />
              )}
            </div>
            {drawerMode !== 'notify' && (
              <div className="flex items-center justify-between rounded-md border border-border p-2.5">
                <span>{drawerMode === 'announcement' ? '立即启用' : '立即发布'}</span>
                <Switch aria-label={drawerMode === 'announcement' ? '立即启用' : '立即发布'} checked={published} onCheckedChange={setPublished} />
              </div>
            )}
            </>}
          </SheetBody>
          <SheetFooter>
            {drawerMode === 'notify' && confirmSend && <p role="status">{sendMode === 'scheduled' ? '定时向' : '确认向'}{notifyTarget === 'all' ? '全部正常用户' : '所选 ' + selectedRecipients.length + ' 位用户'}发送此通知。</p>}
            <Button variant="outline" disabled={saving} onClick={() => confirmSend && drawerMode === 'notify' ? setConfirmSend(false) : setDrawerMode(null)}>{confirmSend && drawerMode === 'notify' ? '返回编辑' : '返回列表'}</Button>
            <Button disabled={saving} onClick={handleSave}>
              {saving ? '提交中…' : drawerMode === 'notify' ? (confirmSend ? (sendMode === 'scheduled' ? '确认排期' : '确认发送') : '核对接收范围') : '保存'}
            </Button>
          </SheetFooter>
          </>}
        </SheetContent>
      </Sheet>

      <Sheet open={drawerMode === 'delivery'} onOpenChange={(o) => !o && setDrawerMode(null)}>
        <SheetContent size="md"><SheetHeader><SheetTitle>{delivery?.notification?.title || '通知发送明细'}</SheetTitle><SheetDescription>{delivery?.notification.scheduled_at ? `计划发送：${fmtDateTime(delivery.notification.scheduled_at)}` : '逐个接收人查看任务结果'}</SheetDescription></SheetHeader>
          <SheetBody className="text-sm">
            {delivery?.recipients?.length ? delivery.recipients.map((r, i) => <div className="flex flex-wrap items-center gap-2 border-b border-border py-2" key={r.id ?? i}><strong>{r.username || '用户 #' + r.user_id}</strong><span>{({ sent: '成功', failed: '失败', skipped: '跳过', pending: '待发送' } as Record<string, string>)[r.status || ''] || r.status || '未知'}</span>{(r.error || r.error_message) && <span className="text-muted-foreground">{r.error || r.error_message}</span>}</div>) : <p>暂无发送明细。</p>}
          </SheetBody><SheetFooter><Button variant="outline" onClick={() => setDrawerMode(null)}>返回发送记录</Button></SheetFooter>
        </SheetContent>
      </Sheet>
      <ConfirmDialog open={!!deleteAction} title={'删除' + (deleteAction?.label || '记录')} description="此操作不可恢复。" destructive loading={saving} onOpenChange={(open) => { if (!open && !saving) setDeleteAction(null) }} onConfirm={confirmDelete} />

      {/* 工单处理抽屉 */}
      <Sheet open={drawerMode === 'ticket'} onOpenChange={(o) => { if (!o) closeTicket() }}>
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
              {ticketDetailPending && <LoadingState text="读取工单详情…" />}
              {ticketDetailError && <p role="alert">{ticketDetailError} {activeTicket && <Button variant="outline" size="sm" onClick={() => openTicket(activeTicket)}>重试</Button>}</p>}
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
                disabled={ticketDetailPending || Boolean(ticketDetailError) || saving}
                value={ticketReply}
                onChange={(e) => setTicketReply(e.target.value)}
                placeholder="输入管理员回复（将自动推送站内通知给用户）"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-1.5">
                  {activeTicket && activeTicket.status !== 'closed' && (
                    <Button variant="outline" size="sm" disabled={saving || ticketDetailPending || Boolean(ticketDetailError)} onClick={() => setTicketStatus(activeTicket.id, 'closed')}>
                      关闭工单
                    </Button>
                  )}
                  {activeTicket && activeTicket.status === 'closed' && (
                    <Button variant="outline" size="sm" disabled={saving || ticketDetailPending || Boolean(ticketDetailError)} onClick={() => setTicketStatus(activeTicket.id, 'open')}>
                      重新打开
                    </Button>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" disabled={saving || ticketDetailPending || Boolean(ticketDetailError) || !ticketReply.trim()} onClick={() => sendAdminTicketReply('replied')}>
                    <Send className="h-3.5 w-3.5" /> 回复
                  </Button>
                  <Button variant="secondary" size="sm" disabled={saving || ticketDetailPending || Boolean(ticketDetailError) || !ticketReply.trim()} onClick={() => sendAdminTicketReply('closed')}>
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
