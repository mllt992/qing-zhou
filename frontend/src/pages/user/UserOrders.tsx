import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { apiGet } from '@/api'
import { formatDateTime } from '@/utils/format'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Pagination } from '@/components/shared/Pagination'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface UserOrder {
  id: number
  name?: string
  type?: string
  price_points?: number
  refunded_points?: number
  status: string
  created_at: number
}

const STATUS_MAP: Record<string, { label: string; variant: 'ok' | 'warn' | 'danger' | 'default' }> = {
  paid: { label: '已完成', variant: 'ok' },
  completed: { label: '已完成', variant: 'ok' },
  refunded: { label: '已退款', variant: 'warn' },
  pending: { label: '待处理', variant: 'default' },
  cancelled: { label: '已取消', variant: 'danger' },
}

export function UserOrders() {
  const [orders, setOrders] = useState<UserOrder[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const res = await apiGet<UserOrder[] | { orders?: UserOrder[] }>('/api/user/orders')
      setOrders(Array.isArray(res) ? res : res?.orders || [])
    } catch (e: any) {
      setError(e?.message || '加载订单记录失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  if (loading && orders.length === 0) return <LoadingState text="加载我的订单…" />
  if (error && orders.length === 0) return <ErrorState message={error} onRetry={load} />

  const paged = orders.slice((page - 1) * pageSize, page * pageSize)

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">我的订单</h1>
          <p className="text-xs text-muted-foreground">查看套餐购买与退款记录</p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button>
      </div>

      {orders.length === 0 ? (
        <EmptyState title="暂无订单记录" description="在积分商城购买套餐后将在此显示。" />
      ) : (
        <>
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[600px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">订单号</th>
                  <th className="px-4 py-2.5 font-medium">商品名称</th>
                  <th className="px-4 py-2.5 font-medium text-right">积分</th>
                  <th className="px-4 py-2.5 font-medium text-center">状态</th>
                  <th className="px-4 py-2.5 font-medium text-right">创建时间</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {paged.map((o) => {
                  const st = STATUS_MAP[o.status] || { label: o.status, variant: 'default' as const }
                  return (
                    <tr key={o.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3 font-mono">#{o.id}</td>
                      <td className="px-4 py-3 font-medium">{o.name || '套餐订单'}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{o.price_points ?? 0}</td>
                      <td className="px-4 py-3 text-center">
                        <Badge variant={st.variant}>{st.label}</Badge>
                      </td>
                      <td className="px-4 py-3 text-right text-muted-foreground tabular-nums">
                        {formatDateTime(o.created_at)}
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
            total={orders.length}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
          />
        </>
      )}
    </div>
  )
}
