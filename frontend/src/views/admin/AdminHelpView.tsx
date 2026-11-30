/**
 * [INPUT]: depends on react, @heroui/react Button/Input/Modal/SearchField/Spinner/Switch, mdToHtml, fmtDate, apiList/apiPost/apiPut/apiDelete
 * [OUTPUT]: exports AdminHelpView help document list and split Markdown editor modal
 * [POS]: admin route /admin/help
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Input, Modal, SearchField, Spinner, Switch } from '@heroui/react'
import { BookOpen, CheckCircle2, Edit3, FileText, Plus, Trash2 } from 'lucide-react'
import { apiDelete, apiList, apiPost, apiPut } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { BentoMetricCard, SectionCard, StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { fmtDate } from '@/utils/format'
import { mdToHtml } from '@/utils/markdown'

type StatusFilter = 'all' | 'published' | 'draft'
type EditorMode = 'write' | 'split' | 'preview'

const TOOLBAR = [
  { label: '标题', icon: 'H', insert: '## ' },
  { label: '粗体', icon: 'B', before: '**', after: '**' },
  { label: '斜体', icon: 'I', before: '*', after: '*' },
  { label: '链接', icon: '🔗', before: '[', after: '](url)' },
  { label: '行内代码', icon: '`', before: '`', after: '`' },
  { label: '代码块', icon: '```', insert: '```\n\n```' },
  { label: '无序列表', icon: '•', insert: '- ' },
  { label: '有序列表', icon: '1.', insert: '1. ' },
  { label: '引用', icon: '❝', insert: '> ' },
  { label: '表格', icon: '⊞', insert: '| 列1 | 列2 |\n|------|------|\n| 内容 | 内容 |' },
  { label: '分割线', icon: '—', insert: '\n---\n' },
]

function excerpt(content?: string) {
  const plain = (content || '')
    .replace(/```[\s\S]*?```/g, ' 代码示例 ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`|~-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return plain || '暂无正文内容，可进入编辑器补充。'
}

export function AdminHelpView() {
  const [docs, setDocs] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')

  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<any | null>(null)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [sortOrder, setSortOrder] = useState(0)
  const [published, setPublished] = useState(true)
  const [editorMode, setEditorMode] = useState<EditorMode>('split')
  const [saving, setSaving] = useState(false)

  const [delTarget, setDelTarget] = useState<any | null>(null)
  const [deleting, setDeleting] = useState(false)
  const taRef = useRef<HTMLTextAreaElement | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setDocs(await apiList('/api/admin/help'))
    } catch (e: any) {
      appToast.error(e?.message || '文档加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const publishedCount = useMemo(() => docs.filter((d) => d.published).length, [docs])
  const draftCount = docs.length - publishedCount

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase()
    return docs
      .filter((d) => {
        if (statusFilter === 'published' && !d.published) return false
        if (statusFilter === 'draft' && d.published) return false
        if (!q) return true
        return `${d.title || ''} ${d.content || ''}`.toLowerCase().includes(q)
      })
      .slice()
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || (b.updated_at ?? 0) - (a.updated_at ?? 0))
  }, [docs, search, statusFilter])

  function openCreate() {
    setEditing(null)
    setTitle('')
    setContent('')
    setSortOrder(0)
    setPublished(true)
    setEditorMode('split')
    setShowForm(true)
  }

  function openEdit(doc: any) {
    setEditing(doc)
    setTitle(doc.title || '')
    setContent(doc.content || '')
    setSortOrder(doc.sort_order ?? 0)
    setPublished(Boolean(doc.published))
    setEditorMode('split')
    setShowForm(true)
  }

  function insertMd(btn: (typeof TOOLBAR)[number]) {
    const ta = taRef.current
    if (!ta) {
      setContent((c) => c + (btn.insert || ''))
      return
    }
    const start = ta.selectionStart
    const end = ta.selectionEnd
    const selected = content.slice(start, end)
    if (btn.insert) {
      setContent(content.slice(0, start) + btn.insert + content.slice(end))
      requestAnimationFrame(() => {
        ta.selectionStart = ta.selectionEnd = start + btn.insert!.length
        ta.focus()
      })
    } else if (btn.before) {
      const inner = selected || '文本'
      const text = btn.before + inner + (btn.after || '')
      setContent(content.slice(0, start) + text + content.slice(end))
      requestAnimationFrame(() => {
        ta.selectionStart = start + btn.before!.length
        ta.selectionEnd = start + btn.before!.length + inner.length
        ta.focus()
      })
    }
  }

  async function handleSave() {
    if (!title.trim()) {
      appToast.warning('请填写文档标题')
      return
    }
    setSaving(true)
    try {
      const payload = {
        title: title.trim(),
        content,
        sort_order: Number(sortOrder) || 0,
        published,
      }
      if (editing) await apiPut(`/api/admin/help/${editing.id}`, payload)
      else await apiPost('/api/admin/help', payload)
      appToast.success(editing ? '文档已更新' : published ? '文档已创建并发布' : '草稿已保存')
      setShowForm(false)
      await load()
    } catch (e: any) {
      appToast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function confirmDelete() {
    if (!delTarget) return
    setDeleting(true)
    try {
      await apiDelete(`/api/admin/help/${delTarget.id}`)
      appToast.success('文档已删除')
      setDelTarget(null)
      await load()
    } catch (e: any) {
      appToast.error(e?.message || '删除失败')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">帮助文档管理</h2>
          <p className="mt-0.5 text-xs text-muted">编写与发布帮助文档，支持 Markdown 分栏实时预览与顺序编排。</p>
        </div>
        <Button variant="primary" onPress={openCreate}>
          <Plus className="h-4 w-4" />
          新建文档
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <BentoMetricCard
          label="全部文档"
          value={String(docs.length)}
          sub="点击筛选全部文档"
          icon={<BookOpen className="h-3.5 w-3.5" />}
          onClick={() => setStatusFilter('all')}
          className={statusFilter === 'all' ? 'border-accent/50' : ''}
        />
        <BentoMetricCard
          label="已发布"
          value={String(publishedCount)}
          sub="当前用户端可见"
          badge="线上可见"
          badgeTone="success"
          icon={<CheckCircle2 className="h-3.5 w-3.5" />}
          onClick={() => setStatusFilter('published')}
          className={statusFilter === 'published' ? 'border-accent/50' : ''}
        />
        <BentoMetricCard
          label="草稿"
          value={String(draftCount)}
          sub="仅管理员可见"
          badge="待发布"
          badgeTone="neutral"
          icon={<FileText className="h-3.5 w-3.5" />}
          onClick={() => setStatusFilter('draft')}
          className={statusFilter === 'draft' ? 'border-accent/50' : ''}
        />
      </div>

      <SectionCard
        title="文档列表"
        subtitle={`${filteredDocs.length} 篇结果`}
        extra={
          <div className="flex flex-wrap items-center gap-2">
            <SearchField aria-label="搜索帮助文档" value={search} onChange={setSearch} className="w-56">
              <Input placeholder="搜索标题或正文..." />
            </SearchField>
            <div className="flex items-center gap-1 rounded-full bg-surface-secondary p-0.5">
              {(
                [
                  ['all', '全部'],
                  ['published', '已发布'],
                  ['draft', '草稿'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setStatusFilter(k)}
                  className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    statusFilter === k ? 'bg-segment text-segment-foreground shadow-xs' : 'text-muted hover:text-foreground'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        }
      >
        {loading ? (
          <div className="flex justify-center py-12">
            <Spinner />
          </div>
        ) : filteredDocs.length === 0 ? (
          <div className="space-y-3 py-12 text-center">
            <p className="text-xs text-muted">
              {search || statusFilter !== 'all' ? '没有匹配的帮助文档' : '还没有帮助文档'}
            </p>
            {search || statusFilter !== 'all' ? (
              <Button
                size="sm"
                variant="outline"
                onPress={() => {
                  setSearch('')
                  setStatusFilter('all')
                }}
              >
                清除筛选
              </Button>
            ) : (
              <Button size="sm" variant="primary" onPress={openCreate}>
                创建第一篇文档
              </Button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-separator">
            {filteredDocs.map((d) => (
              <div
                key={d.id}
                className="flex flex-col gap-3 py-3.5 first:pt-1 last:pb-1 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl border border-border bg-surface-secondary/70">
                    <span className="text-[9px] text-muted">顺序</span>
                    <strong className="text-sm font-bold tabular-nums text-foreground">{d.sort_order ?? 0}</strong>
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="truncate text-sm font-semibold text-foreground">{d.title || '未命名文档'}</h4>
                      <StatusPill status={d.published ? 'online' : 'info'} label={d.published ? '已发布' : '草稿'} />
                    </div>
                    <p className="line-clamp-1 text-xs text-muted">{excerpt(d.content)}</p>
                    <div className="flex flex-wrap gap-3 text-[11px] text-muted">
                      <span>更新于 {fmtDate(d.updated_at)}</span>
                      <span>{(d.content || '').trim().length} 字</span>
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button size="sm" variant="secondary" onPress={() => openEdit(d)}>
                    <Edit3 className="h-3.5 w-3.5" />
                    编辑
                  </Button>
                  <Button size="sm" variant="danger-soft" onPress={() => setDelTarget(d)}>
                    <Trash2 className="h-3.5 w-3.5" />
                    删除
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <Modal isOpen={showForm} onOpenChange={setShowForm}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="lg" placement="center">
            <Modal.Dialog className="max-h-[90vh] max-w-5xl overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-separator pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
                  <div>
                    <Modal.Heading className="text-base font-semibold">
                      {editing ? '编辑文档' : '新建文档'}
                    </Modal.Heading>
                    <p className="text-xs text-muted">支持 Markdown 语法与右侧实时预览</p>
                  </div>
                  <StatusPill status={published ? 'online' : 'info'} label={published ? '发布后用户可见' : '仅管理员可见'} />
                </div>
              </Modal.Header>
              <Modal.Body className="overflow-y-auto py-4">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_130px_220px]">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted">文档标题 *</label>
                    <Input
                      value={title}
                      maxLength={80}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="例如：Windows 客户端使用指南"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted">展示顺序</label>
                    <Input
                      type="number"
                      min={0}
                      value={String(sortOrder)}
                      onChange={(e) => setSortOrder(Math.max(0, Number(e.target.value) || 0))}
                    />
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-border bg-surface-secondary/50 px-3 py-2">
                    <div>
                      <div className="text-xs font-semibold text-foreground">{published ? '已开启发布' : '保存为草稿'}</div>
                      <div className="text-[11px] text-muted">{published ? '用户可见' : '暂不展示'}</div>
                    </div>
                    <Switch isSelected={published} onChange={setPublished} aria-label="发布状态" />
                  </div>
                </div>

                <div className="mt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-xl border border-b-0 border-border bg-surface-secondary/60 px-2.5 py-1.5">
                    <div className="flex flex-wrap items-center gap-1">
                      {TOOLBAR.map((btn) => (
                        <button
                          key={btn.label}
                          type="button"
                          title={btn.label}
                          onClick={() => insertMd(btn)}
                          className="min-w-7 cursor-pointer rounded-md px-2 py-1 text-xs font-semibold text-muted transition-colors hover:bg-surface hover:text-foreground"
                        >
                          {btn.icon}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-1 rounded-lg bg-surface p-0.5 text-xs">
                      {(
                        [
                          ['write', '编辑'],
                          ['split', '分栏'],
                          ['preview', '预览'],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setEditorMode(mode)}
                          className={`cursor-pointer rounded-md px-2.5 py-0.5 text-xs transition-colors ${
                            editorMode === mode ? 'bg-accent-soft font-semibold text-accent-soft-foreground' : 'text-muted'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div
                    className={`grid min-h-[360px] overflow-hidden rounded-b-xl border border-border ${
                      editorMode === 'split' ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
                    }`}
                  >
                    {editorMode !== 'preview' ? (
                      <textarea
                        ref={taRef}
                        value={content}
                        onChange={(e) => setContent(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Tab') {
                            e.preventDefault()
                            const ta = e.currentTarget
                            const start = ta.selectionStart
                            const end = ta.selectionEnd
                            setContent(content.slice(0, start) + '  ' + content.slice(end))
                            requestAnimationFrame(() => {
                              ta.selectionStart = ta.selectionEnd = start + 2
                            })
                          }
                        }}
                        placeholder="从这里开始编写帮助内容（支持 Markdown）..."
                        className="min-h-[360px] w-full resize-none border-0 border-separator bg-background p-4 font-mono text-[13px] leading-relaxed text-foreground outline-none md:border-r"
                      />
                    ) : null}
                    {editorMode !== 'write' ? (
                      <div
                        className="qz-md max-h-[50vh] min-h-[360px] overflow-y-auto bg-surface/60 p-4 text-sm"
                        dangerouslySetInnerHTML={{ __html: mdToHtml(content) }}
                      />
                    ) : null}
                  </div>
                </div>
              </Modal.Body>
              <Modal.Footer className="flex items-center justify-between border-t border-separator pt-3">
                <span className="text-xs text-muted">保存后将立即同步至用户端帮助中心（{(content || '').trim().length} 字）</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onPress={() => setShowForm(false)}>
                    取消
                  </Button>
                  <Button size="sm" variant="primary" isPending={saving} onPress={() => void handleSave()}>
                    {editing ? '保存更改' : published ? '创建并发布' : '保存草稿'}
                  </Button>
                </div>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      <ConfirmModal
        open={!!delTarget}
        onOpenChange={(v) => !v && setDelTarget(null)}
        title="删除文档？"
        description={`「${delTarget?.title || '未命名文档'}」删除后无法恢复。`}
        confirmText="确认删除"
        tone="danger"
        loading={deleting}
        onConfirm={confirmDelete}
      />
    </div>
  )
}
