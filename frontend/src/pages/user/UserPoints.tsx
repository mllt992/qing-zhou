import React, { useEffect, useState } from 'react'
import { CreditCard, Gift, RefreshCw } from 'lucide-react'
import { apiGet, apiPost } from '@/api'
import { formatDateTime } from '@/utils/format'
import { useAuth } from '@/contexts/AuthContext'
import { useToast } from '@/contexts/ToastContext'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
  note?: string
  created_at: number
}

export function UserPoints({ embedded = false }: { embedded?: boolean } = {}) {
  const { user, fetchMe } = useAuth()
  const toast = useToast()

  const [logs, setLogs] = useState<PointLog[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [code, setCode] = useState('')
  const [redeeming, setRedeeming] = useState(false)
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

  const paged = logs.slice((page - 1) * pageSize, page * pageSize)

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
          <Card className="overflow-x-auto">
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
                  const val = row.amount ?? row.delta ?? 0
                  return (
                    <tr key={row.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3 font-medium">{row.note || row.reason || '积分变动'}</td>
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
            page={page}
            pageSize={pageSize}
            total={logs.length}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </>
      )}
    </div>
  )
}
