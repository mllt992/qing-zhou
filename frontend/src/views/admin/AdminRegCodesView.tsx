/**
 * [INPUT]: depends on react, Button/Card/Chip/Spinner from @heroui/react, PaginationBar, BentoMetricCard/SectionCard, apiList/apiPost/apiPut/apiDelete, fmtDateTime, copyText, appToast
 * [OUTPUT]: exports AdminRegCodesView (/admin/reg-codes) invite registration code manager
 * [POS]: admin registration invite batch generation, user-group auto-assignment, redemption log cards, and enable/delete actions
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Card, Chip, Spinner } from '@heroui/react'
import { Copy, Search, TicketPlus, Trash2 } from 'lucide-react'
import { apiDelete, apiList, apiPost, apiPut } from '@/api/client'
import { PaginationBar } from '@/components/PaginationBar'
import { BentoMetricCard, SectionCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { copyText } from '@/utils/clipboard'
import { fmtDateTime } from '@/utils/format'

function regStatusMeta(r: any): { label: string; color: 'success' | 'warning' | 'default' } {
  if (!r.enabled) return { label: '已禁用', color: 'default' }
  if (r.max_uses > 0 && (r.used || 0) >= r.max_uses) return { label: '已用尽', color: 'warning' }
  return { label: '可用', color: 'success' }
}

export function AdminRegCodesView() {
  const [codes, setCodes] = useState<any[]>([])
  const [userGroups, setUserGroups] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [generating, setGenerating] = useState(false)

  const [genCount, setGenCount] = useState(10)
  const [genMaxUses, setGenMaxUses] = useState(1)
  const [genNote, setGenNote] = useState('')
  const [genGroupIDs, setGenGroupIDs] = useState<number[]>([])
  const [generatedCodes, setGeneratedCodes] = useState<string[]>([])

  const [statusFilter, setStatusFilter] = useState<'all' | 'available' | 'exhausted' | 'disabled'>('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(24)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [cs, gs] = await Promise.all([
        apiList('/api/admin/reg-codes'),
        apiList('/api/admin/user-groups').catch(() => []),
      ])
      setCodes(cs)
      setUserGroups(gs)
    } catch {
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    setPage(1)
  }, [statusFilter, search, pageSize])

  function groupNames(ids?: number[]): string {
    return (ids || [])
      .map((id) => userGroups.find((g) => g.id === id)?.name)
      .filter(Boolean)
      .join('、')
  }

  const filteredCodes = useMemo(() => {
    const q = search.trim().toLowerCase()
    return codes.filter((r) => {
      if (statusFilter === 'available' && !(r.enabled && (!r.max_uses || (r.used || 0) < r.max_uses))) return false
      if (statusFilter === 'exhausted' && !(r.enabled && r.max_uses > 0 && (r.used || 0) >= r.max_uses)) return false
      if (statusFilter === 'disabled' && r.enabled) return false
      if (q) {
        const hit =
          (r.code || '').toLowerCase().includes(q) ||
          (r.note || '').toLowerCase().includes(q) ||
          (r.uses || []).some((u: any) => (u.username || u.email || '').toLowerCase().includes(q))
        if (!hit) return false
      }
      return true
    })
  }, [codes, statusFilter, search])

  const pagedCodes = useMemo(() => {
    const start = (page - 1) * pageSize
    return filteredCodes.slice(start, start + pageSize)
  }, [filteredCodes, page, pageSize])

  async function handleGenerate() {
    setGenerating(true)
    try {
      const data = await apiPost<any>('/api/admin/reg-codes/generate', {
        count: genCount,
        max_uses: genMaxUses,
        note: genNote,
        group_ids: genGroupIDs,
      })
      const newCodes = data?.codes || []
      setGeneratedCodes(newCodes)
      appToast.success(`已生成 ${newCodes.length} 个注册码`)
      await load()
    } catch (err: any) {
      appToast.error(err?.message || '生成失败')
    } finally {
      setGenerating(false)
    }
  }

  async function copyCode(text: string, all = false) {
    if (await copyText(text)) appToast.success(all ? '已复制全部' : '已复制')
    else appToast.error('复制失败，请手动复制')
  }

  async function toggleEnabled(r: any) {
    const next = !r.enabled
    try {
      await apiPut(`/api/admin/reg-codes/${r.id}`, { enabled: next })
      setCodes((prev) => prev.map((c) => (c.id === r.id ? { ...c, enabled: next } : c)))
      appToast.success(next ? '已启用' : '已禁用')
    } catch (err: any) {
      appToast.error(err?.message || '操作失败')
    }
  }

  async function handleDelete(id: number) {
    try {
      await apiDelete(`/api/admin/reg-codes/${id}`)
      appToast.success('已删除')
      await load()
    } catch (err: any) {
      appToast.error(err?.message || '删除失败')
    }
  }

  const availableCount = codes.filter((c) => c.enabled && (!c.max_uses || (c.used || 0) < c.max_uses)).length
  const totalUses = codes.reduce((sum, c) => sum + (c.used || 0), 0)
  const groupedCount = codes.filter((c) => c.group_ids?.length).length

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">注册码管理</h1>
        <p className="mt-1 text-xs text-muted">批量生成、使用次数、用户组自动归属与完整核销记录</p>
      </div>

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <BentoMetricCard label="全部注册码" value={String(codes.length)} />
        <BentoMetricCard label="当前可用" value={String(availableCount)} badgeTone="success" badge="可注册" />
        <BentoMetricCard label="累计核销次数" value={String(totalUses)} />
        <BentoMetricCard label="关联用户组" value={String(groupedCount)} />
      </div>

      <SectionCard
        title={
          <span className="inline-flex items-center gap-2">
            <TicketPlus className="h-4 w-4 text-accent" />
            批量生成注册码
          </span>
        }
      >
        <div className="grid grid-cols-1 items-end gap-3 text-xs sm:grid-cols-2 lg:grid-cols-[120px_180px_1fr_auto]">
          <div>
            <label className="mb-1 block font-medium text-muted">生成数量</label>
            <input
              type="number"
              min={1}
              max={100}
              value={genCount}
              onChange={(e) => setGenCount(Number(e.target.value) || 1)}
              className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">最大使用次数（0 = 不限）</label>
            <input
              type="number"
              min={0}
              value={genMaxUses}
              onChange={(e) => setGenMaxUses(Math.max(0, Number(e.target.value) || 0))}
              className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">批次备注（可选）</label>
            <input
              type="text"
              value={genNote}
              onChange={(e) => setGenNote(e.target.value)}
              placeholder="如：亲友邀请 / 社群活动"
              className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
            />
          </div>
          <Button size="sm" variant="primary" className="h-9" isPending={generating} onPress={() => void handleGenerate()}>
            立即生成
          </Button>
        </div>

        {userGroups.length ? (
          <div className="mt-3">
            <div className="mb-1.5 text-xs font-medium text-muted">注册后自动加入用户组（可选）</div>
            <div className="flex flex-wrap gap-1.5">
              {userGroups.map((ug) => {
                const active = genGroupIDs.includes(ug.id)
                return (
                  <button
                    key={ug.id}
                    type="button"
                    onClick={() =>
                      setGenGroupIDs((prev) =>
                        prev.includes(ug.id) ? prev.filter((id) => id !== ug.id) : [...prev, ug.id],
                      )
                    }
                    className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? 'border-accent bg-accent/15 text-accent'
                        : 'border-border bg-surface-secondary text-muted hover:text-foreground'
                    }`}
                  >
                    {ug.name}
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}

        {genGroupIDs.length ? (
          <p className="mt-2 text-[11px] text-muted">
            用这批注册码注册的用户将自动加入「<strong className="text-foreground">{groupNames(genGroupIDs)}</strong>
            」，从而可以购买对应用户组的专属套餐。
          </p>
        ) : null}

        {generatedCodes.length ? (
          <div className="mt-4 rounded-2xl border border-border bg-surface-secondary/70 p-3.5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">✅ 已生成 {generatedCodes.length} 个注册码</span>
              <Button size="sm" variant="primary" className="h-7 px-2.5 text-xs" onPress={() => void copyCode(generatedCodes.join('\n'), true)}>
                <Copy className="h-3 w-3" />
                复制全部
              </Button>
            </div>
            <pre className="max-h-40 overflow-y-auto font-mono text-xs break-all whitespace-pre-wrap text-muted">
              {generatedCodes.join('\n')}
            </pre>
          </div>
        ) : null}
      </SectionCard>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="inline-flex rounded-xl border border-border bg-surface-secondary/70 p-0.5">
          {(
            [
              { id: 'all', label: `全部 (${codes.length})` },
              { id: 'available', label: '可用' },
              { id: 'exhausted', label: '已用尽' },
              { id: 'disabled', label: '已禁用' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                statusFilter === f.id
                  ? 'bg-segment text-segment-foreground shadow-xs'
                  : 'text-muted hover:text-foreground'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="relative ml-auto">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索注册码、备注或核销用户"
            className="h-8 w-52 rounded-xl border border-field-border bg-field-background pr-2.5 pl-8 text-xs text-field-foreground outline-none focus:border-accent"
          />
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-14">
          <Spinner />
        </div>
      ) : filteredCodes.length ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {pagedCodes.map((r) => {
              const st = regStatusMeta(r)
              return (
                <Card
                  key={r.id}
                  className="flex flex-col rounded-[20px] border border-border bg-surface p-4 shadow-surface"
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      title="点击复制"
                      onClick={() => void copyCode(r.code)}
                      className="cursor-pointer rounded-lg bg-accent/15 px-2.5 py-1 font-mono text-xs font-bold text-accent transition-colors hover:bg-accent/25"
                    >
                      {r.code}
                    </button>
                    <Chip size="sm" variant="soft" color={st.color}>
                      {st.label}
                    </Chip>
                  </div>

                  <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                    <span>
                      核销进度 <strong className="text-foreground tabular-nums">{r.used || 0} / {r.max_uses || '∞'}</strong>
                    </span>
                    <span className="tabular-nums">创建于 {fmtDateTime(r.created_at)}</span>
                  </div>

                  {r.note ? <p className="mt-1.5 text-xs text-foreground">{r.note}</p> : null}

                  {r.group_ids?.length ? (
                    <div className="mt-1.5 text-xs text-muted">
                      归属用户组：<strong className="text-foreground">{groupNames(r.group_ids)}</strong>
                    </div>
                  ) : null}

                  {r.uses?.length ? (
                    <div className="mt-2.5 space-y-1 rounded-xl border border-separator bg-surface-secondary/60 px-3 py-2 text-[11px]">
                      <div className="font-semibold text-muted">核销记录（{r.uses.length}）</div>
                      {r.uses.slice(0, 5).map((u: any, i: number) => (
                        <div key={i} className="flex justify-between gap-2 text-foreground">
                          <span className="truncate font-medium">{u.username || u.email || `#${u.user_id}`}</span>
                          <span className="shrink-0 text-muted tabular-nums">{fmtDateTime(u.used_at)}</span>
                        </div>
                      ))}
                      {r.uses.length > 5 ? <div className="text-muted">等共 {r.uses.length} 人使用</div> : null}
                    </div>
                  ) : null}

                  <div className="mt-auto flex items-center gap-1.5 border-t border-separator pt-3">
                    <Button size="sm" variant="secondary" className="h-7 px-2.5 text-xs" onPress={() => void copyCode(r.code)}>
                      复制
                    </Button>
                    <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onPress={() => void toggleEnabled(r)}>
                      {r.enabled ? '禁用' : '启用'}
                    </Button>
                    <Button
                      isIconOnly
                      size="sm"
                      variant="ghost"
                      className="ml-auto h-7 w-7 min-w-7 text-danger"
                      aria-label="删除"
                      onPress={() => void handleDelete(r.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </Card>
              )
            })}
          </div>

          {filteredCodes.length > pageSize ? (
            <PaginationBar
              total={filteredCodes.length}
              page={page}
              pageSize={pageSize}
              pageSizes={[12, 24, 48, 96]}
              unit="个"
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
            />
          ) : null}
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-surface py-12 text-center text-xs text-muted shadow-surface">
          {codes.length ? '没有匹配的注册码' : '暂无注册码'}
        </div>
      )}
    </div>
  )
}
