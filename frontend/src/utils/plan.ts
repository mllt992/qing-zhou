/**
 * [INPUT]: depends on runtime plan bucket shape returned by /api/user/plans and /api/admin/users/:id
 * [OUTPUT]: exports PlanTone, planStatusMeta, planTimeText, planUsageText, and planSortKey
 * [POS]: shared status, timing, and traffic formatting helpers for plan buckets
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */

export type PlanTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral'

export function planStatusMeta(p: any): { label: string; tone: PlanTone } {
  if (p.status === 'queued') return { label: '排队中', tone: 'info' }
  if (p.status === 'expired' || (p.status !== 'queued' && p.expiry_at && p.expiry_at * 1000 < Date.now())) {
    return { label: '已过期', tone: 'danger' }
  }
  if (p.periodic) {
    if (p.status === 'exhausted') return { label: '本月已用完', tone: 'warning' }
    return { label: '使用中', tone: 'success' }
  }
  if (p.status === 'exhausted' || (p.traffic_limit > 0 && p.used >= p.traffic_limit)) {
    return { label: '已用尽', tone: 'warning' }
  }
  return { label: '使用中', tone: 'success' }
}

export function planTimeText(p: any, fmtDate: (t: number) => string): string {
  if (p.status === 'queued') {
    return p.activate_by ? `预计 ${fmtDate(p.activate_by)} 前生效` : '前一份用完后生效'
  }
  return p.expiry_at ? fmtDate(p.expiry_at) : '不过期'
}

export function planUsageText(
  p: any,
  fmtBytes: (n: number) => string,
  fmtTotal: (n: number) => string,
  fmtDate: (t: number) => string,
): string {
  if (p.status === 'queued') {
    return p.periodic ? `每月流量 ${fmtTotal(p.period_quota || p.traffic_limit)}` : `待用流量 ${fmtTotal(p.traffic_limit)}`
  }
  const head = p.periodic ? '本月已用 ' : '已用 '
  let s =
    p.traffic_limit <= 0
      ? `${head}${fmtBytes(p.used)} / 0 B · 剩 0 B`
      : `${head}${fmtBytes(p.used)} / ${fmtTotal(p.traffic_limit)} · 剩 ${fmtBytes(p.remaining < 0 ? 0 : p.remaining)}`
  if (p.periodic && p.advanced > 0) s += ` · 已预支下期 ${fmtBytes(p.advanced)}`
  if (p.periodic && p.next_reset_at && p.status !== 'expired') s += ` · ${fmtDate(p.next_reset_at)} 重置`
  return s
}

export function planSortKey(p: any): number {
  const m = planStatusMeta(p)
  if (m.label === '使用中' || m.label === '本月已用完') return 0
  if (m.label === '排队中') return 1
  return 2
}
