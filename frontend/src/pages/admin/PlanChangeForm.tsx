import { useState } from 'react'
import { apiPost } from '@/api'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { rateSummary, type Rate } from '@/components/shared/PlanBandwidth'
import { fmtBytes, fmtDateTime } from '@/utils/format'

type Product = {
  id: number
  type: string
  name: string
  enabled: boolean
  duration_days: number
  options?: { days: number }[]
}
type Preview = {
  name: string
  used: number
  limit: number
  remaining: number
  expiry_at: number
  next_reset_at: number
  periodic: boolean
  advance: number
  rate: Rate
  revision: string
  applied: boolean
}
type Props = {
  userId: number
  username: string
  plan: { id: number; name: string; package_id: number; duration_days?: number }
  packages: Product[]
  busy: boolean
  error: string
  clearError: () => void
  cancel: () => void
  save: (action: () => Promise<unknown>, message: string) => Promise<void>
}

export function PlanChangeForm({ userId, username, plan, packages, busy, error, clearError, cancel, save }: Props) {
  const [target, setTarget] = useState('')
  const [days, setDays] = useState(0)
  const [preview, setPreview] = useState<Preview>()
  const [checking, setChecking] = useState(false)
  const [issue, setIssue] = useState('')
  const products = packages.filter(p => p.type === 'plan' && p.enabled && p.id !== plan.package_id)
  const product = products.find(p => String(p.id) === target)
  const path = `/api/admin/users/${userId}/plans/${plan.id}/change`
  const body = { from_package_id: plan.package_id, package_id: Number(target), duration_days: days }
  const reset = () => { setPreview(undefined); setIssue(''); clearError() }
  const check = async () => {
    reset()
    setChecking(true)
    try {
      const result = await apiPost<Preview>(path, body)
      if (!result?.revision || result.applied) throw new Error('未取得有效预览，请刷新后重试')
      setPreview(result)
    } catch (e) {
      setIssue(e instanceof Error ? e.message : '无法预览套餐变更')
    } finally { setChecking(false) }
  }
  const confirm = () => {
    if (!preview || !product) return
    void save(async () => {
      const result = await apiPost<Preview>(path, { ...body, revision: preview.revision })
      if (!result?.applied) throw new Error('未确认变更结果，请刷新套餐核对')
    }, '套餐已变更，节点同步后生效')
  }

  return <section aria-label="变更套餐" className="min-w-0 space-y-3 rounded-md border border-border bg-muted/40 p-3 text-xs">
    <p className="break-words">为「{username}」变更「{plan.name}」，保留原到期日和已用量。</p>
    <label className="grid min-w-0 gap-1.5">目标套餐
      <Select value={target} disabled={busy || checking} onChange={e => {
        reset()
        const item = products.find(p => String(p.id) === e.target.value)
        setTarget(e.target.value)
        setDays(item?.options?.find(o => o.days === plan.duration_days)?.days ?? item?.options?.[0]?.days ?? item?.duration_days ?? 0)
      }}>
        <option value="">{products.length ? '请选择订阅套餐' : '暂无其他可变更的上架套餐'}</option>
        {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </Select>
    </label>
    {!!product?.options?.length && <label className="grid min-w-0 gap-1.5">额度档位（不延长有效期）
      <Select value={days} disabled={busy || checking} onChange={e => { reset(); setDays(Number(e.target.value)) }}>
        {product.options.map(o => <option key={o.days} value={o.days}>{o.days} 天档</option>)}
      </Select>
    </label>}
    {preview && <div aria-live="polite" className="space-y-2 leading-relaxed">
      <strong className="break-words">变更为「{preview.name}」</strong>
      <dl className="grid grid-cols-2 gap-2 break-words tabular-nums">
        <div><dt>{preview.periodic ? '新套餐本期额度' : '新套餐总额度'}</dt><dd>{fmtBytes(preview.limit)}</dd></div>
        <div><dt>计入已用</dt><dd>{fmtBytes(preview.used)}</dd></div>
        <div><dt>预计剩余</dt><dd className="font-semibold">{fmtBytes(preview.remaining)}</dd></div>
        <div><dt>到期时间不变</dt><dd>{preview.expiry_at ? fmtDateTime(preview.expiry_at) : '长期'}</dd></div>
        {!!preview.next_reset_at && <div><dt>下次重置</dt><dd>{fmtDateTime(preview.next_reset_at)}</dd></div>}
      </dl>
      {!!preview.advance && <p>还可预支下期 {fmtBytes(preview.advance)}，预支部分将从下期额度中扣除。</p>}
      <p>限速为{rateSummary(preview.rate)}。用量以确认时为准，不叠加旧额度，不扣退积分，不新增订单。</p>
      <p>节点权限随新套餐切换。综合订阅可继续使用，旧专属链接失效，需重新生成。自动续费将关闭，用户可自行重新开启。</p>
    </div>}
    {(issue || error) && <p role="alert" className="text-[var(--status-danger)]">{issue || error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" disabled={busy} onClick={cancel}>取消</Button>
      <Button variant={preview ? 'outline' : 'default'} size="sm" disabled={!product || checking || busy} onClick={check}>
        {checking ? '正在核对' : preview ? '重新预览' : '预览变更'}
      </Button>
      {preview && <Button size="sm" disabled={!product || busy || !!error} onClick={confirm}>{busy ? '正在变更' : '确认变更'}</Button>}
    </div>
  </section>
}
