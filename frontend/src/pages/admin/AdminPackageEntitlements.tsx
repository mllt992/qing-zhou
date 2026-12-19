import { useEffect, useState } from 'react'
import { PackagePlus } from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost } from '@/api'
import { useToast } from '@/contexts/ToastContext'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Sheet, SheetBody, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from '@/components/ui/sheet'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'
import { Pagination } from '@/components/shared/Pagination'
import { formatBytes, formatDateTime } from '@/utils/format'

interface Member { id: number; username: string; email?: string }
interface Right { id: number; name: string; status: string; used: number; traffic_limit: number; expiry_at: number; line_end_at?: number; next_reset_at?: number }
interface Product { id: number; name: string; duration_days?: number; enabled?: boolean }
interface Entitlement extends Right { user_id: number; username: string; email?: string }
interface EntitlementPage { items: Entitlement[]; total: number; page: number; page_size: number }
type Action = { kind: 'grant'; member: Member } | { kind: 'revoke' | 'adjust'; right: Right; member: Member }
const STATUS: Record<string, string> = { active: '生效中', queued: '待生效', expired: '已到期', exhausted: '已用尽' }

export function AdminPackageEntitlements({ products }: { products: Product[] }) {
  const toast = useToast()
  const [query, setQuery] = useState('')
  const [members, setMembers] = useState<Member[]>([])
  const [member, setMember] = useState<Member | null>(null)
  const [memberError, setMemberError] = useState('')
  const [rights, setRights] = useState<Entitlement[]>([])
  const [pending, setPending] = useState(true)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [resultPage, setResultPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  const [revision, refresh] = useState(0)
  const [action, setAction] = useState<Action | null>(null)
  const [product, setProduct] = useState('')
  const [days, setDays] = useState('30')
  const [delta, setDelta] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const ctrl = new AbortController()
    setMembers([])
    setMemberError('')
    const timer = window.setTimeout(() => {
      apiList<Member>('/api/admin/users?q=' + encodeURIComponent(query.trim()), { signal: ctrl.signal })
        .then(rows => { if (!ctrl.signal.aborted) setMembers(rows) })
        .catch(e => { if (!ctrl.signal.aborted) setMemberError(e.message || '读取用户失败') })
    }, 180)
    return () => { window.clearTimeout(timer); ctrl.abort() }
  }, [query])

  useEffect(() => {
    setRights([])
    setError('')
    const ctrl = new AbortController()
    setPending(true)
    const params = new URLSearchParams({ page: String(page), page_size: String(pageSize) })
    if (query.trim()) params.set('q', query.trim())
    const timer = window.setTimeout(() => {
      apiGet<EntitlementPage>('/api/admin/package-entitlements?' + params, { signal: ctrl.signal })
        .then(result => {
          if (ctrl.signal.aborted) return
          setRights(result.items)
          setTotal(result.total)
          setResultPage(result.page)
        })
        .catch(e => { if (!ctrl.signal.aborted) setError(e.message || '读取权益失败') })
        .finally(() => { if (!ctrl.signal.aborted) setPending(false) })
    }, query.trim() ? 180 : 0)
    return () => { window.clearTimeout(timer); ctrl.abort() }
  }, [query, page, pageSize, revision])

  const open = (next: Action) => {
    setProduct('')
    setDays('30')
    setDelta('')
    setAction(next)
  }

  const apply = async () => {
    if (!action || saving) return
    const duration = Number(days)
    const bytes = Math.round(Number(delta) * 1024 ** 3)
    if (action.kind === 'grant' && (!product || !Number.isSafeInteger(duration) || duration < 1)) {
      toast.error('请选择套餐并输入有效天数')
      return
    }
    if (action.kind === 'adjust' && (!Number.isSafeInteger(bytes) || !bytes)) {
      toast.error('请输入非零的流量调整量')
      return
    }
    setSaving(true)
    try {
      const base = `/api/admin/users/${action.member.id}`
      if (action.kind === 'grant') await apiPost(base + '/assign-plan', { package_id: Number(product), duration_days: duration })
      else if (action.kind === 'revoke') await apiDelete(base + '/plans/' + action.right.id)
      else await apiPost(base + '/plans/' + action.right.id + '/traffic', { delta_bytes: bytes })
      toast.success(action.kind === 'grant' ? '权益已发放' : action.kind === 'revoke' ? '权益已撤销' : '额度已调整')
      setAction(null)
      setPage(resultPage)
      refresh(n => n + 1)
    } catch (e: any) {
      toast.error(e?.message || '操作失败')
    } finally { setSaving(false) }
  }

  return <section className="g87-stack" aria-label="已开通权益">
    <Card className="grid items-end gap-2 p-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,18rem)_auto]">
      <label className="grid gap-1 text-xs">搜索用户<Input value={query} onChange={e => { setPage(1); setQuery(e.target.value) }} placeholder="用户名、邮箱或备注" /></label>
      <label className="grid gap-1 text-xs">开通 / 赠送给
        <Select value={member?.id ?? ''} onChange={e => setMember([...(member ? [member] : []), ...members].find(x => x.id === Number(e.target.value)) ?? null)}>
          <option value="">请选择用户</option>
          {member && !members.some(x => x.id === member.id) && <option value={member.id}>{member.username}</option>}
          {members.map(x => <option value={x.id} key={x.id}>{x.username}{x.email ? ' · ' + x.email : ''}</option>)}
        </Select>
      </label>
      <Button className="justify-self-start" size="sm" disabled={!member} onClick={() => member && open({ kind: 'grant', member })}><PackagePlus className="size-4" /> 开通 / 赠送</Button>
      {memberError && <p role="alert" className="text-xs text-[var(--status-danger)] sm:col-span-3">{memberError}</p>}
    </Card>
    {pending ? <LoadingState text="正在读取用户权益…" /> : error ? <ErrorState message={error} onRetry={() => refresh(n => n + 1)} /> : rights.length === 0 ? <EmptyState title={query.trim() ? "没有匹配的权益记录" : "暂无已开通权益"} /> :
      <div className="space-y-2">{rights.map(right => {
        const owner = { id: right.user_id, username: right.username, email: right.email }
        return <Card className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs" key={right.id}>
        <div className="space-y-1">
          <div className="flex items-center gap-2"><strong>{right.name}</strong><Badge>{STATUS[right.status] || right.status}</Badge></div>
          <div className="text-muted-foreground">{owner.username}{owner.email ? ' · ' + owner.email : ''}</div>
          <div className="text-muted-foreground">已用 {formatBytes(right.used)} / {right.traffic_limit ? formatBytes(right.traffic_limit) : '不限'} · {right.status === 'queued' && !right.line_end_at ? '待生效后计算到期' : `最终到期：${right.line_end_at || right.expiry_at ? formatDateTime(right.line_end_at || right.expiry_at) : '长期'}`}{right.next_reset_at ? ' · 下次重置：' + formatDateTime(right.next_reset_at) : ''}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          {right.status !== 'expired' && <Button variant="outline" size="sm" onClick={() => open({ kind: 'adjust', right, member: owner })}>调整额度</Button>}
          <Button variant="outline" size="sm" onClick={() => open({ kind: 'revoke', right, member: owner })}>撤销</Button>
        </div>
      </Card>
      })}<Pagination page={resultPage} pageSize={pageSize} total={total} onPageChange={setPage} onPageSizeChange={setPageSize} /></div>}
    <Sheet open={!!action} onOpenChange={open => { if (!open && !saving) setAction(null) }}>
      <SheetContent size="md">
        <SheetHeader>
          <SheetTitle>{action?.kind === 'grant' ? '开通 / 赠送权益' : action?.kind === 'adjust' ? '调整权益额度' : '确认撤销权益'}</SheetTitle>
          <SheetDescription>{action?.member.username}{action?.member.email ? ' · ' + action.member.email : ''}{action && action.kind !== 'grant' ? ` · ${action.right.name}` : ''}</SheetDescription>
        </SheetHeader>
        <SheetBody className="space-y-3">
          {action?.kind === 'grant' && <>
            <label className="grid gap-1 text-xs">选择商品<Select value={product} onChange={e => { setProduct(e.target.value); setDays(String(products.find(x => x.id === Number(e.target.value))?.duration_days || 30)) }}><option value="">请选择</option>{products.map(x => <option value={x.id} key={x.id}>{x.name}</option>)}</Select></label>
            <label className="grid gap-1 text-xs">有效期（天）<Input type="number" min="1" value={days} onChange={e => setDays(e.target.value)} /></label>
          </>}
          {action?.kind === 'adjust' && <label className="grid gap-1 text-xs">增加或减少额度（GB）<Input type="number" step="any" value={delta} onChange={e => setDelta(e.target.value)} /></label>}
          {action?.kind === 'revoke' && <p className="text-xs text-muted-foreground">撤销后该份权益不再可用，不返还积分。</p>}
        </SheetBody>
        <SheetFooter><Button variant="outline" disabled={saving} onClick={() => setAction(null)}>返回权益列表</Button><Button variant={action?.kind === 'revoke' ? 'destructive' : 'default'} disabled={saving} onClick={apply}>{saving ? '处理中…' : '确认操作'}</Button></SheetFooter>
      </SheetContent>
    </Sheet>
  </section>
}
