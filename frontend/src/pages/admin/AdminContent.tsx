import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { BookOpen, Edit3, Pin, Plus, RefreshCw, Send, Trash2 } from 'lucide-react'
import { apiDelete, apiList, apiPost, apiPut } from '@/api'
import { formatDateTime } from '@/utils/format'
import { renderMarkdown } from '@/utils/markdown'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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

  const initialTab = location.pathname.includes('help')
    ? 'help'
    : location.pathname.includes('manual-notifications')
      ? 'notify'
      : 'announcements'
  const [tab, setTab] = useState<'announcements' | 'notify' | 'help'>(initialTab)

  const [announcements, setAnnouncements] = useState<any[]>([])
  const [notifications, setNotifications] = useState<any[]>([])
  const [helpDocs, setHelpDocs] = useState<any[]>([])
  const [selectedDocId, setSelectedDocId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)

  // 单一右侧抽屉：公告 / 通知 / 帮助文档（列表不插入操作卡）
  const [drawerMode, setDrawerMode] = useState<null | 'announcement' | 'notify' | 'help'>(null)
  const [editId, setEditId] = useState<number | null>(null)
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('使用指南')
  const [content, setContent] = useState('')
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

  const openAnnouncementDrawer = (item?: any) => {
    setEditId(item?.id ?? null)
    setTitle(item?.title || '')
    setContent(item?.content || '')
    setPreviewInDrawer(false)
    setDrawerMode('announcement')
  }

  const openNotifyDrawer = () => {
    setEditId(null)
    setTitle('')
    setContent('')
    setPreviewInDrawer(false)
    setDrawerMode('notify')
  }

  const openHelpDrawer = (doc?: any) => {
    setEditId(doc?.id ?? null)
    setTitle(doc?.title || '')
    setCategory(doc?.category || '使用指南')
    setContent(doc?.content || '')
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
        if (editId) {
          await apiPut(`/api/admin/announcements/${editId}`, { title: title.trim(), content })
          toast.success('公告已更新')
        } else {
          await apiPost('/api/admin/announcements', { title: title.trim(), content })
          toast.success('公告已发布')
        }
      } else if (drawerMode === 'notify') {
        await apiPost('/api/admin/manual-notifications', {
          subject: title.trim(),
          body: content,
          audience: 'all',
        })
        toast.success('通知任务已提交')
      } else if (drawerMode === 'help') {
        if (editId) {
          await apiPut(`/api/admin/help/${editId}`, {
            title: title.trim(),
            category: category.trim() || '使用指南',
            content,
          })
          toast.success('帮助文档已保存')
        } else {
          await apiPost('/api/admin/help', {
            title: title.trim(),
            category: category.trim() || '使用指南',
            content,
          })
          toast.success('帮助文档已创建')
        }
      }
      setDrawerMode(null)
      load()
    } catch (e: any) {
      toast.error(e?.message || '操作失败')
    } finally {
      setSaving(false)
    }
  }

  const togglePin = async (item: any) => {
    try {
      await apiPut(`/api/admin/announcements/${item.id}`, { ...item, pinned: !item.pinned })
      toast.success(item.pinned ? '已取消置顶' : '已置顶公告')
      load()
    } catch (e: any) {
      toast.error(e?.message || '操作失败')
    }
  }

  if (loading && announcements.length === 0 && helpDocs.length === 0) {
    return <LoadingState text="加载内容与通知…" />
  }

  const currentDoc = helpDocs.find((d) => d.id === selectedDocId) || helpDocs[0] || null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">内容通知</h1>
          <p className="text-xs text-muted-foreground">
            统一管理站点公告、站内/邮件通知与帮助文档；编辑与预览在同一抽屉切换
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button>
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as any)}>
        <TabsList>
          <TabsTrigger value="announcements">公告 ({announcements.length})</TabsTrigger>
          <TabsTrigger value="notify">站内与邮件通知 ({notifications.length})</TabsTrigger>
          <TabsTrigger value="help">帮助文档 ({helpDocs.length})</TabsTrigger>
        </TabsList>

        {/* 1. 公告：固定位置图钉按钮，编辑/删除占固定位置，状态跟标题不推挤（设计规范 §4） */}
        <TabsContent value="announcements" className="space-y-3">
          <div className="flex justify-end">
            <Button size="sm" onClick={() => openAnnouncementDrawer()}>
              <Plus className="h-3.5 w-3.5" /> 新建公告
            </Button>
          </div>
          {announcements.length === 0 ? (
            <EmptyState title="暂无公告" />
          ) : (
            <Card className="divide-y divide-border">
              {announcements.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{a.title}</span>
                      {a.pinned && <Badge variant="info">已置顶</Badge>}
                    </div>
                    <div className="mt-0.5 truncate text-muted-foreground">
                      {a.content} · {formatDateTime(a.created_at)}
                    </div>
                  </div>
                  {/* 固定位置的图钉、编辑、删除按钮 */}
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      variant={a.pinned ? 'secondary' : 'ghost'}
                      size="icon"
                      aria-label={a.pinned ? '取消置顶' : '置顶公告'}
                      title={a.pinned ? '取消置顶' : '置顶'}
                      onClick={() => togglePin(a)}
                    >
                      <Pin className={cn('h-3.5 w-3.5', a.pinned && 'fill-current')} />
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openAnnouncementDrawer(a)}
                    >
                      <Edit3 className="h-3.5 w-3.5" /> 编辑
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`删除公告 ${a.title}`}
                      onClick={async () => {
                        try {
                          await apiDelete(`/api/admin/announcements/${a.id}`)
                          toast.success('已删除公告')
                          load()
                        } catch (e: any) {
                          toast.error(e?.message || '删除失败')
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                    </Button>
                  </div>
                </div>
              ))}
            </Card>
          )}
        </TabsContent>

        {/* 2. 站内与邮件通知 */}
        <TabsContent value="notify" className="space-y-3">
          <div className="flex justify-end">
            <Button size="sm" onClick={openNotifyDrawer}>
              <Send className="h-3.5 w-3.5" /> 新建群发通知
            </Button>
          </div>
          {notifications.length === 0 ? (
            <EmptyState title="暂无发送记录" description="SMTP 配置在「系统管理」中维护。" />
          ) : (
            <Card className="divide-y divide-border">
              {notifications.map((n) => (
                <div key={n.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{n.subject || n.title}</div>
                    <div className="text-muted-foreground tabular-nums">
                      {formatDateTime(n.created_at)}
                    </div>
                  </div>
                  <Badge variant="outline">{n.status || '已提交'}</Badge>
                </div>
              ))}
            </Card>
          )}
        </TabsContent>

        {/* 3. 帮助文档：只读阅读区 + 点击编辑打开右侧抽屉 */}
        <TabsContent value="help" className="space-y-3">
          <div className="flex justify-end">
            <Button size="sm" onClick={() => openHelpDrawer()}>
              <Plus className="h-3.5 w-3.5" /> 新建文档
            </Button>
          </div>
          {helpDocs.length === 0 ? (
            <EmptyState title="暂无帮助文档" />
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <Card className="space-y-1 p-3 lg:col-span-4">
                {helpDocs.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setSelectedDocId(d.id)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs',
                      currentDoc?.id === d.id
                        ? 'bg-accent font-semibold text-foreground'
                        : 'text-muted-foreground hover:bg-muted',
                    )}
                  >
                    <BookOpen className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{d.title}</span>
                  </button>
                ))}
              </Card>
              <Card className="p-5 lg:col-span-8">
                {currentDoc && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                      <div>
                        <div className="text-xs text-muted-foreground">
                          {currentDoc.category || '使用指南'}
                        </div>
                        <h2 className="text-base font-semibold">{currentDoc.title}</h2>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openHelpDrawer(currentDoc)}
                        >
                          <Edit3 className="h-3.5 w-3.5" /> 编辑
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`删除文档 ${currentDoc.title}`}
                          onClick={async () => {
                            try {
                              await apiDelete(`/api/admin/help/${currentDoc.id}`)
                              toast.success('已删除文档')
                              setSelectedDocId(null)
                              load()
                            } catch (e: any) {
                              toast.error(e?.message || '删除失败')
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                        </Button>
                      </div>
                    </div>
                    <div
                      className="space-y-3 text-sm leading-relaxed"
                      dangerouslySetInnerHTML={{ __html: renderMarkdown(currentDoc.content || '') }}
                    />
                  </div>
                )}
              </Card>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* 单一右侧抽屉：编辑与预览同表面切换 */}
      <Sheet open={drawerMode !== null} onOpenChange={(o) => !o && setDrawerMode(null)}>
        <SheetContent size="lg">
          <SheetHeader>
            <SheetTitle>
              {drawerMode === 'announcement'
                ? editId
                  ? '编辑公告'
                  : '新建公告'
                : drawerMode === 'notify'
                  ? '新建站内 / 邮件通知'
                  : editId
                    ? '编辑帮助文档'
                    : '新建帮助文档'}
            </SheetTitle>
            <SheetDescription>关闭不保存草稿；可在编辑与预览之间即时切换</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-4">
            <div className="flex justify-end">
              <div className="inline-flex rounded-md border border-border bg-muted/60 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setPreviewInDrawer(false)}
                  className={`rounded px-2.5 py-1 ${!previewInDrawer ? 'bg-card font-medium' : 'text-muted-foreground'}`}
                >
                  编辑
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewInDrawer(true)}
                  className={`rounded px-2.5 py-1 ${previewInDrawer ? 'bg-card font-medium' : 'text-muted-foreground'}`}
                >
                  预览
                </button>
              </div>
            </div>

            {previewInDrawer ? (
              <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-4">
                <h3 className="text-base font-semibold">{title || '（未填写标题）'}</h3>
                <div
                  className="space-y-2 text-sm leading-relaxed"
                  dangerouslySetInnerHTML={{ __html: renderMarkdown(content || '') }}
                />
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="ct-title">标题</Label>
                  <Input id="ct-title" value={title} onChange={(e) => setTitle(e.target.value)} />
                </div>
                {drawerMode === 'help' && (
                  <div className="space-y-1.5">
                    <Label htmlFor="ct-cat">所属章节</Label>
                    <Input
                      id="ct-cat"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                    />
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="ct-body">正文内容（支持 Markdown）</Label>
                  <Textarea
                    id="ct-body"
                    rows={12}
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                  />
                </div>
              </div>
            )}
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={() => setDrawerMode(null)}>
              取消
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? '提交中…' : drawerMode === 'notify' ? '确认发送' : '保存'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  )
}
