import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { BookOpen, Edit3, Pin, Plus, RefreshCw, Send, Trash2 } from 'lucide-react'
import { apiDelete, apiList, apiPost, apiPut } from '@/api'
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

export function AdminContent() {
  const location = useLocation()
  const toast = useToast()

  const [tab, setTab] = useState<'announcements' | 'notify' | 'help'>(
    location.pathname.includes('help')
      ? 'help'
      : location.pathname.includes('manual-notifications')
        ? 'notify'
        : 'announcements',
  )
  const [announcements, setAnnouncements] = useState<any[]>([])
  const [notifications, setNotifications] = useState<any[]>([])
  const [helpDocs, setHelpDocs] = useState<any[]>([])
  const [selectedDocId, setSelectedDocId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)

  const [drawerMode, setDrawerMode] = useState<null | 'announcement' | 'notify' | 'help'>(null)
  const [editId, setEditId] = useState<number | null>(null)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [published, setPublished] = useState(true)
  const [previewInDrawer, setPreviewInDrawer] = useState(false)
  const [saving, setSaving] = useState(false)

  const load = async () => {
    setLoading(true)
    const [aRes, nRes, hRes] = await Promise.allSettled([
      apiList<any>('/api/admin/announcements'),
      apiList<any>('/api/admin/manual-notifications'),
      apiList<any>('/api/admin/help'),
    ])
    if (aRes.status === 'fulfilled') setAnnouncements(aRes.value)
    if (nRes.status === 'fulfilled') setNotifications(nRes.value)
    if (hRes.status === 'fulfilled') {
      setHelpDocs(hRes.value)
      if (hRes.value.length > 0 && selectedDocId === null) setSelectedDocId(hRes.value[0].id)
    }
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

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
          channel: 'telegram',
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

  if (loading && announcements.length === 0 && helpDocs.length === 0) {
    return <LoadingState text="加载内容通知…" />
  }
  const currentDoc = helpDocs.find((d) => d.id === selectedDocId) || helpDocs[0] || null

  return (
    <div className="stack">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">内容通知</h1>
          <p className="text-xs text-muted-foreground">公告、通知与帮助文档；编辑与预览在右侧抽屉切换</p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
        <TabsList>
          <TabsTrigger value="announcements">公告 ({announcements.length})</TabsTrigger>
          <TabsTrigger value="notify">站内通知 ({notifications.length})</TabsTrigger>
          <TabsTrigger value="help">帮助文档 ({helpDocs.length})</TabsTrigger>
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
                      <Badge variant="outline">{n.channel || 'all'}</Badge>
                    </div>
                    <p className="text-muted-foreground tabular-nums">
                      共 {n.total ?? 0} · 成功 {n.sent ?? 0} · 失败 {n.failed ?? 0} · {fmtDateTime(n.created_at)}
                    </p>
                  </div>
                </div>
              ))}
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
                    <BookOpen size={13} className="shrink-0" />
                    <span className="truncate">{d.title}</span>
                  </button>
                ))}
              </aside>
              <article className="panel reading-doc bg-card">
                {currentDoc && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                      <div className="flex items-center gap-2">
                        <h2 className="text-base font-semibold">{currentDoc.title}</h2>
                        <Badge variant={currentDoc.published !== false ? 'ok' : 'default'}>
                          {currentDoc.published !== false ? '已发布' : '草稿'}
                        </Badge>
                      </div>
                      <div className="flex gap-2">
                        <Button variant="outline" size="sm" onClick={() => openHelp(currentDoc)}>
                          <Edit3 className="h-3.5 w-3.5" /> 编辑
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={async () => {
                            await apiDelete(`/api/admin/help/${currentDoc.id}`)
                            setSelectedDocId(null)
                            toast.success('已删除文档')
                            load()
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                        </Button>
                      </div>
                    </div>
                    <div className="md-body text-sm" dangerouslySetInnerHTML={{ __html: mdToHtml(currentDoc.content || '') }} />
                  </div>
                )}
              </article>
            </div>
          )}
        </TabsContent>
      </Tabs>

      <Sheet open={drawerMode !== null} onOpenChange={(o) => !o && setDrawerMode(null)}>
        <SheetContent size="lg">
          <SheetHeader>
            <SheetTitle>
              {drawerMode === 'announcement'
                ? editId ? '编辑公告' : '新建公告'
                : drawerMode === 'notify'
                  ? '新建群发通知'
                  : editId ? '编辑帮助文档' : '新建帮助文档'}
            </SheetTitle>
            <SheetDescription>关闭不保存草稿；可在编辑与预览间切换</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-4">
            <div className="flex justify-end">
              <div className="inline-flex rounded bg-muted p-0.5 text-xs">
                <button type="button" onClick={() => setPreviewInDrawer(false)} className={`rounded px-2.5 py-1 ${!previewInDrawer ? 'bg-card font-medium' : ''}`}>编辑</button>
                <button type="button" onClick={() => setPreviewInDrawer(true)} className={`rounded px-2.5 py-1 ${previewInDrawer ? 'bg-card font-medium' : ''}`}>预览</button>
              </div>
            </div>
            {previewInDrawer ? (
              <div className="rounded-md border border-border bg-muted/20 p-4">
                <h3 className="mb-2 text-base font-semibold">{title || '（无标题）'}</h3>
                <div className="md-body text-sm" dangerouslySetInnerHTML={{ __html: mdToHtml(content || '') }} />
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>标题</Label>
                  <Input value={title} onChange={(e) => setTitle(e.target.value)} />
                </div>
                {drawerMode !== 'notify' && (
                  <div className="flex items-center justify-between text-xs">
                    <span>{drawerMode === 'help' ? '立即发布到用户帮助中心' : '启用显示'}</span>
                    <Switch checked={published} onCheckedChange={setPublished} />
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label>正文内容（支持 Markdown）</Label>
                  <Textarea rows={12} value={content} onChange={(e) => setContent(e.target.value)} />
                </div>
              </div>
            )}
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={() => setDrawerMode(null)}>取消</Button>
            <Button onClick={handleSave} disabled={saving}>{saving ? '提交中…' : drawerMode === 'notify' ? '确认发送' : '保存'}</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  )
}
