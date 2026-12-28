import { RateFields, rateDraft, rateSummary, parseRate } from '@/components/shared/PlanBandwidth'
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Edit3, Plus, Power, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost, apiPut } from '@/api'
import { formatBytes } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { FilterChoices } from '@/components/shared/FilterChoices'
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
import { ProductHighlightsEditor, type HighlightRow } from './ProductHighlightsEditor'
import { AdminPackageEntitlements } from './AdminPackageEntitlements'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface PlanOption {
  days: number
  price_points: number
  traffic_bytes: number
  monthly_bytes?: number
}

const GiB = 1024 ** 3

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
  options?: PlanOption[]
  sort_order?: number
  queue_key?: string
  monthly_bytes?: number
  upload_mbps?: number
  download_mbps?: number
  allow_advance?: boolean
  group_ids?: number[]
  user_group_ids?: number[]
}

export function AdminPackages() {
  const toast = useToast()
  const [packages, setPackages] = useState<AdminPackage[]>([])
  const [tab, setTab] = useState('products')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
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
  const [highlights, setHighlights] = useState<HighlightRow[]>([])
  const nextHighlightID = useRef(0)
  const createHighlight = (text = '') => ({ id: ++nextHighlightID.current, text })
  const [options, setOptions] = useState<PlanOption[]>([])
  const [saving, setSaving] = useState(false)

  const [rate, setRate] = useState(rateDraft())
  const [stock, setStock] = useState('-1')
  const [monthly, setMonthly] = useState(true)
  const [monthlyGb, setMonthlyGb] = useState('0')
  const [advance, setAdvance] = useState(false)
  const [queue, setQueue] = useState('')
  const [buyerIds, setBuyerIds] = useState<number[]>([])
  const [nodeIds, setNodeIds] = useState<number[]>([])
  const [groupsTouched, setGroupsTouched] = useState({ buyers: false, nodes: false })
  const [groups, setGroups] = useState<{ buyers: Array<{ id: number; name: string }> | null; nodes: Array<{ id: number; name: string }> | null }>({ buyers: null, nodes: null })
  const [retireTarget, setRetireTarget] = useState<AdminPackage | null>(null)
  const [retiring, setRetiring] = useState(false)
  const [retirePreview, setRetirePreview] = useState<{id:number; holders:number} | null>(null)
  const [retirePreviewError, setRetirePreviewError] = useState('')
  const retireLock = useRef(false)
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
    apiList<{ id: number; name: string }>('/api/admin/user-groups').then(buyers => setGroups(g => ({ ...g, buyers }))).catch(() => {})
    apiList<{ id: number; name: string }>('/api/admin/node-groups').then(nodes => setGroups(g => ({ ...g, nodes }))).catch(() => {})
  }, [])

  const openCreate = () => {
    setEditing(null)
    setHighlights([])
    setOptions([])
    setRate(rateDraft())
    setStock('-1'); setMonthly(true); setMonthlyGb('0'); setAdvance(false); setQueue('')
    setBuyerIds([]); setNodeIds([]); setGroupsTouched({ buyers: false, nodes: false })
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
    setHighlights((p.highlights ?? []).map(text => createHighlight(text)))
    setOptions(p.options ?? [])
    setRate(rateDraft(p))
    setStock(String(p.stock ?? -1)); setMonthly(p.monthly_reset ?? false); setMonthlyGb(String((p.monthly_bytes || 0) / GiB)); setAdvance(p.allow_advance ?? false); setQueue(p.queue_key || '')
    setBuyerIds(p.user_group_ids ?? []); setNodeIds(p.group_ids ?? []); setGroupsTouched({ buyers: false, nodes: false })
    setName(p.name)
    setDescription(p.description || '')
    setTrafficGb(p.traffic_bytes ? String(p.traffic_bytes / GiB) : '0')
    setDurationDays(String(p.duration_days ?? 30))
    setPoints(String(p.price_points || 0))
    setIsTrafficPack(p.type === 'traffic')
    setDrawerOpen(true)
  }

  const handleSave = async () => {
    if (!name.trim()) {
      toast.error('请填写商品名称')
      return
    }
    const limits = parseRate(isTrafficPack ? rateDraft() : rate)
    if (!limits) return toast.error('请填写 0 至 1000000 的整数 Mbps')
    const bytes = Math.round(Number(trafficGb) * GiB)
    const duration = Number(durationDays)
    const unitPoints = Number(points)
    const stockLimit = Number(stock)
    const monthBytes = Math.round(Number(monthlyGb) * GiB)
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || !Number.isSafeInteger(duration) || duration < (isTrafficPack ? 0 : 1) || !Number.isSafeInteger(unitPoints) || unitPoints < 0 || !Number.isSafeInteger(stockLimit) || stockLimit < -1 || !Number.isSafeInteger(monthBytes) || monthBytes < 0) {
      toast.error('请填写有效的流量、天数、积分和库存')
      return
    }
    if (!isTrafficPack && (new Set(options.map(o => o.days)).size !== options.length || options.some(o => !Number.isSafeInteger(o.days) || o.days < 1 || !Number.isSafeInteger(o.price_points) || o.price_points < 0 || !Number.isSafeInteger(o.traffic_bytes) || o.traffic_bytes <= 0 || (monthly && (!Number.isSafeInteger(o.monthly_bytes ?? 0) || (o.monthly_bytes ?? 0) < 0))))) {
      toast.error('档位天数不能重复，天数、价格和流量须为有效数值')
      return
    }
    setSaving(true)
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        type: isTrafficPack ? 'traffic' : 'plan',
        traffic_bytes: bytes,
        stock: stockLimit,
        ...limits,
        monthly_reset: !isTrafficPack && monthly,
        monthly_bytes: !isTrafficPack && monthly ? monthBytes : 0,
        allow_advance: !isTrafficPack && monthly && advance,
        queue_key: isTrafficPack ? '' : queue.trim(),
        ...(groupsTouched.buyers ? { user_group_ids: buyerIds } : {}),
        ...(!isTrafficPack && groupsTouched.nodes ? { group_ids: nodeIds } : {}),
        highlights: highlights.map(row => row.text.trim()).filter(Boolean),
        options: isTrafficPack ? [] : options,
        duration_days: duration,
        price_points: unitPoints,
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

  const retireID = retireTarget?.id
  useEffect(() => {
    if (retireID == null) return
    const controller = new AbortController()
    void apiGet<{holders:number}>(`/api/admin/packages/${retireID}/retire-preview`, { signal:controller.signal })
      .then(data => {
        if (controller.signal.aborted) return
        if (!Number.isSafeInteger(data?.holders) || data.holders < 0) throw new Error('未收到有效持有人数')
        setRetirePreview({ id:retireID, holders:data.holders })
      })
      .catch((error:unknown) => {
        if (!controller.signal.aborted) setRetirePreviewError(error instanceof Error ? error.message : '无法读取持有人数')
      })
    return () => controller.abort()
  }, [retireID])

  const openRetire = (pkg:AdminPackage) => {
    setRetirePreview(null)
    setRetirePreviewError('')
    setRetireTarget(pkg)
  }
  const previewReady = retireID != null && retirePreview?.id === retireID

  const addPriceOption = (requestedDays?:number) => {
    setOptions(rows => {
      const days = requestedDays ?? Math.max(0,...rows.map(row => row.days)) + 30
      if (rows.length >= 8 || rows.some(row => row.days === days)) return rows
      return [...rows, { days, price_points:Math.max(0,Number(points) || 0), traffic_bytes:Math.round(Math.max(0,Number(trafficGb) || 0) * GiB) }]
    })
  }

  const enableProduct = async (p: AdminPackage) => {
    try {
      await apiPost(`/api/admin/packages/${p.id}/enable`)
      toast.success('已上架商品')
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

  const summary = [
    ['全部商品', packages.length],
    ['正在上架', packages.filter(p => p.enabled !== false).length],
    ['订阅计划', packages.filter(p => p.type === 'plan').length],
    ['流量包', packages.filter(p => p.type === 'traffic').length],
    ['专属商品', packages.filter(p => !!p.user_group_ids?.length).length],
  ] as const
  const search = query.trim().toLowerCase()
  const visible = packages.map((pkg, idx) => ({pkg,idx})).filter(({ pkg }) =>
    (!search || [pkg.name, pkg.description, ...(pkg.highlights ?? [])].some(value => value?.toLowerCase().includes(search))) &&
    (statusFilter === 'all' || (statusFilter === 'active') === (pkg.enabled !== false)))
  if (loading && packages.length === 0) return <LoadingState text="加载商品管理…" />
  if (error && packages.length === 0) return <ErrorState message={error} onRetry={load} />

  return (
    <div className="g87">
      <div className="g87-title">
        <div>
          <h1>商品管理</h1>
          <p>维护商城订阅计划、流量包与已开通权益。</p>
        </div>
        <div className="flex items-center gap-2">
          {tab === 'products' && <Button size="sm" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" /> 新增商品
          </Button>}
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="products">在售商品</TabsTrigger>
          <TabsTrigger value="entitlements">已开通权益</TabsTrigger>
        </TabsList>

        <TabsContent value="products" className="g87-stack">
          <div className="g87-stats">{summary.map(([label, total]) => <div key={label}><small>{label}</small><b>{total}</b></div>)}</div>
          <div className="g87-toolbar items-end">
            <label className="g87-field text-xs">搜索商品<Input placeholder="名称或描述" value={query} onChange={e => setQuery(e.target.value)} /></label>
            <FilterChoices label="商品状态" value={statusFilter} options={[[ 'all', '全部状态' ], ['active', '正在上架'], ['retired', '已下架' ]]} onChange={setStatusFilter} />
          </div>
          {error && <ErrorState message={error} onRetry={load} />}
          {visible.length === 0 ? (
            <EmptyState
              title={packages.length ? "暂无匹配商品" : "暂无商品"}
              action={!packages.length ? <Button size="sm" onClick={openCreate}><Plus className="h-3.5 w-3.5" /> 新增商品</Button> : undefined}
            />
          ) : (
            <div className="g87-cards qz055-product-cards">
              {visible.map(({ pkg, idx }) => {
                const isActive = pkg.enabled !== false
                const isTraffic = pkg.type === 'traffic'
                return (
                  <Card key={pkg.id} className="g87-card g87-panel">
                    <header>
                      <h2 className="text-base font-semibold leading-snug">{pkg.name}</h2>
                      <div className="flex shrink-0 items-center gap-1">
                        <Badge variant={isTraffic ? 'info' : 'outline'}>
                          {isTraffic ? '流量包' : '订阅'}
                        </Badge>
                        <Badge variant={isActive ? 'ok' : 'default'}>
                          {isActive ? '在售' : '已下架'}
                        </Badge>
                      </div>
                    </header>

                    <div className="g88-product-info text-xs text-muted-foreground">
                      <p className="leading-relaxed">{pkg.description || '暂无描述'}</p>
                      <p className="text-foreground">{isTraffic ? '流量包' : '订阅计划'} · 库存 {pkg.stock == null ? '—' : pkg.stock < 0 ? '不限' : pkg.stock} · {pkg.subscribers ?? 0} 人订阅</p>
                      {!isTraffic && <p>套餐限速为{rateSummary(pkg)}</p>}
                      <p>{pkg.user_group_ids?.length ? '专属用户组：' + pkg.user_group_ids.map(id => groups.buyers?.find(row => row.id === id)?.name || '#' + id).join('、') : '公开购买'}
                        {!!pkg.group_ids?.length && ' · 节点：' + pkg.group_ids.map(id => groups.nodes?.find(row => row.id === id)?.name || '#' + id).join('、')}
                        {pkg.queue_key && ' · 续期组 ' + pkg.queue_key}
                      </p>
                      {(pkg.highlights ?? []).length > 0 && <ul className="list-disc space-y-0.5 pl-4 text-foreground">{pkg.highlights!.map((item, i) => <li key={i}>{item}</li>)}</ul>}
                    </div>

                    <div className="g88-price-band">
                      <div className={isTraffic ? 'g87-prices g87-traffic-prices' : 'g87-prices'}>
                        {(isTraffic || !pkg.options?.length
                          ? [{ days: pkg.duration_days ?? 30, price_points: pkg.price_points ?? 0, traffic_bytes: pkg.traffic_bytes ?? 0 }]
                          : pkg.options
                        ).map((option, i) => (
                          <div key={i}>
                            <strong className="text-sm font-semibold tabular-nums">{option.days ? `${option.days} 天` : '长期'}</strong>
                            <span className="tabular-nums">{option.price_points} 积分</span>
                            <small>{option.traffic_bytes ? pkg.monthly_reset && !isTraffic
                              ? '每月 ' + formatBytes(('monthly_bytes' in option ? Number(option.monthly_bytes) : 0) || (pkg.options?.length ? 0 : pkg.monthly_bytes) || Math.floor(option.traffic_bytes / Math.max(1, Math.ceil(option.days / 30))))
                              : formatBytes(option.traffic_bytes) : '额度未设'}</small>
                          </div>
                        ))}
                      </div>
                    </div>

                    <footer>
                      <div className="flex flex-wrap items-center gap-1">
                        <Button variant="outline" size="sm" onClick={() => openEdit(pkg)}>
                          <Edit3 className="h-3.5 w-3.5" /> 编辑
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => isActive ? openRetire(pkg) : enableProduct(pkg)}>
                          <Power className="h-3.5 w-3.5" /> {isActive ? '下架' : '上架'}
                        </Button>
                        <Button variant="outline" size="icon" className="size-8" disabled={idx === 0 || !!query || statusFilter !== 'all'} onClick={() => reorder(idx, -1)} aria-label="前移"><ArrowUp className="size-3.5" /></Button>
                        <Button variant="outline" size="icon" className="size-8" disabled={idx === packages.length - 1 || !!query || statusFilter !== 'all'} onClick={() => reorder(idx, 1)} aria-label="后移"><ArrowDown className="size-3.5" /></Button>
                        <Button variant="ghost" size="icon" className="size-8" aria-label={`删除 ${pkg.name}`} onClick={() => setDeleteTarget(pkg)}>
                          <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                        </Button>
                      </div>
                    </footer>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>
        <TabsContent value="entitlements"><AdminPackageEntitlements products={packages} /></TabsContent>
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
            <ProductHighlightsEditor rows={highlights} onChange={setHighlights} createRow={createHighlight} disabled={saving} />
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
              <Switch aria-label="流量包模式" disabled={!!editing} checked={isTrafficPack} onCheckedChange={setIsTrafficPack} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-xs">库存（-1 为不限）<Input type="number" min="-1" value={stock} onChange={e => setStock(e.target.value)} /></label>
              {!isTrafficPack && <label className="grid gap-1 text-xs">续期组<Input value={queue} maxLength={64} onChange={e => setQueue(e.target.value)} /></label>}
            </div>
            {!isTrafficPack && <RateFields value={rate} onChange={setRate} />}
            {!isTrafficPack && <div className="space-y-2 rounded-md border border-border p-3 text-xs">
              <label className="flex items-center justify-between gap-2">按月重置<Switch aria-label="按月重置" checked={monthly} onCheckedChange={setMonthly} /></label>
              {monthly && <>
                <label className="grid gap-1">每月额度（GB，0 按档位计算）<Input type="number" min="0" step="any" value={monthlyGb} onChange={e => setMonthlyGb(e.target.value)} /></label>
                <label className="flex items-center justify-between gap-2">允许预支下期流量<Switch checked={advance} onCheckedChange={setAdvance} /></label>
              </>}
            </div>}
            {([
              ['buyers', '可购用户组（未选表示公开购买）', buyerIds, setBuyerIds],
              ...(!isTrafficPack ? [['nodes', '套餐节点组', nodeIds, setNodeIds] as const] : []),
            ] as const).map(([key, label, ids, setIds]) => (
              <fieldset key={key} className="space-y-2 rounded-md border border-border p-3 text-xs">
                <legend className="px-1 font-medium">{label}</legend>
                {groups[key] === null
                  ? <p className="text-muted-foreground">未能读取分组，本次保存不会更改已绑定分组。</p>
                  : groups[key]!.length === 0
                    ? <p className="text-muted-foreground">暂无可选分组。</p>
                    : <div className="flex flex-wrap gap-x-4 gap-y-2">{groups[key]!.map(group =>
                      <label key={group.id} className="inline-flex min-h-6 items-center gap-1.5">
                        <input type="checkbox" checked={ids.includes(group.id)} onChange={e => {
                          setIds(e.target.checked ? [...ids, group.id] : ids.filter(id => id !== group.id))
                          setGroupsTouched(old => ({ ...old, [key]: true }))
                        }} />{group.name}
                      </label>)}</div>}
              </fieldset>
            ))}
            {!isTrafficPack && (
              <fieldset className="space-y-2 rounded-md border border-border p-3">
                <legend className="px-1 text-xs font-medium">订阅价格档位</legend>
                {options.map((option, i) => (
                  <div key={i} className="grid grid-cols-[repeat(3,minmax(0,1fr))_auto] items-end gap-2">
                    {([
                      ['days', '有效期（天）', option.days],
                      ['price_points', '积分', option.price_points],
                      ['traffic_bytes', '流量（GB）', option.traffic_bytes / GiB],
                    ] as const).map(([key, label, value]) => (
                      <label key={key} className="min-w-0 space-y-1 text-xs">
                        <span>{label}</span>
                        <Input aria-label={`档位 ${i + 1} ${label}`} type="number" min={key === 'days' ? 1 : 0}
                          step={key === 'traffic_bytes' ? 'any' : 1} value={value}
                          onChange={e => {
                            const n = Number(e.target.value)
                            setOptions(previous => previous.map((row, at) => at === i ? { ...row, [key]: key === 'traffic_bytes' ? Math.round(n * GiB) : n } : row))
                          }} />
                      </label>
                    ))}
                    <Button variant="ghost" size="icon" aria-label={`移除档位 ${i + 1}`} onClick={() => setOptions(rows => rows.filter((_, at) => at !== i))}>
                      <Trash2 className="size-4" />
                    </Button>
                    {monthly && <label className="col-span-3 min-w-0 space-y-1 text-xs">
                      <span>档位每月额度（GB，0 按总流量与周期计算）</span>
                      <Input aria-label={`档位 ${i + 1} 每月额度（GB）`} type="number" min={0} step="any"
                        value={(option.monthly_bytes ?? 0) / GiB}
                        onChange={e => {
                          const monthly_bytes = Math.round(Number(e.target.value) * GiB)
                          setOptions(rows => rows.map((row, at) => at === i ? { ...row, monthly_bytes } : row))
                        }} />
                    </label>}
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-2">
                  {[30,90,180,365].map(days => <Button key={days} type="button" variant="outline" size="sm"
                    disabled={options.length >= 8 || options.some(option => option.days === days)}
                    onClick={() => addPriceOption(days)}>+ {days} 天</Button>)}
                  <Button variant="outline" size="sm" disabled={options.length >= 8} onClick={() => addPriceOption()}>
                    <Plus className="size-3.5" /> 增加价格档位
                  </Button>
                </div>
              </fieldset>
            )}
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
      <ConfirmDialog
        open={!!retireTarget}
        onOpenChange={open => { if (!open && !retiring) setRetireTarget(null) }}
        title={`确认下架「${retireTarget?.name ?? ''}」？`}
        description={previewReady
          ? `本次核对有 ${retirePreview!.holders} 位持有人。商品将停止出售，符合规则的订单将按比例退款并收回剩余权益；已退款和回收的操作不可撤销。`
          : retirePreviewError ? `持有人数读取失败：${retirePreviewError}。请取消后重试。` : '正在核对真实持有人数…'}
        confirmText="确认下架"
        destructive
        loading={retiring}
        confirmDisabled={!previewReady}
        onConfirm={async () => {
          if (!retireTarget || !previewReady || retireLock.current) return
          retireLock.current = true
          setRetiring(true)
          try {
            await apiPost(`/api/admin/packages/${retireTarget.id}/retire`, { expected_holders: retirePreview!.holders })
            toast.success('已下架商品')
            setRetireTarget(null)
            void load()
          } catch (e:unknown) {
            setRetirePreview(null)
            setRetirePreviewError(e instanceof Error ? e.message : '未能完成下架，请刷新后核对商品状态')
          } finally {
            retireLock.current = false
            setRetiring(false)
          }
        }}
      />
    </div>
  )
}
