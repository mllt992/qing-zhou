import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Edit3, Plus, Power, RefreshCw, Trash2 } from 'lucide-react'
import { apiDelete, apiList, apiPost, apiPut } from '@/api'
import { formatBytes } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface AdminPackage {
  id: number
  name: string
  type?: string
  description?: string
  highlights?: string[]
  traffic_bytes?: number
  duration_days?: number
  price_points?: number
  stock?: number
  subscribers?: number
  enabled?: boolean
  monthly_reset?: boolean
  options?: Array<{ label?: string; duration_days?: number; price_points: number }>
  sort_order?: number
}

export function AdminPackages() {
  const toast = useToast()
  const [packages, setPackages] = useState<AdminPackage[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing] = useState<AdminPackage | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [trafficGb, setTrafficGb] = useState('100')
  const [durationDays, setDurationDays] = useState('30')
  const [points, setPoints] = useState('100')
  const [isTrafficPack, setIsTrafficPack] = useState(false)
  const [saving, setSaving] = useState(false)

  const [deleteTarget, setDeleteTarget] = useState<AdminPackage | null>(null)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const list = await apiList<AdminPackage>('/api/admin/packages')
      setPackages(list)
    } catch (e: any) {
      setError(e?.message || '加载商品失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const openCreate = () => {
    setEditing(null)
    setName('')
    setDescription('')
    setTrafficGb('100')
    setDurationDays('30')
    setPoints('100')
    setIsTrafficPack(false)
    setDrawerOpen(true)
  }

  const openEdit = (p: AdminPackage) => {
    setEditing(p)
    setName(p.name)
    setDescription(p.description || '')
    setTrafficGb(p.traffic_bytes ? String(Math.round(p.traffic_bytes / 1024 ** 3)) : '0')
    setDurationDays(String(p.duration_days || 30))
    setPoints(String(p.price_points || 0))
    setIsTrafficPack(p.type === 'traffic')
    setDrawerOpen(true)
  }

  const handleSave = async () => {
    if (!name.trim()) {
      toast.error('请填写商品名称')
      return
    }
    setSaving(true)
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        type: isTrafficPack ? 'traffic' : 'plan',
        traffic_bytes: Math.max(0, Number(trafficGb) || 0) * 1024 ** 3,
        duration_days: Math.max(1, Number(durationDays) || 30),
        price_points: Math.max(0, Number(points) || 0),
      }
      if (editing) {
        await apiPut(`/api/admin/packages/${editing.id}`, payload)
        toast.success('商品已更新')
      } else {
        await apiPost('/api/admin/packages', payload)
        toast.success('商品已创建')
      }
      setDrawerOpen(false)
      load()
    } catch (e: any) {
      toast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const toggleStatus = async (p: AdminPackage) => {
    const isActive = p.enabled !== false
    try {
      await apiPost(`/api/admin/packages/${p.id}/${isActive ? 'retire' : 'enable'}`)
      toast.success(isActive ? '已下架商品' : '已上架商品')
      load()
    } catch (e: any) {
      toast.error(e?.message || '切换上下架失败')
    }
  }

  const reorder = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir
    if (target < 0 || target >= packages.length) return
    const next = [...packages]
    ;[next[idx], next[target]] = [next[target], next[idx]]
    setPackages(next)
    try {
      await apiPost('/api/admin/packages/reorder', { ids: next.map((p) => p.id) })
    } catch {
      load()
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    try {
      await apiDelete(`/api/admin/packages/${deleteTarget.id}`)
      toast.success('已删除商品')
      setDeleteTarget(null)
      load()
    } catch (e: any) {
      toast.error(e?.message || '删除失败')
    }
  }

  if (loading && packages.length === 0) return <LoadingState text="加载商品管理…" />
  if (error && packages.length === 0) return <ErrorState message={error} onRetry={load} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">商品管理</h1>
          <p className="text-xs text-muted-foreground">维护订阅套餐与流量包的规格、积分价格、排序与上下架</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> 刷新
          </Button>
          <Button size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" /> 新建商品
          </Button>
        </div>
      </div>

      <Tabs defaultValue="products">
        <TabsList>
          <TabsTrigger value="products">在售商品 ({packages.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="products">
          {packages.length === 0 ? (
            <EmptyState
              title="暂无商品"
              action={
                <Button size="sm" onClick={openCreate}>
                  <Plus className="h-3.5 w-3.5" /> 新建商品
                </Button>
              }
            />
          ) : (
            /* 同排商品卡等宽，顺序：名称 -> 描述和特点 -> 价格 -> 操作基线对齐 */
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {packages.map((pkg, idx) => {
                const isActive = pkg.enabled !== false
                const isTraffic = pkg.type === 'traffic'
                return (
                  <Card key={pkg.id} className="flex flex-col p-4">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-base font-semibold leading-snug">{pkg.name}</h2>
                      <div className="flex shrink-0 items-center gap-1">
                        <Badge variant={isTraffic ? 'info' : 'outline'}>
                          {isTraffic ? '流量包' : '订阅'}
                        </Badge>
                        <Badge variant={isActive ? 'ok' : 'default'}>
                          {isActive ? '在售' : '已下架'}
                        </Badge>
                      </div>
                    </div>

                    <div className="mt-2.5 flex-1 space-y-1.5 text-xs text-muted-foreground">
                      {pkg.description && <p className="leading-relaxed">{pkg.description}</p>}
                      <ul className="space-y-1 text-foreground/90">
                        <li className="flex items-center gap-1.5">
                          <Check className="h-3.5 w-3.5 text-[var(--status-ok)]" />
                          <span>
                            额度：{pkg.traffic_bytes ? formatBytes(pkg.traffic_bytes) : '不限'}
                          </span>
                        </li>
                        <li className="flex items-center gap-1.5">
                          <Check className="h-3.5 w-3.5 text-[var(--status-ok)]" />
                          <span>周期：{pkg.duration_days || 30} 天</span>
                        </li>
                      </ul>
                    </div>

                    <div className="mt-4 rounded-md border border-border bg-muted/50 px-3 py-2">
                      <div className="text-[11px] text-muted-foreground">积分价格</div>
                      <div className="text-base font-semibold tabular-nums">
                        {pkg.price_points ?? 0} 积分
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5 border-t border-border pt-3">
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={idx === 0}
                          onClick={() => reorder(idx, -1)}
                          aria-label="前移"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={idx === packages.length - 1}
                          onClick={() => reorder(idx, 1)}
                          aria-label="后移"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button variant="outline" size="sm" onClick={() => openEdit(pkg)}>
                          <Edit3 className="h-3.5 w-3.5" /> 编辑
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => toggleStatus(pkg)}>
                          <Power className="h-3.5 w-3.5" /> {isActive ? '下架' : '上架'}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`删除 ${pkg.name}`}
                          onClick={() => setDeleteTarget(pkg)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                        </Button>
                      </div>
                    </div>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>
      </Tabs>

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent size="md">
          <SheetHeader>
            <SheetTitle>{editing ? `编辑商品：${editing.name}` : '新建商品'}</SheetTitle>
            <SheetDescription>配置套餐名称、额度、有效期与积分价格</SheetDescription>
          </SheetHeader>
          <SheetBody className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="pkg-name">商品名称</Label>
              <Input id="pkg-name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pkg-desc">商品描述</Label>
              <Textarea
                id="pkg-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="pkg-gb">流量额度 (GB)</Label>
                <Input
                  id="pkg-gb"
                  type="number"
                  value={trafficGb}
                  onChange={(e) => setTrafficGb(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pkg-days">有效期 (天)</Label>
                <Input
                  id="pkg-days"
                  type="number"
                  value={durationDays}
                  onChange={(e) => setDurationDays(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pkg-pts">价格 (积分)</Label>
                <Input
                  id="pkg-pts"
                  type="number"
                  value={points}
                  onChange={(e) => setPoints(e.target.value)}
                />
              </div>
            </div>
            <div className="flex items-center justify-between rounded-md border border-border p-3 text-xs">
              <div>
                <div className="font-medium">流量包模式</div>
                <div className="text-muted-foreground">作为一次性流量叠加包，不按订阅周期重置</div>
              </div>
              <Switch checked={isTrafficPack} onCheckedChange={setIsTrafficPack} />
            </div>
          </SheetBody>
          <SheetFooter>
            <Button variant="outline" onClick={() => setDrawerOpen(false)}>
              取消
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? '保存中…' : '保存商品'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={`确认删除商品「${deleteTarget?.name}」？`}
        description="仅可删除未关联有效订单的商品；若需停止售卖建议使用「下架」。"
        confirmText="确认删除"
        destructive
        onConfirm={handleDelete}
      />
    </div>
  )
}
