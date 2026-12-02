/**
 * [INPUT]: depends on react, @heroui/react Button/Input/Modal/SearchField/Switch/TextArea, lucide-react
 * [OUTPUT]: exports NodeEditModal, ReuseEntryModal, NodeImportModal, NodeGroupModal, NodeSourceModal
 * [POS]: modular modal/drawer collection backing AdminNodesView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useState } from 'react'
import { Button, Input, Modal, SearchField, Switch, TextArea } from '@heroui/react'
import { ArrowRight } from 'lucide-react'

export interface ReuseEntry {
  tag: string
  protocol: string
  port: number
  serverLabel: string
  serverName: string
  groupIDs: number[]
  sourceGroups: string[]
  hasUngrouped: boolean
  count: number
}

export function ReuseEntryModal({
  open,
  onOpenChange,
  targetName,
  targetGroupId,
  catalog,
  onPick,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  targetName: string
  targetGroupId: number | null
  catalog: ReuseEntry[]
  onPick: (entry: ReuseEntry) => void
}) {
  const [search, setSearch] = useState('')
  const isInTarget = (e: ReuseEntry) => (targetGroupId ? e.groupIDs.includes(targetGroupId) : e.hasUngrouped)
  const q = search.trim().toLowerCase()
  const list = catalog
    .filter(
      (e) =>
        !q ||
        [e.serverLabel, e.serverName, e.protocol, e.port, e.tag, ...e.sourceGroups]
          .join(' ')
          .toLowerCase()
          .includes(q),
    )
    .sort((a, b) => Number(isInTarget(b)) - Number(isInTarget(a)) || a.serverLabel.localeCompare(b.serverLabel, 'zh-CN'))

  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="md" placement="center">
          <Modal.Dialog className="max-h-[85vh] overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="border-b border-separator pb-3">
              <Modal.Heading className="text-base font-semibold">复用物理入口 · {targetName}</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="space-y-3 overflow-y-auto py-4 text-xs">
              <div className="rounded-xl bg-surface-secondary/60 px-3 py-2 text-muted">
                目标分组：<strong className="text-foreground">{targetName}</strong>。新线路只复用入口地址、端口、TLS 与协议，固定落地在下一步设置。
              </div>
              <SearchField aria-label="搜索可复用入口" value={search} onChange={setSearch} fullWidth>
                <Input placeholder="搜索地区、机器、协议、端口、Tag..." />
              </SearchField>
              {list.length === 0 ? (
                <div className="py-8 text-center text-muted">没有匹配的可复用入口</div>
              ) : (
                <div className="space-y-2">
                  {list.map((entry) => (
                    <button
                      key={entry.tag}
                      type="button"
                      onClick={() => onPick(entry)}
                      className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-border bg-surface-secondary/40 px-3.5 py-2.5 text-left transition-colors hover:border-accent/50"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="text-sm text-foreground">{entry.serverLabel}</strong>
                          <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-semibold text-accent">
                            {entry.protocol} :{entry.port}
                          </span>
                          {isInTarget(entry) ? (
                            <span className="rounded-full bg-success/15 px-2 py-0.5 text-[10px] font-semibold text-success">
                              当前分组
                            </span>
                          ) : null}
                        </div>
                        <div className="truncate text-muted">
                          {entry.serverName} · <code className="font-mono">{entry.tag}</code>
                        </div>
                        <div className="text-[11px] text-muted">
                          来源：{entry.sourceGroups.join('、') || '未分组'} · 已复用 {entry.count} 条
                        </div>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-accent">
                        选择
                        <ArrowRight className="h-3.5 w-3.5" />
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}

export function NodeEditModal({
  open,
  onOpenChange,
  editing,
  form,
  setForm,
  inbounds,
  groups,
  landingGroups,
  nodeHasV6,
  saving,
  onSave,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  editing: boolean
  form: any
  setForm: (f: any) => void
  inbounds: any[]
  groups: any[]
  landingGroups: { serverName: string; items: any[] }[]
  nodeHasV6: boolean
  saving: boolean
  onSave: () => void
}) {
  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="md" placement="center">
          <Modal.Dialog className="max-h-[88vh] overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="border-b border-separator pb-3">
              <Modal.Heading className="text-base font-semibold">{editing ? '编辑节点' : '添加节点'}</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="space-y-3 overflow-y-auto py-4 text-xs">
              <div>
                <label className="mb-1 block font-medium text-muted">名称 *</label>
                <Input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder={form.type === 'external' && !editing ? '留空则从分享链接读取' : '节点名称'}
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-muted">订阅备注（可选，优先作为客户端展示名）</label>
                <Input value={form.remark} onChange={(e) => setForm({ ...form, remark: e.target.value })} />
              </div>
              <div className="flex gap-4">
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="radio"
                    checked={form.type === 'self_built'}
                    onChange={() => setForm({ ...form, type: 'self_built' })}
                  />
                  <span>自建</span>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="radio"
                    checked={form.type === 'external'}
                    onChange={() => setForm({ ...form, type: 'external' })}
                  />
                  <span>外部</span>
                </label>
              </div>
              {form.type === 'self_built' ? (
                <>
                  <div>
                    <label className="mb-1 block font-medium text-muted">绑定入站 Tag</label>
                    <select
                      value={form.inbound_tag}
                      onChange={(e) => setForm({ ...form, inbound_tag: e.target.value })}
                      className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                    >
                      <option value="">选择入站…</option>
                      {inbounds.map((i) => (
                        <option key={i.id} value={i.tag}>
                          {i.tag} ({i.type}:{i.listen_port})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-muted">固定落地（认证分流复用入口）</label>
                    <select
                      value={form.route_upstream_inbound_id}
                      onChange={(e) => setForm({ ...form, route_upstream_inbound_id: Number(e.target.value) })}
                      className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                    >
                      <option value={0}>沿用入站原有链路（兼容模式）</option>
                      {landingGroups.map((lg) => (
                        <optgroup key={lg.serverName} label={`${lg.serverName} · ${lg.items.length} 个入站`}>
                          {lg.items.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.tag} · {String(i.type || '').toUpperCase()} @ {lg.serverName}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    {form.route_upstream_broken ? (
                      <div className="mt-1.5 rounded-lg border border-warning/35 bg-warning/10 p-2 text-warning">
                        原固定落地已被删除，本逻辑线路已停用认证，请重新选落地或改为沿用入站链路。
                      </div>
                    ) : null}
                  </div>
                </>
              ) : (
                <div>
                  <label className="mb-1 block font-medium text-muted">分享链接</label>
                  <TextArea
                    rows={3}
                    value={form.share_link}
                    onChange={(e) => setForm({ ...form, share_link: e.target.value })}
                    placeholder="vless://... 或 ss://..."
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block font-medium text-muted">所属分组</label>
                <div className="flex flex-wrap gap-1.5">
                  {groups.map((g) => (
                    <label
                      key={g.id}
                      className="flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 py-1"
                    >
                      <input
                        type="checkbox"
                        checked={form.group_ids.includes(g.id)}
                        onChange={() =>
                          setForm({
                            ...form,
                            group_ids: form.group_ids.includes(g.id)
                              ? form.group_ids.filter((id: number) => id !== g.id)
                              : [...form.group_ids, g.id],
                          })
                        }
                      />
                      <span>{g.name}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-2 border-t border-separator pt-2">
                <div className="flex items-center justify-between">
                  <span>启用节点</span>
                  <Switch
                    isSelected={Boolean(form.enabled)}
                    onChange={(v) => setForm({ ...form, enabled: v })}
                    aria-label="启用节点"
                  />
                </div>
                {form.type === 'self_built' ? (
                  <>
                    <div className="flex items-center justify-between">
                      <span>输出 IPv4 节点</span>
                      <Switch
                        isSelected={Boolean(form.output_v4)}
                        onChange={(v) => setForm({ ...form, output_v4: v })}
                        aria-label="输出 IPv4"
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span>输出 IPv6 节点 {!nodeHasV6 ? '（当前机器无 v6 地址）' : ''}</span>
                      <Switch
                        isSelected={Boolean(form.output_v6)}
                        onChange={(v) => setForm({ ...form, output_v6: v })}
                        aria-label="输出 IPv6"
                      />
                    </div>
                  </>
                ) : null}
              </div>
            </Modal.Body>
            <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
              <Button size="sm" variant="secondary" onPress={() => onOpenChange(false)}>
                取消
              </Button>
              <Button size="sm" variant="primary" isPending={saving} onPress={onSave}>
                保存
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}

export function NodeImportModal({
  open,
  onOpenChange,
  links,
  setLinks,
  groupIds,
  setGroupIds,
  groups,
  saving,
  onImport,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  links: string
  setLinks: (v: string) => void
  groupIds: number[]
  setGroupIds: (ids: number[]) => void
  groups: any[]
  saving: boolean
  onImport: () => void
}) {
  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="md" placement="center">
          <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="border-b border-separator pb-3">
              <Modal.Heading className="text-base font-semibold">批量导入外部节点</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="space-y-3 py-4 text-xs">
              <div>
                <label className="mb-1 block font-medium text-muted">分享链接（每行一条或 base64 订阅内容）</label>
                <TextArea rows={7} value={links} onChange={(e) => setLinks(e.target.value)} />
              </div>
              <div>
                <label className="mb-1 block font-medium text-muted">归属分组</label>
                <div className="flex flex-wrap gap-1.5">
                  {groups.map((g) => (
                    <label
                      key={g.id}
                      className="flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 py-1"
                    >
                      <input
                        type="checkbox"
                        checked={groupIds.includes(g.id)}
                        onChange={() =>
                          setGroupIds(
                            groupIds.includes(g.id) ? groupIds.filter((id) => id !== g.id) : [...groupIds, g.id],
                          )
                        }
                      />
                      <span>{g.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            </Modal.Body>
            <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
              <Button size="sm" variant="secondary" onPress={() => onOpenChange(false)}>
                取消
              </Button>
              <Button size="sm" variant="primary" isPending={saving} onPress={onImport}>
                导入
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}

export function NodeGroupModal({
  open,
  onOpenChange,
  editing,
  form,
  setForm,
  saving,
  onSave,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  editing: boolean
  form: { name: string; description: string; is_ai: boolean; sort_order: number }
  setForm: (f: { name: string; description: string; is_ai: boolean; sort_order: number }) => void
  saving: boolean
  onSave: () => void
}) {
  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="sm" placement="center">
          <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="border-b border-separator pb-3">
              <Modal.Heading className="text-base font-semibold">{editing ? '编辑分组' : '添加分组'}</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="space-y-3 py-4 text-xs">
              <div>
                <label className="mb-1 block font-medium text-muted">分组名称 *</label>
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div>
                <label className="mb-1 block font-medium text-muted">描述</label>
                <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
              <div className="flex items-center justify-between">
                <span>设为 AI 专用路由分组</span>
                <Switch isSelected={form.is_ai} onChange={(v) => setForm({ ...form, is_ai: v })} aria-label="AI 路由" />
              </div>
              <div>
                <label className="mb-1 block font-medium text-muted">排序序号</label>
                <Input
                  type="number"
                  min={0}
                  value={String(form.sort_order)}
                  onChange={(e) => setForm({ ...form, sort_order: Math.max(0, Number(e.target.value) || 0) })}
                />
              </div>
            </Modal.Body>
            <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
              <Button size="sm" variant="secondary" onPress={() => onOpenChange(false)}>
                取消
              </Button>
              <Button size="sm" variant="primary" isPending={saving} onPress={onSave}>
                保存
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}

export function NodeSourceModal({
  open,
  onOpenChange,
  editing,
  form,
  setForm,
  groups,
  saving,
  onSave,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  editing: boolean
  form: { name: string; url: string; group_ids: number[]; enabled: boolean }
  setForm: (f: { name: string; url: string; group_ids: number[]; enabled: boolean }) => void
  groups: any[]
  saving: boolean
  onSave: () => void
}) {
  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="sm" placement="center">
          <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="border-b border-separator pb-3">
              <Modal.Heading className="text-base font-semibold">{editing ? '编辑订阅源' : '添加订阅源'}</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="space-y-3 py-4 text-xs">
              <div>
                <label className="mb-1 block font-medium text-muted">名称 *</label>
                <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div>
                <label className="mb-1 block font-medium text-muted">订阅地址 URL *</label>
                <Input
                  value={form.url}
                  onChange={(e) => setForm({ ...form, url: e.target.value })}
                  placeholder="https://..."
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-muted">归属分组</label>
                <div className="flex flex-wrap gap-1.5">
                  {groups.map((g) => (
                    <label
                      key={g.id}
                      className="flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 py-1"
                    >
                      <input
                        type="checkbox"
                        checked={form.group_ids.includes(g.id)}
                        onChange={() =>
                          setForm({
                            ...form,
                            group_ids: form.group_ids.includes(g.id)
                              ? form.group_ids.filter((id) => id !== g.id)
                              : [...form.group_ids, g.id],
                          })
                        }
                      />
                      <span>{g.name}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span>启用定时拉取</span>
                <Switch isSelected={form.enabled} onChange={(v) => setForm({ ...form, enabled: v })} aria-label="启用" />
              </div>
            </Modal.Body>
            <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
              <Button size="sm" variant="secondary" onPress={() => onOpenChange(false)}>
                取消
              </Button>
              <Button size="sm" variant="primary" isPending={saving} onPress={onSave}>
                保存
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}
