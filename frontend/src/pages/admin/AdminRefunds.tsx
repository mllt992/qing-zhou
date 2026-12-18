import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, RefreshCw } from 'lucide-react'
import { apiList } from '@/api'
import { formatDateTime } from '@/utils/format'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EmptyState, LoadingState } from '@/components/shared/EmptyState'

export function AdminRefunds() {
  const navigate = useNavigate()
  const [orders, setOrders] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  const load = async () => {
    setLoading(true)
    try {
      const list = await apiList<any>('/api/admin/orders')
      setOrders(list)
    } catch {
      setOrders([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const pending = orders.filter((o) => o.status === 'refund_pending')
  const processed = orders.filter((o) => o.status === 'refunded' || o.status === 'refund_rejected')

  if (loading && orders.length === 0) return <LoadingState text="加载退款审批…" />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">退款审批</h1>
          <p className="text-xs text-muted-foreground">
            核对退款金额、原因与对应权益；如需对正常订单直接退款可前往订单管理
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => navigate('/admin/orders')}>
            前往订单管理 <ArrowRight className="h-3.5 w-3.5" />
          </Button>
          <Button variant="outline" size="icon" onClick={load} aria-label="刷新">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Tabs defaultValue="pending">
        <TabsList>
          <TabsTrigger value="pending">待处理 ({pending.length})</TabsTrigger>
          <TabsTrigger value="history">处理记录 ({processed.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="pending">
          {pending.length === 0 ? (
            <EmptyState
              title="暂无待处理的退款申请"
              description="当前没有等待审批的退款单。您也可以在「订单管理」中对已支付订单发起直接退款。"
            />
          ) : (
            <div className="space-y-2.5">
              {pending.map((o) => (
                <Card key={o.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
                  <div>
                    <div className="font-semibold">
                      {o.order_no || `#${o.id}`} · {o.username}
                    </div>
                    <div className="text-muted-foreground">
                      {o.package_name} · {o.points} 积分 · {formatDateTime(o.created_at)}
                    </div>
                  </div>
                  <Button size="sm" onClick={() => navigate('/admin/orders')}>
                    去核对处理
                  </Button>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="history">
          {processed.length === 0 ? (
            <EmptyState title="暂无退款处理记录" />
          ) : (
            <Card className="overflow-x-auto">
              <table className="w-full min-w-[580px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">订单号</th>
                    <th className="px-4 py-2.5 font-medium">用户</th>
                    <th className="px-4 py-2.5 font-medium">商品</th>
                    <th className="px-4 py-2.5 font-medium text-right">积分</th>
                    <th className="px-4 py-2.5 font-medium text-center">结果</th>
                    <th className="px-4 py-2.5 font-medium text-right">时间</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {processed.map((o) => (
                    <tr key={o.id}>
                      <td className="px-4 py-2.5 font-mono">{o.order_no || `#${o.id}`}</td>
                      <td className="px-4 py-2.5 font-medium">{o.username}</td>
                      <td className="px-4 py-2.5">{o.package_name}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{o.points}</td>
                      <td className="px-4 py-2.5 text-center">
                        <Badge variant={o.status === 'refunded' ? 'warn' : 'default'}>
                          {o.status === 'refunded' ? '已退款' : o.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-right text-muted-foreground tabular-nums">
                        {formatDateTime(o.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
