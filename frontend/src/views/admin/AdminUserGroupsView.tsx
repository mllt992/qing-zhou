/**
 * [INPUT]: depends on react, Button/Card/Chip/Modal/Spinner from @heroui/react, ConfirmModal, BentoMetricCard, apiList/apiPost/apiPut/apiDelete, appToast
 * [OUTPUT]: exports AdminUserGroupsView (/admin/user-groups) buyer eligibility and membership management page
 * [POS]: admin user-group CRUD, exclusive package association display, force-delete conflict confirm, and remote user search picker
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Card, Chip, Modal, Spinner } from '@heroui/react'
import { Pencil, Plus, Search, Trash2, Users } from 'lucide-react'
import { apiDelete, apiList, apiPost, apiPut } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { BentoMetricCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'

export function AdminUserGroupsView() {
  const [groups, setGroups] = useState<any[]>([])
  const [packages, setPackages] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)

  // Group CRUD modal
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<any | null>(null)
  const [form, setForm] = useState({ name: '', description: '', sort_order: 0 })

  // Force delete confirm (409 conflict)
  const [forceDelete, setForceDelete] = useState<{ group: any; reason: string } | null>(null)
  const [forcing, setForcing] = useState(false)

  // Member picker modal
  const [membersOpen, setMembersOpen] = useState(false)
  const [membersGroup, setMembersGroup] = useState<any | null>(null)
  const [memberIDs, setMemberIDs] = useState<number[]>([])
  const [candidates, setCandidates] = useState<any[]>([])
  const [userSearch, setUserSearch] = useState('')
  const [searching, setSearching] = useState(false)
  const searchSeqRef = useRef(0)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [g, p] = await Promise.all([
        apiList('/api/admin/user-groups'),
        apiList('/api/admin/packages').catch(() => []),
      ])
      setGroups(g)
      setPackages(p)
    } catch (err: any) {
      appToast.error(err?.message || '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  function packageNames(groupID: number): string {
    return packages
      .filter((p) => (p.user_group_ids || []).includes(groupID))
      .map((p) => p.name)
      .join('、')
  }

  function openForm(g?: any) {
    setEditing(g || null)
    setForm(
      g
        ? { name: g.name || '', description: g.description || '', sort_order: g.sort_order || 0 }
        : { name: '', description: '', sort_order: 0 },
    )
    setFormOpen(true)
  }

  async function handleSave() {
    if (!form.name.trim()) {
      appToast.error('请填写用户组名称')
      return
    }
    setSaving(true)
    try {
      if (editing) await apiPut(`/api/admin/user-groups/${editing.id}`, form)
      else await apiPost('/api/admin/user-groups', form)
      appToast.success('保存成功')
      setFormOpen(false)
      await load()
    } catch (err: any) {
      appToast.error(err?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(g: any) {
    try {
      await apiDelete(`/api/admin/user-groups/${g.id}`)
      appToast.success('已删除')
      await load()
    } catch (err: any) {
      if (err?.status !== 409) {
        appToast.error(err?.message || '删除失败')
        return
      }
      setForceDelete({ group: g, reason: err.message })
    }
  }

  async function executeForceDelete() {
    if (!forceDelete) return
    setForcing(true)
    try {
      await apiDelete(`/api/admin/user-groups/${forceDelete.group.id}?force=1`)
      appToast.success('已删除')
      setForceDelete(null)
      await load()
    } catch (err: any) {
      appToast.error(err?.message || '强制删除失败')
    } finally {
      setForcing(false)
    }
  }

  function mergeCandidates(list: any[]) {
    setCandidates((prev) => {
      const byID = new Map<number, any>(prev.map((u) => [u.id, u]))
      for (const u of list) byID.set(u.id, u)
      return [...byID.values()]
    })
  }

  async function openMembers(g: any) {
    setMembersGroup(g)
    setMemberIDs([])
    setCandidates([])
    setUserSearch('')
    setMembersOpen(true)
    try {
      const [recent, members] = await Promise.all([
        apiList('/api/admin/users'),
        apiList(`/api/admin/user-groups/${g.id}/members`),
      ])
      mergeCandidates(members)
      mergeCandidates(recent)
      setMemberIDs(members.map((u: any) => u.id))
    } catch (err: any) {
      appToast.error(err?.message || '读取成员失败')
    }
  }

  async function handleSearchUsers(q: string) {
    setUserSearch(q)
    const trimmed = q.trim()
    if (!trimmed) return
    const seq = ++searchSeqRef.current
    setSearching(true)
    try {
      const found = await apiList(`/api/admin/users?q=${encodeURIComponent(trimmed)}`)
      if (seq === searchSeqRef.current) mergeCandidates(found)
    } catch {
    } finally {
      if (seq === searchSeqRef.current) setSearching(false)
    }
  }

  async function handleSaveMembers() {
    if (!membersGroup) return
    setSaving(true)
    try {
      const members = await apiPut<any[]>(`/api/admin/user-groups/${membersGroup.id}/members`, {
        user_ids: memberIDs,
      })
      appToast.success(`已保存，共 ${members?.length ?? 0} 位成员`)
      setMembersOpen(false)
      await load()
    } catch (err: any) {
      appToast.error(err?.message || '保存成员失败')
    } finally {
      setSaving(false)
    }
  }

  const visibleCandidates = candidates.filter((u) => {
    const q = userSearch.trim().toLowerCase()
    if (!q) return true
    return (
      (u.username || '').toLowerCase().includes(q) ||
      (u.email || '').toLowerCase().includes(q) ||
      String(u.id).includes(q)
    )
  })

  const totalMemberships = groups.reduce((sum, g) => sum + (g.members || 0), 0)
  const exclusivePkgCount = packages.filter((p) => p.user_group_ids?.length).length

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">用户组</h1>
          <p className="mt-1 text-xs text-muted">购买权限、专属套餐与成员关系管理</p>
        </div>
        <Button size="sm" variant="primary" onPress={() => openForm()}>
          <Plus className="h-3.5 w-3.5" />
          创建用户组
        </Button>
      </div>

      <div className="rounded-2xl border border-separator bg-surface-secondary/50 px-4 py-3 text-xs leading-relaxed text-muted">
        用户组决定<strong className="text-foreground">谁能购买某个套餐</strong>
        。把用户加进组，再到「套餐管理」里给套餐勾选可购买的用户组，该套餐就只对组内成员可见、可买。未绑定任何用户组的套餐对所有人开放。
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <BentoMetricCard label="全部用户组" value={String(groups.length)} />
        <BentoMetricCard label="成员关系总数" value={String(totalMemberships)} />
        <BentoMetricCard label="专属套餐" value={String(exclusivePkgCount)} />
      </div>

      {loading ? (
        <div className="flex justify-center py-14">
          <Spinner />
        </div>
      ) : groups.length ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {groups.map((g) => (
            <Card
              key={g.id}
              className="flex flex-col rounded-[20px] border border-border bg-surface p-4 shadow-surface"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-foreground">{g.name}</h3>
                <Chip size="sm" variant="soft" color="accent">
                  {g.members || 0} 人
                </Chip>
              </div>

              {g.description ? <p className="mt-2 text-xs text-muted">{g.description}</p> : null}

              <div className="mt-2 text-xs text-muted">
                专属套餐：<strong className="text-foreground">{packageNames(g.id) || '—'}</strong>
              </div>

              <div className="mt-auto flex items-center gap-1.5 border-t border-separator pt-3">
                <Button size="sm" variant="secondary" className="h-7 px-2.5 text-xs" onPress={() => void openMembers(g)}>
                  <Users className="h-3 w-3" />
                  管理成员
                </Button>
                <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onPress={() => openForm(g)}>
                  <Pencil className="h-3 w-3" />
                  编辑
                </Button>
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  className="ml-auto h-7 w-7 min-w-7 text-danger"
                  aria-label="删除"
                  onPress={() => void handleDelete(g)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-surface py-12 text-center text-xs text-muted shadow-surface">
          暂无用户组
        </div>
      )}

      {/* Create / Edit Modal */}
      <Modal isOpen={formOpen} onOpenChange={(v) => !saving && setFormOpen(v)}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="sm" placement="center">
            <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="pb-2">
                <Modal.Heading className="text-base font-semibold text-foreground">
                  {editing ? '编辑用户组' : '创建用户组'}
                </Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 py-2 text-xs">
                <div>
                  <label className="mb-1 block font-medium text-muted">名称</label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="如：内测组 / 亲友组"
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">描述</label>
                  <input
                    type="text"
                    value={form.description}
                    onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                    placeholder="备注用途（可留空）"
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">排序</label>
                  <input
                    type="number"
                    value={form.sort_order}
                    onChange={(e) => setForm((f) => ({ ...f, sort_order: Number(e.target.value) || 0 }))}
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                  />
                </div>
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2 pt-3">
                <Button size="sm" variant="secondary" isDisabled={saving} onPress={() => setFormOpen(false)}>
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

      {/* Manage Members Modal */}
      <Modal isOpen={membersOpen} onOpenChange={(v) => !saving && setMembersOpen(v)}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="md" placement="center">
            <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="pb-2">
                <Modal.Heading className="text-base font-semibold text-foreground">
                  「{membersGroup?.name}」的成员
                </Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 py-2 text-xs">
                <p className="leading-relaxed text-muted">
                  勾选后即加入该组，取消勾选即移出。移出后该用户不能再购买/续费本组专属套餐，但
                  <strong className="text-foreground">已购买的套餐继续有效到期</strong>。
                </p>

                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => void handleSearchUsers(e.target.value)}
                    placeholder="搜索用户名 / 邮箱（默认加载最近 200 位用户）"
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background pr-3 pl-8 text-xs text-field-foreground outline-none focus:border-accent"
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] text-muted">
                  <span>已选 {memberIDs.length} 位成员</span>
                  {searching ? <span>搜索中...</span> : null}
                </div>

                <div className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-separator bg-surface-secondary/50 p-2">
                  {visibleCandidates.length ? (
                    visibleCandidates.map((u) => {
                      const checked = memberIDs.includes(u.id)
                      return (
                        <label
                          key={u.id}
                          className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 hover:bg-surface"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setMemberIDs((prev) =>
                                  e.target.checked
                                    ? Array.from(new Set([...prev, u.id]))
                                    : prev.filter((id) => id !== u.id),
                                )
                              }
                              className="h-3.5 w-3.5 rounded border-field-border accent-[var(--accent)]"
                            />
                            <span className="truncate font-medium text-foreground">{u.username}</span>
                            {u.email ? <span className="truncate text-muted">({u.email})</span> : null}
                          </div>
                          <span className="shrink-0 font-mono text-[11px] text-muted">#{u.id}</span>
                        </label>
                      )
                    })
                  ) : (
                    <div className="py-6 text-center text-muted">暂无匹配用户</div>
                  )}
                </div>
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2 pt-3">
                <Button size="sm" variant="secondary" isDisabled={saving} onPress={() => setMembersOpen(false)}>
                  取消
                </Button>
                <Button size="sm" variant="primary" isPending={saving} onPress={() => void handleSaveMembers()}>
                  保存成员
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      <ConfirmModal
        open={forceDelete !== null}
        onOpenChange={(v) => !v && setForceDelete(null)}
        title="确认删除用户组？"
        description={forceDelete?.reason || ''}
        confirmText="仍然删除"
        tone="danger"
        loading={forcing}
        onConfirm={executeForceDelete}
      />
    </div>
  )
}
