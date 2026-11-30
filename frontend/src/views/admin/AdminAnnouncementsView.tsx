/**
 * [INPUT]: depends on react, Button/Card/Chip/Modal/Spinner from @heroui/react, ConfirmModal, BentoMetricCard, apiList/apiPost/apiPut/apiDelete, fmtDate/toLocalDatetimeInput, appToast
 * [OUTPUT]: exports AdminAnnouncementsView (/admin/announcements) broadcast notice management view
 * [POS]: admin announcement publishing, scheduling window, pinning, and toggle manager
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useState } from 'react'
import { Button, Card, Chip, Modal, Spinner } from '@heroui/react'
import { Megaphone, Pencil, Plus, Trash2 } from 'lucide-react'
import { apiDelete, apiList, apiPost, apiPut } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { BentoMetricCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { fmtDate, toLocalDatetimeInput } from '@/utils/format'

function toUnix(s: string): number {
  return s ? Math.floor(new Date(s).getTime() / 1000) : 0
}

export function AdminAnnouncementsView() {
  const [announcements, setAnnouncements] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<any | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [form, setForm] = useState({
    title: '',
    content: '',
    pinned: false,
    enabled: true,
    start_at: '',
    end_at: '',
  })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setAnnouncements(await apiList('/api/admin/announcements'))
    } catch {
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  function openCreate() {
    setEditing(null)
    setForm({ title: '', content: '', pinned: false, enabled: true, start_at: '', end_at: '' })
    setModalOpen(true)
  }

  function openEdit(a: any) {
    setEditing(a)
    setForm({
      title: a.title || '',
      content: a.content || '',
      pinned: Boolean(a.pinned),
      enabled: Boolean(a.enabled),
      start_at: toLocalDatetimeInput(a.start_at),
      end_at: toLocalDatetimeInput(a.end_at),
    })
    setModalOpen(true)
  }

  async function handleSave() {
    setSaving(true)
    try {
      const body = {
        ...form,
        start_at: toUnix(form.start_at),
        end_at: toUnix(form.end_at),
      }
      if (editing) await apiPut(`/api/admin/announcements/${editing.id}`, body)
      else await apiPost('/api/admin/announcements', body)
      appToast.success('保存成功')
      setModalOpen(false)
      await load()
    } catch (err: any) {
      appToast.error(err?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await apiDelete(`/api/admin/announcements/${deleteTarget.id}`)
      appToast.success('已删除')
      setDeleteTarget(null)
      await load()
    } catch (err: any) {
      appToast.error(err?.message || '删除失败')
    } finally {
      setDeleting(false)
    }
  }

  const enabledCount = announcements.filter((a) => a.enabled).length
  const pinnedCount = announcements.filter((a) => a.pinned).length

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">公告管理</h1>
          <p className="mt-1 text-xs text-muted">管理公告内容、展示时段、置顶与启用状态</p>
        </div>
        <Button size="sm" variant="primary" onPress={openCreate}>
          <Plus className="h-3.5 w-3.5" />
          发布公告
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <BentoMetricCard label="全部公告" value={String(announcements.length)} />
        <BentoMetricCard label="当前启用" value={String(enabledCount)} badgeTone="success" badge="展示中" />
        <BentoMetricCard label="置顶公告" value={String(pinnedCount)} badgeTone="warning" badge="置顶" />
      </div>

      {loading ? (
        <div className="flex justify-center py-14">
          <Spinner />
        </div>
      ) : announcements.length ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {announcements.map((a) => (
            <Card
              key={a.id}
              className="flex flex-col rounded-[20px] border border-border bg-surface p-4 shadow-surface"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-bold text-foreground">
                  <Megaphone className="h-3.5 w-3.5 shrink-0 text-accent" />
                  <span>{a.title || '—'}</span>
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  {a.pinned ? (
                    <Chip size="sm" variant="soft" color="warning">
                      置顶
                    </Chip>
                  ) : null}
                  <Chip size="sm" variant="soft" color={a.enabled ? 'success' : 'default'}>
                    {a.enabled ? '启用' : '禁用'}
                  </Chip>
                </div>
              </div>

              {a.content ? (
                <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-muted">{a.content}</p>
              ) : null}

              <div className="mt-2 text-[11px] text-muted tabular-nums">{fmtDate(a.created_at)}</div>

              <div className="mt-auto flex items-center gap-1.5 border-t border-separator pt-3">
                <Button size="sm" variant="secondary" className="h-7 px-2.5 text-xs" onPress={() => openEdit(a)}>
                  <Pencil className="h-3 w-3" />
                  编辑
                </Button>
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  className="ml-auto h-7 w-7 min-w-7 text-danger"
                  aria-label={`删除公告 ${a.title || ''}`}
                  onPress={() => setDeleteTarget(a)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-surface py-12 text-center text-xs text-muted shadow-surface">
          暂无公告
        </div>
      )}

      <Modal isOpen={modalOpen} onOpenChange={(v) => !saving && setModalOpen(v)}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="md" placement="center">
            <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="pb-2">
                <Modal.Heading className="text-base font-semibold text-foreground">
                  {editing ? '编辑公告' : '发布公告'}
                </Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 py-2 text-xs">
                <div>
                  <label className="mb-1 block font-medium text-muted">标题</label>
                  <input
                    type="text"
                    value={form.title}
                    onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                    placeholder="公告标题"
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">内容（支持 Markdown）</label>
                  <textarea
                    rows={6}
                    value={form.content}
                    onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))}
                    placeholder="公告正文..."
                    className="w-full rounded-xl border border-field-border bg-field-background p-3 text-xs text-field-foreground outline-none focus:border-accent"
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-medium text-muted">开始时间（可选）</label>
                    <input
                      type="datetime-local"
                      value={form.start_at}
                      onChange={(e) => setForm((f) => ({ ...f, start_at: e.target.value }))}
                      className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-muted">结束时间（可选）</label>
                    <input
                      type="datetime-local"
                      value={form.end_at}
                      onChange={(e) => setForm((f) => ({ ...f, end_at: e.target.value }))}
                      className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-5 pt-1">
                  <label className="flex cursor-pointer items-center gap-2 text-foreground">
                    <input
                      type="checkbox"
                      checked={form.pinned}
                      onChange={(e) => setForm((f) => ({ ...f, pinned: e.target.checked }))}
                      className="h-4 w-4 rounded border-field-border accent-[var(--accent)]"
                    />
                    置顶展示
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-foreground">
                    <input
                      type="checkbox"
                      checked={form.enabled}
                      onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))}
                      className="h-4 w-4 rounded border-field-border accent-[var(--accent)]"
                    />
                    立即启用
                  </label>
                </div>
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2 pt-3">
                <Button size="sm" variant="secondary" isDisabled={saving} onPress={() => setModalOpen(false)}>
                  取消
                </Button>
                <Button size="sm" variant="primary" isPending={saving} onPress={() => void handleSave()}>
                  保存
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      <ConfirmModal
        open={deleteTarget !== null}
        onOpenChange={(v) => !v && setDeleteTarget(null)}
        title="确认删除公告"
        description={`确定删除公告「${deleteTarget?.title || '未命名公告'}」吗？此操作不可撤销。`}
        confirmText="确认删除"
        tone="danger"
        loading={deleting}
        onConfirm={confirmDelete}
      />
    </div>
  )
}
