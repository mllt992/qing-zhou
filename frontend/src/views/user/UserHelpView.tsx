/**
 * [INPUT]: depends on react, Card/Spinner from @heroui/react, Search from lucide-react, apiList, useConfigStore, externalHelpURL, mdToHtml
 * [OUTPUT]: exports UserHelpView (/help) two-column searchable Markdown help reader
 * [POS]: built-in knowledge base reader with automatic redirect when external help URL mode is active
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useEffect, useMemo, useState } from 'react'
import { Card, Spinner } from '@heroui/react'
import { BookOpen, Search } from 'lucide-react'
import { apiList } from '@/api/client'
import { useConfigStore } from '@/stores/config'
import { externalHelpURL } from '@/utils/help'
import { mdToHtml } from '@/utils/markdown'

export function UserHelpView() {
  const fetchConfig = useConfigStore((s) => s.fetchConfig)
  const [docs, setDocs] = useState<any[]>([])
  const [activeId, setActiveId] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    void (async () => {
      const cfg = await fetchConfig()
      const ext = externalHelpURL(cfg)
      if (ext) {
        window.location.replace(ext)
        return
      }
      setLoading(true)
      try {
        const list = await apiList('/api/help')
        setDocs(list)
        if (list.length) setActiveId(list[0].id)
      } catch {
      } finally {
        setLoading(false)
      }
    })()
  }, [fetchConfig])

  const filteredDocs = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return docs
    return docs.filter((d) => `${d.title || ''} ${d.content || ''}`.toLowerCase().includes(q))
  }, [docs, query])

  useEffect(() => {
    if (filteredDocs.length && !filteredDocs.some((d) => d.id === activeId)) {
      setActiveId(filteredDocs[0].id)
    }
  }, [filteredDocs, activeId])

  const activeDoc = useMemo(() => docs.find((d) => d.id === activeId), [docs, activeId])

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">帮助中心</h1>
        <p className="mt-1 text-xs text-muted">共 {docs.length} 篇指南，覆盖安装、订阅、连接与常见问题</p>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-[240px_1fr]">
        <Card className="rounded-[20px] border border-border bg-surface p-3 shadow-surface">
          <div className="relative mb-2.5">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索帮助文档"
              className="h-8 w-full rounded-xl border border-field-border bg-field-background pr-2.5 pl-8 text-xs text-field-foreground outline-none focus:border-accent"
            />
          </div>

          {filteredDocs.length ? (
            <div className="space-y-1">
              {filteredDocs.map((doc) => {
                const active = doc.id === activeId
                return (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => setActiveId(doc.id)}
                    className={`flex w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-left text-xs transition-colors ${
                      active
                        ? 'bg-accent/15 font-semibold text-accent'
                        : 'text-muted hover:bg-surface-secondary hover:text-foreground'
                    }`}
                  >
                    <BookOpen className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{doc.title}</span>
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="py-6 text-center text-xs text-muted">
              {loading ? '正在加载...' : docs.length ? '没有匹配的文档' : '暂无文档'}
            </div>
          )}
        </Card>

        <Card className="min-h-[280px] rounded-[20px] border border-border bg-surface p-5 shadow-surface">
          {loading ? (
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          ) : activeDoc ? (
            <div>
              <h2 className="text-lg font-bold tracking-tight text-foreground">{activeDoc.title}</h2>
              <div className="mt-1 mb-4 border-b border-separator pb-3 text-[11px] text-muted">
                文档编号 #{activeDoc.id} · 内容会随管理员更新自动同步
              </div>
              <div
                className="qz-md"
                dangerouslySetInnerHTML={{ __html: mdToHtml(activeDoc.content || '') }}
              />
            </div>
          ) : (
            <div className="py-16 text-center text-xs text-muted">选择一篇文档开始阅读</div>
          )}
        </Card>
      </div>
    </div>
  )
}
