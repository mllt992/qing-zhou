import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Search } from 'lucide-react'
import { apiGet } from '@/api'
import { renderMarkdown } from '@/utils/markdown'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'
import { cn } from '@/lib/utils'

interface HelpDoc {
  id: number
  title: string
  category?: string
  content: string
  sort_order?: number
}

export function UserHelp() {
  const [docs, setDocs] = useState<HelpDoc[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [activeId, setActiveId] = useState<number | null>(null)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const res = await apiGet<HelpDoc[] | { docs?: HelpDoc[] }>('/api/help')
      const list = Array.isArray(res) ? res : res?.docs || []
      setDocs(list)
      if (list.length > 0 && activeId === null) setActiveId(list[0].id)
    } catch (e: any) {
      setError(e?.message || '加载帮助文档失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return docs
    return docs.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        (d.category || '').toLowerCase().includes(q) ||
        (d.content || '').toLowerCase().includes(q),
    )
  }, [docs, query])

  const grouped = useMemo(() => {
    const map = new Map<string, HelpDoc[]>()
    for (const d of filtered) {
      const cat = d.category?.trim() || '使用指南'
      if (!map.has(cat)) map.set(cat, [])
      map.get(cat)!.push(d)
    }
    return Array.from(map.entries())
  }, [filtered])

  const current = filtered.find((d) => d.id === activeId) || filtered[0] || null

  if (loading && docs.length === 0) return <LoadingState text="加载帮助文档…" />
  if (error && docs.length === 0) return <ErrorState message={error} onRetry={load} />

  return (
    <div className="space-y-4">
      {/* 搜索独立于目录菜单之外（设计规范 §4） */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">帮助文档</h1>
          <p className="text-xs text-muted-foreground">客户端配置与常见使用说明</p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索文档标题或内容…"
            aria-label="搜索帮助文档"
            className="pl-8"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState title="未找到匹配的帮助文档" />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* 所有章节分组默认展开，不允许折叠 */}
          <aside className="space-y-4 rounded-[var(--work-card-radius)] border border-border bg-card p-3 lg:col-span-4 xl:col-span-3">
            {grouped.map(([cat, list]) => (
              <div key={cat} className="space-y-1">
                <div className="rounded bg-muted/70 px-2.5 py-1 text-xs font-semibold text-foreground">
                  {cat}
                </div>
                <ul className="space-y-0.5 pl-1">
                  {list.map((d) => {
                    const selected = current?.id === d.id
                    return (
                      <li key={d.id}>
                        <button
                          type="button"
                          onClick={() => setActiveId(d.id)}
                          aria-current={selected ? 'page' : undefined}
                          className={cn(
                            'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                            selected
                              ? 'bg-accent font-semibold text-foreground'
                              : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                          )}
                        >
                          <BookOpen className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{d.title}</span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </aside>

          <Card className="p-5 lg:col-span-8 xl:col-span-9">
            {current && (
              <article className="mx-auto max-w-3xl space-y-4">
                <header className="border-b border-border pb-3">
                  <div className="text-xs text-muted-foreground">{current.category || '使用指南'}</div>
                  <h2 className="mt-1 text-lg font-semibold">{current.title}</h2>
                </header>
                <div
                  className="space-y-3 text-sm leading-relaxed text-foreground"
                  dangerouslySetInnerHTML={{ __html: renderMarkdown(current.content || '') }}
                />
              </article>
            )}
          </Card>
        </div>
      )}
    </div>
  )
}
