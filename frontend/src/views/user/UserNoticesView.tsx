/**
 * [INPUT]: depends on react, Chip/Spinner from @heroui/react, SectionCard, apiList/apiPost, fmtDate, mdToHtml
 * [OUTPUT]: exports UserNoticesView (/notices) displaying system announcements and marking them read
 * [POS]: user announcements viewer preserving Markdown prose formatting via .qz-md
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useEffect, useState } from 'react'
import { Chip, Spinner } from '@heroui/react'
import { Megaphone } from 'lucide-react'
import { apiList, apiPost } from '@/api/client'
import { SectionCard } from '@/components/ui/ReuiBlocks'
import { fmtDate } from '@/utils/format'
import { mdToHtml } from '@/utils/markdown'

export function UserNoticesView() {
  const [notices, setNotices] = useState<any[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setLoading(true)
    void (async () => {
      try {
        const list = await apiList('/api/user/announcements')
        setNotices(list)
      } catch {
      } finally {
        setLoading(false)
      }
      apiPost('/api/user/announcements/read').catch(() => {})
    })()
  }, [])

  const pinnedCount = notices.filter((n) => n.pinned).length

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">公告通知</h1>
        <p className="mt-1 text-xs text-muted">
          共 {notices.length} 条公告 · 置顶 {pinnedCount} 条
        </p>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : notices.length ? (
        <div className="space-y-3.5">
          {notices.map((n) => (
            <SectionCard
              key={n.id}
              title={
                <span className="inline-flex items-center gap-2">
                  <Megaphone className="h-4 w-4 text-accent" />
                  <span>{n.title || '系统公告'}</span>
                  {n.pinned ? (
                    <Chip size="sm" variant="soft" color="warning">
                      置顶
                    </Chip>
                  ) : null}
                </span>
              }
              extra={<span className="text-xs text-muted tabular-nums">{fmtDate(n.created_at)}</span>}
            >
              <div
                className="qz-md"
                dangerouslySetInnerHTML={{ __html: mdToHtml(n.content || '') }}
              />
            </SectionCard>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-surface py-16 text-center text-xs text-muted shadow-surface">
          暂无公告
        </div>
      )}
    </div>
  )
}
