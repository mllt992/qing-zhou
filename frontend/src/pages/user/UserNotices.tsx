import { useEffect, useState } from 'react'
import { Bell, CheckCheck, Pin, RefreshCw } from 'lucide-react'
import { apiGet, apiPost } from '@/api'
import { formatDateTime } from '@/utils/format'
import { renderMarkdown } from '@/utils/markdown'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface Announcement {
  id: number
  title: string
  content: string
  pinned?: boolean
  unread?: boolean
  created_at: number
}

export function UserNotices() {
  const toast = useToast()
  const [items, setItems] = useState<Announcement[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reading, setReading] = useState<Announcement | null>(null)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const res = await apiGet<Announcement[] | { announcements?: Announcement[] }>(
        '/api/user/announcements',
      )
      setItems(Array.isArray(res) ? res : res?.announcements || [])
    } catch (e: any) {
      setError(e?.message || '加载公告失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const markAllRead = async () => {
    try {
      await apiPost('/api/user/announcements/read', {})
      setItems((prev) => prev.map((a) => ({ ...a, unread: false })))
      toast.success('已全部标为已读')
    } catch (e: any) {
      toast.error(e?.message || '操作失败')
    }
  }

  if (loading && items.length === 0) return <LoadingState text="加载公告通知…" />
  if (error && items.length === 0) return <ErrorState message={error} onRetry={load} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">公告与通知</h1>
          <p className="text-xs text-muted-foreground">短公告直接阅读，长公告可打开右侧抽屉查看全文</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={markAllRead}>
            <CheckCheck className="h-3.5 w-3.5" /> 全部已读
          </Button>
          <Button variant="outline" size="icon" onClick={load} aria-label="刷新公告">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {items.length === 0 ? (
        <EmptyState title="暂无公告" description="站点发布维护或更新通知后将在此展示。" />
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const isLong = (item.content || '').length > 180 || (item.content || '').includes('\n\n')
            return (
              <Card key={item.id} className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {item.pinned && (
                      <Badge variant="info">
                        <Pin className="h-3 w-3" /> 置顶
                      </Badge>
                    )}
                    {item.unread && <Badge variant="warn">未读</Badge>}
                    <h2 className="text-sm font-semibold">{item.title}</h2>
                  </div>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {formatDateTime(item.created_at)}
                  </span>
                </div>
                <div className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {isLong ? (
                    <>
                      <p className="line-clamp-3">{item.content}</p>
                      <Button
                        variant="link"
                        size="sm"
                        className="mt-1 h-auto p-0 text-xs"
                        onClick={() => setReading(item)}
                      >
                        阅读全文
                      </Button>
                    </>
                  ) : (
                    <div
                      className="prose prose-sm max-w-none text-foreground/90"
                      dangerouslySetInnerHTML={{ __html: renderMarkdown(item.content || '') }}
                    />
                  )}
                </div>
              </Card>
            )
          })}
        </div>
      )}

      <Sheet open={!!reading} onOpenChange={(o) => !o && setReading(null)}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>{reading?.title}</SheetTitle>
            <SheetDescription>
              发布于 {reading ? formatDateTime(reading.created_at) : ''}
            </SheetDescription>
          </SheetHeader>
          <SheetBody>
            <div
              className="space-y-3 text-sm leading-relaxed text-foreground"
              dangerouslySetInnerHTML={{ __html: renderMarkdown(reading?.content || '') }}
            />
          </SheetBody>
        </SheetContent>
      </Sheet>
    </div>
  )
}
