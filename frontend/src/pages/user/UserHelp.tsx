import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Search } from 'lucide-react'
import { apiGet } from '@/api'
import { useConfig } from '@/contexts/ConfigContext'
import { Button } from '@/components/ui/button'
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
  const {config} = useConfig()
  const externalHelp = (()=>{if(config.help_docs_mode!=='external')return '';try{const u=new URL(config.help_docs_url);return /^https?:$/.test(u.protocol)&&!u.username&&!u.password?u.href:''}catch{return ''}})()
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
    if (!externalHelp) load()
  }, [externalHelp]) // eslint-disable-line react-hooks/exhaustive-deps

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

  const readingOrder = grouped.flatMap(([, docs]) => docs)
  const current = readingOrder.find((d) => d.id === activeId) || readingOrder[0] || null

  if (externalHelp) return <div className="space-y-4"><h1 className="text-xl font-semibold tracking-tight sm:text-2xl">帮助文档</h1><Card className="space-y-3 p-4"><p className="text-sm text-muted-foreground">站点的帮助文档由外部页面提供。</p><Button asChild variant="outline"><a href={externalHelp} target="_blank" rel="noopener noreferrer">打开帮助文档<ArrowUpRight size={14}/></a></Button></Card></div>
  const currentIndex = readingOrder.findIndex(d=>d.id===current?.id)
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
        <div className="wiki wiki-clean">
          {/* 所有章节分组默认展开，不允许折叠 */}
          <aside className="panel qz881-doc-menu bg-card">
            {grouped.map(([cat, list]) => (
              <div key={cat} className="space-y-1">
                <h3>{cat}</h3>
                <ul className="space-y-0.5">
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

          <Card className="panel reading-doc bg-card p-5">
            {current && (
              <article className="mx-auto w-full max-w-3xl space-y-4">
                <header className="border-b border-border pb-3">
                  <div className="text-xs text-muted-foreground">{current.category || '使用指南'}</div>
                  <h2 className="mt-1 text-lg font-semibold">{current.title}</h2>
                </header>
                <div
                  className="md-body text-sm"
                  dangerouslySetInnerHTML={{ __html: renderMarkdown(current.content || '') }}
                />
                <nav aria-label="文档切换" className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
                  <Button variant="outline" size="sm" disabled={currentIndex<=0} onClick={()=>setActiveId(readingOrder[currentIndex-1].id)}><ArrowLeft size={14}/>上一篇</Button>
                  <Button variant="outline" size="sm" disabled={currentIndex>=readingOrder.length-1} onClick={()=>setActiveId(readingOrder[currentIndex+1].id)}>下一篇<ArrowRight size={14}/></Button>
                </nav>
              </article>
            )}
          </Card>
        </div>
      )}
    </div>
  )
}
