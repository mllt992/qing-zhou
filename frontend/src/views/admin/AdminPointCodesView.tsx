/**
 * [INPUT]: depends on react, Button/Chip/Spinner from @heroui/react, ConfirmModal, PaginationBar, BentoMetricCard/SectionCard, apiList/apiPost, fmtDateTime, copyText, appToast
 * [OUTPUT]: exports AdminPointCodesView (/admin/point-codes) voucher generation, audit table, and batch disable view
 * [POS]: admin one-time point voucher generator, ledger filter, pagination, and batch deactivation
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Chip, Spinner } from '@heroui/react'
import { Copy, KeyRound, RefreshCw, Search } from 'lucide-react'
import { apiList, apiPost } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { PaginationBar } from '@/components/PaginationBar'
import { BentoMetricCard, SectionCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { copyText } from '@/utils/clipboard'
import { fmtDateTime } from '@/utils/format'

interface PointCode {
  id: number
  hint: string
  points: number
  note: string
  status: string
  expires_at: number
  redeemed_username: string
  redeemed_by: number
  redeemed_at: number
}

const STATUSES = [
  { label: '全部状态', value: 'all' },
  { label: '未使用', value: 'unused' },
  { label: '已使用', value: 'used' },
  { label: '已过期', value: 'expired' },
  { label: '已停用', value: 'disabled' },
]

function statusChipColor(st: string): 'success' | 'accent' | 'warning' | 'danger' | 'default' {
  if (st === 'unused') return 'success'
  if (st === 'used') return 'accent'
  if (st === 'expired') return 'warning'
  if (st === 'disabled') return 'danger'
  return 'default'
}

export function AdminPointCodesView() {
  const [codes, setCodes] = useState<PointCode[]>([])
  const [generated, setGenerated] = useState<string[]>([])
  const [selected, setSelected] = useState<Set<number>>(new Set())

  const [points, setPoints] = useState(100)
  const [count, setCount] = useState(10)
  const [days, setDays] = useState(30)
  const [note, setNote] = useState('')
  const [status, setStatus] = useState('all')
  const [search, setSearch] = useState('')

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [loading, setLoading] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [disabling, setDisabling] = useState(false)
  const [confirmDisable, setConfirmDisable] = useState(false)
  const [hasMore, setHasMore] = useState(false)

  const loadSeqRef = useRef(0)

  const load = useCallback(
    async (more = false, statusOverride?: string) => {
      const seq = ++loadSeqRef.current
      const targetStatus = statusOverride ?? status
      const before = more ? codes[codes.length - 1]?.id || 0 : 0
      setLoading(true)
      try {
        const data = await apiList<PointCode>(
          `/api/admin/point-codes?status=${encodeURIComponent(targetStatus)}&before=${before}`,
        )
        if (seq !== loadSeqRef.current) return
        setCodes((prev) => (more ? [...prev, ...data] : data))
        setHasMore(data.length === 100)
        if (!more) {
          setSelected(new Set())
          setPage(1)
        }
      } catch (err: any) {
        if (seq === loadSeqRef.current) appToast.error(err?.message || '读取失败')
      } finally {
        if (seq === loadSeqRef.current) setLoading(false)
      }
    },
    [codes, status],
  )

  useEffect(() => {
    void load(false, 'all')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    setPage(1)
  }, [search, pageSize])

  const filteredCodes = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return codes
    return codes.filter(
      (c) =>
        (c.hint || '').toLowerCase().includes(q) ||
        (c.note || '').toLowerCase().includes(q) ||
        (c.redeemed_username || '').toLowerCase().includes(q),
    )
  }, [codes, search])

  const pagedCodes = useMemo(() => {
    const start = (page - 1) * pageSize
    return filteredCodes.slice(start, start + pageSize)
  }, [filteredCodes, page, pageSize])

  const unusedOnPage = useMemo(() => pagedCodes.filter((c) => c.status === 'unused'), [pagedCodes])
  const allUnusedPageSelected =
    unusedOnPage.length > 0 && unusedOnPage.every((c) => selected.has(c.id))

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault()
    if (generating) return
    if (!points || !count || !days) {
      appToast.warning('请填写面额、张数和有效期')
      return
    }
    setGenerating(true)
    try {
      const result = await apiPost<{ codes: { code: string }[] }>('/api/admin/point-codes/generate', {
        points,
        count,
        days,
        note,
      })
      const list = (result?.codes || []).map((c) => c.code)
      setGenerated(list)
      appToast.success(`已生成 ${list.length} 张，请立即保存`)
      await load(false)
    } catch (err: any) {
      appToast.error(err?.message || '生成失败')
    } finally {
      setGenerating(false)
    }
  }

  async function copyGenerated() {
    if (await copyText(generated.join('\n'))) appToast.success('已复制')
    else appToast.error('复制失败，请手动选中复制')
  }

  async function executeDisable() {
    if (disabling) return
    const ids = [...selected]
    setDisabling(true)
    try {
      await apiPost('/api/admin/point-codes/disable', { ids })
      appToast.success('已停用')
      setConfirmDisable(false)
      await load(false)
    } catch (err: any) {
      appToast.error(err?.message || '停用失败')
    } finally {
      setDisabling(false)
    }
  }

  const unusedCount = codes.filter((c) => c.status === 'unused').length
  const usedCount = codes.filter((c) => c.status === 'used').length
  const invalidCount = codes.filter((c) => c.status === 'expired' || c.status === 'disabled').length

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-foreground">积分兑换码</h1>
        <p className="mt-1 text-xs text-muted">
          一次性兑换、批量停用与到账审计。完整兑换码仅在生成时显示一次，请立即保存
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <BentoMetricCard label="当前已加载兑换码" value={String(codes.length)} />
        <BentoMetricCard label="未使用（可兑换）" value={String(unusedCount)} badgeTone="success" badge="可兑换" />
        <BentoMetricCard label="已核销兑换" value={String(usedCount)} />
        <BentoMetricCard label="已过期 / 已停用" value={String(invalidCount)} badgeTone="warning" badge="失效" />
      </div>

      <SectionCard
        title={
          <span className="inline-flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-accent" />
            批量生成兑换码
          </span>
        }
      >
        <form onSubmit={handleGenerate} className="grid grid-cols-2 items-end gap-3 text-xs lg:grid-cols-[150px_150px_130px_1fr_auto]">
          <div>
            <label className="mb-1 block font-medium text-muted">每张面额（积分）</label>
            <input
              type="number"
              min={1}
              max={1000000000}
              value={points}
              onChange={(e) => setPoints(Number(e.target.value) || 0)}
              className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">生成张数（1–100）</label>
            <input
              type="number"
              min={1}
              max={100}
              value={count}
              onChange={(e) => setCount(Number(e.target.value) || 0)}
              className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">有效天数</label>
            <input
              type="number"
              min={1}
              max={3650}
              value={days}
              onChange={(e) => setDays(Number(e.target.value) || 0)}
              className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
            />
          </div>
          <div className="col-span-2 lg:col-span-1">
            <label className="mb-1 block font-medium text-muted">批次 / 备注（可选）</label>
            <input
              type="text"
              maxLength={256}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="如：五一活动赠送 / 渠道 A"
              className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
            />
          </div>
          <Button type="submit" size="sm" variant="primary" className="h-9" isPending={generating}>
            立即生成
          </Button>
        </form>

        {generated.length ? (
          <div className="mt-4 rounded-2xl border border-warning/30 bg-warning/10 p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-warning">
                🔑 完整兑换码仅本次可见（共 {generated.length} 张），离开页面后无法找回，数据库仅保存哈希
              </span>
              <Button size="sm" variant="primary" className="h-7 px-2.5 text-xs" onPress={() => void copyGenerated()}>
                <Copy className="h-3 w-3" />
                复制全部兑换码
              </Button>
            </div>
            <textarea
              readOnly
              rows={Math.min(8, Math.max(3, generated.length))}
              value={generated.join('\n')}
              aria-label="新生成的兑换码"
              className="w-full rounded-xl border border-field-border bg-field-background p-2.5 font-mono text-xs text-field-foreground outline-none"
            />
          </div>
        ) : null}
      </SectionCard>

      <div className="flex flex-wrap items-center gap-2.5">
        <select
          aria-label="兑换码状态"
          value={status}
          onChange={(e) => {
            const next = e.target.value
            setStatus(next)
            void load(false, next)
          }}
          className="h-8 rounded-xl border border-field-border bg-field-background px-2.5 text-xs text-field-foreground outline-none focus:border-accent"
        >
          {STATUSES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索码尾、备注或使用人"
            className="h-8 w-52 rounded-xl border border-field-border bg-field-background pr-2.5 pl-8 text-xs text-field-foreground outline-none focus:border-accent"
          />
        </div>

        <Button size="sm" variant="secondary" className="h-8" isPending={loading} onPress={() => void load(false)}>
          <RefreshCw className="h-3.5 w-3.5" />
          刷新
        </Button>

        {selected.size ? (
          <Button
            size="sm"
            variant="danger-soft"
            className="ml-auto h-8"
            onPress={() => setConfirmDisable(true)}
          >
            停用选中（{selected.size}）
          </Button>
        ) : null}
      </div>

      {loading && !codes.length ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : (
        <div className="space-y-3">
          <div className="overflow-x-auto rounded-[20px] border border-border bg-surface shadow-surface">
            <table className="w-full min-w-[740px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-separator bg-surface-secondary/75 text-left text-[11px] text-muted">
                  <th className="w-10 px-4 py-3">
                    <input
                      type="checkbox"
                      checked={allUnusedPageSelected}
                      disabled={!unusedOnPage.length}
                      onChange={(e) => {
                        setSelected((prev) => {
                          const next = new Set(prev)
                          for (const c of unusedOnPage) {
                            if (e.target.checked) next.add(c.id)
                            else next.delete(c.id)
                          }
                          return next
                        })
                      }}
                      aria-label="选择本页未使用兑换码"
                      className="h-3.5 w-3.5 rounded border-field-border accent-[var(--accent)]"
                    />
                  </th>
                  <th className="px-3 py-3 font-medium">码尾标识</th>
                  <th className="px-3 py-3 font-medium">面额 (积分)</th>
                  <th className="px-3 py-3 font-medium">批次 / 备注</th>
                  <th className="px-3 py-3 font-medium">状态</th>
                  <th className="px-3 py-3 font-medium">到期时间</th>
                  <th className="px-3 py-3 font-medium">核销用户</th>
                  <th className="px-4 py-3 font-medium">使用时间</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-separator">
                {pagedCodes.length ? (
                  pagedCodes.map((row) => (
                    <tr key={row.id} className="hover:bg-surface-secondary/45">
                      <td className="px-4 py-2.5">
                        <input
                          type="checkbox"
                          disabled={row.status !== 'unused'}
                          checked={selected.has(row.id)}
                          onChange={(e) => {
                            const next = new Set(selected)
                            if (e.target.checked) next.add(row.id)
                            else next.delete(row.id)
                            setSelected(next)
                          }}
                          aria-label={`选择 ${row.hint}`}
                          className="h-3.5 w-3.5 rounded border-field-border accent-[var(--accent)]"
                        />
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-foreground">{row.hint}</td>
                      <td className="px-3 py-2.5 font-bold text-foreground tabular-nums">{row.points}</td>
                      <td className="px-3 py-2.5 text-muted">{row.note || '—'}</td>
                      <td className="px-3 py-2.5">
                        <Chip size="sm" variant="soft" color={statusChipColor(row.status)}>
                          {STATUSES.find((s) => s.value === row.status)?.label || row.status}
                        </Chip>
                      </td>
                      <td className="px-3 py-2.5 text-muted tabular-nums">{fmtDateTime(row.expires_at)}</td>
                      <td className="px-3 py-2.5 text-foreground">
                        {row.redeemed_username || (row.redeemed_by ? `#${row.redeemed_by}` : '—')}
                      </td>
                      <td className="px-4 py-2.5 text-muted tabular-nums">
                        {row.redeemed_at ? fmtDateTime(row.redeemed_at) : '—'}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-muted">
                      暂无兑换码
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <PaginationBar
            total={filteredCodes.length}
            page={page}
            pageSize={pageSize}
            pageSizes={[15, 20, 50, 100]}
            unit="张"
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />

          {hasMore ? (
            <div className="flex justify-center">
              <Button size="sm" variant="secondary" isPending={loading} onPress={() => void load(true)}>
                向后端加载更多历史批次
              </Button>
            </div>
          ) : null}
        </div>
      )}

      <ConfirmModal
        open={confirmDisable}
        onOpenChange={setConfirmDisable}
        title="停用兑换码"
        description={`确认停用这 ${selected.size} 张尚未使用的兑换码？停用后不可兑换。`}
        confirmText="停用"
        tone="warning"
        loading={disabling}
        onConfirm={executeDisable}
      />
    </div>
  )
}
