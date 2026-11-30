/**
 * [INPUT]: depends on react, Button/Chip from @heroui/react, apiPut, fmtBytes/fmtTotal/fmtDate/pct, plan helpers, SectionCard, appToast
 * [OUTPUT]: exports SubPlansSection and sortPlans helper
 * [POS]: renders user's active, queued, and finished subscription timelines with auto-renew control
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { Button, Chip } from '@heroui/react'
import { apiPut } from '@/api/client'
import { SectionCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { fmtBytes, fmtDate, fmtTotal, pct } from '@/utils/format'
import { planSortKey, planStatusMeta, planTimeText, planUsageText, type PlanTone } from '@/utils/plan'

interface PlanLine {
  key: string
  name: string
  all: any[]
  segs: any[]
  hidden: number
  finished: boolean
  totalUsed: number
  autoRenew: boolean
  autoRenewPlanID: number
}

export function sortPlans(plans: any[]): any[] {
  return [...plans].sort(
    (a, b) =>
      planSortKey(a) - planSortKey(b) ||
      (a.activate_by || a.expiry_at || 0) - (b.activate_by || b.expiry_at || 0),
  )
}

function chronoKey(p: any): number {
  const s = planSortKey(p)
  return s === 2 ? 0 : s === 0 ? 1 : 2
}

function segStart(p: any): number {
  return p.started_at || p.created_at || 0
}

function segRange(p: any): string {
  if (p.status === 'queued') {
    return p.activate_by ? `预计 ${fmtDate(p.activate_by)} 起` : '前一段结束后开始'
  }
  const start = segStart(p)
  const end = p.expiry_at ? fmtDate(p.expiry_at) : '不过期'
  return start ? `${fmtDate(start)} → ${end}` : end
}

function planPct(p: any): number {
  return p.status === 'queued' ? 0 : Math.min(100, pct(p.used, p.traffic_limit))
}

function lineEnd(line: PlanLine): number {
  return Math.max(0, ...line.all.map((p) => p.line_end_at || 0))
}

function chipColor(tone: PlanTone): 'success' | 'accent' | 'warning' | 'danger' | 'default' {
  if (tone === 'info') return 'accent'
  if (tone === 'neutral') return 'default'
  return tone
}

export interface SubPlansSectionProps {
  plans: any[]
  onPlansChange: Dispatch<SetStateAction<any[]>>
}

export function SubPlansSection({ plans, onPlansChange }: SubPlansSectionProps) {
  const [expandedLines, setExpandedLines] = useState<string[]>([])
  const [showFinished, setShowFinished] = useState(false)
  const [renewSaving, setRenewSaving] = useState<number | null>(null)

  const sortedPlans = useMemo(() => sortPlans(plans), [plans])
  const hasQueued = useMemo(() => plans.some((p) => p.status === 'queued'), [plans])

  const planLines = useMemo<PlanLine[]>(() => {
    const byKey = new Map<string, any[]>()
    for (const p of sortedPlans) {
      const key = p.kind === 'plan' && p.package_id > 0 ? p.queue_key || `pkg:${p.package_id}` : `one:${p.id}`
      const arr = byKey.get(key)
      if (arr) arr.push(p)
      else byKey.set(key, [p])
    }
    const out: PlanLine[] = []
    for (const [key, arr] of byKey) {
      const all = [...arr].sort(
        (a, b) =>
          chronoKey(a) - chronoKey(b) ||
          (segStart(a) || a.activate_by || 0) - (segStart(b) || b.activate_by || 0) ||
          a.id - b.id,
      )
      const finished = all.every((p) => planSortKey(p) === 2)
      const segs = finished || expandedLines.includes(key) ? all : all.filter((p) => planSortKey(p) !== 2)
      const renewable = all.find((p) => p.status === 'active') || all.find((p) => p.status === 'queued')
      out.push({
        key,
        name: all[0].name || `套餐 #${all[0].id}`,
        all,
        segs,
        hidden: all.length - segs.length,
        finished,
        totalUsed: all.reduce((n, p) => n + (p.life_used || p.used || 0), 0),
        autoRenew: renewable?.auto_renew !== false,
        autoRenewPlanID: renewable?.id || 0,
      })
    }
    return out
  }, [sortedPlans, expandedLines])

  const finishedLines = useMemo(() => planLines.filter((l) => l.finished), [planLines])
  const canFoldFinished = finishedLines.length > 0 && finishedLines.length < planLines.length
  const visibleLines = showFinished || !canFoldFinished ? planLines : planLines.filter((l) => !l.finished)

  function toggleLine(key: string) {
    setExpandedLines((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  async function updateAutoRenew(line: PlanLine, enabled: boolean) {
    if (!line.autoRenewPlanID) return
    setRenewSaving(line.autoRenewPlanID)
    try {
      await apiPut(`/api/user/plans/${line.autoRenewPlanID}/auto-renew`, { enabled })
      onPlansChange((prev) =>
        prev.map((p) => {
          const pKey = p.kind === 'plan' && p.package_id > 0 ? p.queue_key || `pkg:${p.package_id}` : `one:${p.id}`
          return pKey === line.key ? { ...p, auto_renew: enabled } : p
        }),
      )
      appToast.success(enabled ? '已开启自动续订' : '已关闭自动续订')
    } catch (err: any) {
      appToast.error(err?.message || '自动续订设置失败')
    } finally {
      setRenewSaving(null)
    }
  }

  if (!plans.length) return null

  return (
    <SectionCard
      title="我的套餐"
      subtitle={hasQueued ? '重复购买自动排队，一次只用一份' : undefined}
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {visibleLines.map((line) => {
          if (line.all.length === 1) {
            const p = line.segs[0]
            const st = planStatusMeta(p)
            const ratio = planPct(p)
            const isQueued = p.status === 'queued'
            return (
              <div
                key={line.key}
                className={`rounded-2xl p-3.5 ${
                  isQueued
                    ? 'border border-dashed border-border bg-surface-secondary/35 opacity-80'
                    : 'border border-separator bg-surface-secondary/60'
                }`}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold text-foreground">{line.name}</span>
                  <div className="flex shrink-0 items-center gap-2">
                    {line.autoRenewPlanID ? (
                      <label className="flex cursor-pointer items-center gap-1 text-[11px] text-muted">
                        <input
                          type="checkbox"
                          checked={line.autoRenew}
                          disabled={renewSaving === line.autoRenewPlanID}
                          onChange={(e) => {
                            void updateAutoRenew(line, e.target.checked)
                          }}
                          className="h-3.5 w-3.5 rounded border-field-border accent-[var(--accent)]"
                        />
                        自动续订
                      </label>
                    ) : null}
                    <Chip size="sm" variant="soft" color={chipColor(st.tone)}>
                      {st.label}
                    </Chip>
                  </div>
                </div>

                {!isQueued ? (
                  <div className="h-2 w-full overflow-hidden rounded-full bg-surface-tertiary">
                    <div
                      className={`h-full rounded-full transition-all ${ratio > 90 ? 'bg-danger' : 'bg-success'}`}
                      style={{ width: `${ratio}%` }}
                    />
                  </div>
                ) : (
                  <div className="h-2 w-full rounded-full bg-[repeating-linear-gradient(45deg,var(--border),var(--border)_4px,transparent_4px,transparent_8px)]" />
                )}

                <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-muted">
                  <span className="truncate">{planUsageText(p, fmtBytes, fmtTotal, fmtDate)}</span>
                  <span className="shrink-0 tabular-nums">{planTimeText(p, fmtDate)}</span>
                </div>
              </div>
            )
          }

          return (
            <div
              key={line.key}
              className="col-span-full rounded-2xl border border-separator bg-surface-secondary/50 p-4"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-foreground">{line.name}</span>
                <div className="flex flex-wrap items-center gap-3">
                  {line.autoRenewPlanID ? (
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted">
                      <input
                        type="checkbox"
                        checked={line.autoRenew}
                        disabled={renewSaving === line.autoRenewPlanID}
                        onChange={(e) => {
                          void updateAutoRenew(line, e.target.checked)
                        }}
                        className="h-3.5 w-3.5 rounded border-field-border accent-[var(--accent)]"
                      />
                      自动续订
                    </label>
                  ) : null}
                  <span className="text-[11px] text-muted tabular-nums">
                    {line.all.length} 段
                    {lineEnd(line) ? ` · 有效期至 ${fmtDate(lineEnd(line))}` : ''} · 累计已用 {fmtBytes(line.totalUsed)}
                  </span>
                </div>
              </div>

              {line.hidden > 0 || expandedLines.includes(line.key) ? (
                <div className="mb-2.5">
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onPress={() => toggleLine(line.key)}>
                    {expandedLines.includes(line.key) ? '收起历史' : `查看更早的 ${line.hidden} 段`}
                  </Button>
                </div>
              ) : null}

              <div className="space-y-3.5">
                {line.segs.map((p, idx) => {
                  const st = planStatusMeta(p)
                  const k = planSortKey(p)
                  const ratio = planPct(p)
                  const isLast = idx === line.segs.length - 1
                  return (
                    <div
                      key={p.id}
                      className={`relative pl-5 ${k === 2 ? 'opacity-65' : ''}`}
                    >
                      {!isLast ? (
                        <span className="absolute top-3.5 bottom-[-14px] left-[4px] w-px bg-border" />
                      ) : null}
                      <span
                        className={`absolute top-1 left-0 h-2.5 w-2.5 rounded-full ${
                          k === 0
                            ? 'bg-success ring-4 ring-success/20'
                            : k === 1
                              ? 'border border-dashed border-muted bg-transparent'
                              : 'bg-border'
                        }`}
                      />
                      <div className="mb-1.5 flex flex-wrap items-center gap-2">
                        {p.name !== line.name ? (
                          <span className="text-xs font-semibold text-foreground">{p.name}</span>
                        ) : null}
                        <span className="text-xs text-muted">{segRange(p)}</span>
                        {p.duration_days ? (
                          <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-muted tabular-nums">
                            {p.duration_days} 天
                          </span>
                        ) : null}
                        <Chip size="sm" variant="soft" color={chipColor(st.tone)}>
                          {st.label}
                        </Chip>
                      </div>
                      {p.status !== 'queued' ? (
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-tertiary">
                          <div
                            className={`h-full rounded-full ${ratio > 90 ? 'bg-danger' : 'bg-success'}`}
                            style={{ width: `${ratio}%` }}
                          />
                        </div>
                      ) : (
                        <div className="h-1.5 w-full rounded-full bg-[repeating-linear-gradient(45deg,var(--border),var(--border)_4px,transparent_4px,transparent_8px)]" />
                      )}
                      <div className="mt-1 text-[11px] text-muted">
                        {planUsageText(p, fmtBytes, fmtTotal, fmtDate)}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>

      {canFoldFinished ? (
        <div className="mt-3">
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted" onPress={() => setShowFinished((v) => !v)}>
            {showFinished ? '收起已结束的套餐' : `另有 ${finishedLines.length} 个已结束的套餐（已过期 / 已用完）`}
          </Button>
        </div>
      ) : null}
    </SectionCard>
  )
}
