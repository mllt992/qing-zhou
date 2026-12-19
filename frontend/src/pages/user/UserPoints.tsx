import { FilterChoices } from '@/components/shared/FilterChoices'
import React, { useEffect, useState } from 'react'
import { UserLedgerSummary56 } from './UserLedgerSummary56'
import { CreditCard, Gift, RefreshCw } from 'lucide-react'
import { apiGet, apiPost } from '@/api'
import { formatDateTime } from '@/utils/format'
import { useAuth } from '@/contexts/AuthContext'
import { useToast } from '@/contexts/ToastContext'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Pagination } from '@/components/shared/Pagination'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface PointLog {
  id: number
  amount?: number
  delta?: number
  balance?: number
  balance_after?: number
  reason?: string
  type?: string
  note?: string
  created_at: number
}

const pointTypeLabels: Record<string,string> = { admin_recharge:'管理员充值',purchase:'购买消费',signup_bonus:'注册赠送',redeem:'兑换码到账',refund:'退款',adjust:'调整',admin_grant:'管理员赠送' }
const pointType = (type?:string) => pointTypeLabels[type || ''] || '其他积分变动'
const delta = (log:PointLog) => log.amount ?? log.delta ?? 0

export function UserPoints({ embedded = false }: { embedded?: boolean } = {}) {
  const { user, fetchMe } = useAuth()
  const toast = useToast()

  const [logs, setLogs] = useState<PointLog[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [code, setCode] = useState('')
  const [redeeming, setRedeeming] = useState(false)
  const [keyword,setKeyword] = useState('')
  const [direction,setDirection] = useState('')
  const [category,setCategory] = useState('')
  const [from,setFrom] = useState('')
  const [to,setTo] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const res = await apiGet<
        PointLog[] | { transactions?: PointLog[]; logs?: PointLog[]; records?: PointLog[] }
      >('/api/user/points')
      setLogs(
        Array.isArray(res) ? res : res?.transactions || res?.logs || res?.records || [],
      )
    } catch (e: any) {
      setError(e?.message || '加载积分记录失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const handleRedeem = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!code.trim()) return
    setRedeeming(true)
    try {
      await apiPost('/api/user/points/redeem', { code: code.trim() })
      toast.success('积分兑换成功')
      setCode('')
      await Promise.all([fetchMe(), load()])
    } catch (err: any) {
      toast.error(err?.message || '兑换失败')
    } finally {
      setRedeeming(false)
    }
  }

  const since=from ? new Date(from+'T00:00:00').getTime()/1000 : -Infinity
  const until=to ? new Date(to+'T23:59:59').getTime()/1000 : Infinity
  const filtered = logs.filter(log=>log.created_at>=since && log.created_at<=until &&
    (!category || log.type===category) && (!direction || (direction==='in' ? delta(log)>0 : delta(log)<0)) &&
    (!keyword.trim() || (log.note || log.reason || pointType(log.type)).toLowerCase().includes(keyword.trim().toLowerCase())))
  const shownPage=Math.min(page,Math.max(1,Math.ceil(filtered.length/pageSize)))
  const paged = filtered.slice((shownPage - 1) * pageSize, shownPage * pageSize)
  const selectedIncome = filtered.reduce((n,row)=>n+Math.max(0,delta(row)),0)
  const selectedSpend = filtered.reduce((n,row)=>n+Math.max(0,-delta(row)),0)

  return (
    <div className="space-y-5">
      {!embedded && <><div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">积分记录</h1>
          <p className="text-xs text-muted-foreground">兑换积分码并查看积分变动明细</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="h-8 px-3 text-xs tabular-nums">
            <CreditCard className="h-3.5 w-3.5" /> 当前余额：{user?.points ?? 0} 积分
          </Badge>
          <Button variant="outline" size="icon" onClick={load} aria-label="刷新积分记录">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-1.5">
            <Gift className="h-4 w-4" /> 兑换积分码
          </CardTitle>
          <CardDescription>输入管理员签发的积分兑换码，验证后立即到账</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleRedeem} className="flex flex-wrap items-center gap-2">
            <Input
              className="max-w-sm font-mono"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="输入积分兑换码"
              aria-label="积分兑换码"
            />
            <Button type="submit" disabled={redeeming || !code.trim()}>
              {redeeming ? '兑换中…' : '立即兑换'}
            </Button>
          </form>
        </CardContent>
      </Card></>}

      {loading && logs.length === 0 ? (
        <LoadingState text="加载积分明细…" />
      ) : error && logs.length === 0 ? (
        <ErrorState message={error} onRetry={load} />
      ) : logs.length === 0 ? (
        <EmptyState title="暂无积分变动记录" />
      ) : (
        <>
          <section className="grid grid-cols-2 gap-2" aria-label="筛选结果积分收支">
            <Card className="p-3 text-sm">收入 <strong>+{selectedIncome}</strong></Card><Card className="p-3 text-sm">支出 <strong>−{selectedSpend}</strong></Card>
          </section>
          <p className="text-xs text-muted-foreground">按所选范围统计，仅包含接口返回的最近最多 100 笔记录。</p>
          <UserLedgerSummary56 ledger="积分" entries={filtered.map(row=>({date:row.created_at,label:pointType(row.type),value:delta(row)}))} />
          <div className="flex min-w-0 flex-wrap items-end gap-2">
            <FilterChoices showLabel label="收支" value={direction} onChange={value=>{setDirection(value);setPage(1)}} options={[["", "全部"], ["in", "收入"], ["out", "支出"]]} />
            <label className="grid w-36 min-w-0 gap-1 text-xs">交易类型<Select value={category} onChange={e=>{setCategory(e.target.value);setPage(1)}}><option value="">全部</option>{[...new Set(logs.flatMap(log=>log.type?[log.type]:[]))].map(type=><option key={type} value={type}>{pointType(type)}</option>)}</Select></label>
            <label className="grid w-36 min-w-0 gap-1 text-xs">开始日期<Input type="date" value={from} onChange={e=>{setFrom(e.target.value);setPage(1)}} /></label>
            <label className="grid w-36 min-w-0 gap-1 text-xs">结束日期<Input type="date" value={to} min={from||undefined} onChange={e=>{setTo(e.target.value);setPage(1)}} /></label>
            <label className="grid min-w-44 flex-1 basis-52 gap-1 text-xs sm:flex-none">搜索备注<Input type="search" value={keyword} onChange={e=>{setKeyword(e.target.value);setPage(1)}} /></label>
            <Button variant="ghost" onClick={()=>{setKeyword('');setDirection('');setCategory('');setFrom('');setTo('');setPage(1)}}>清除筛选</Button>
          </div>
          {!filtered.length && <EmptyState title="没有符合条件的积分记录" />}
          {!!filtered.length && <><Card className="overflow-x-auto">
            <table className="w-full min-w-[540px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">说明</th>
                  <th className="px-4 py-2.5 font-medium text-right">变动</th>
                  <th className="px-4 py-2.5 font-medium text-right">余额</th>
                  <th className="px-4 py-2.5 font-medium text-right">时间</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {paged.map((row) => {
                  const val = delta(row)
                  return (
                    <tr key={row.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3 font-medium">{pointType(row.type)}{(row.note || row.reason) && <small className="block text-muted-foreground">{row.note || row.reason}</small>}</td>
                      <td
                        className={`px-4 py-3 text-right font-semibold tabular-nums ${
                          val >= 0 ? 'text-[var(--status-ok)]' : 'text-[var(--status-danger)]'
                        }`}
                      >
                        {val >= 0 ? `+${val}` : val}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {row.balance_after ?? row.balance ?? '—'}
                      </td>
                      <td className="px-4 py-3 text-right text-muted-foreground tabular-nums">
                        {formatDateTime(row.created_at)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </Card>
          <Pagination
            page={shownPage}
            pageSize={pageSize}
            total={filtered.length}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          /></>}
        </>
      )}
    </div>
  )
}
