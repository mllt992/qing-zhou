import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Ban, Copy, Eye, EyeOff, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { apiDelete, apiList, apiPost, apiPut } from '@/api'
import { copyText } from '@/utils/clipboard'
import { formatDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Pagination } from '@/components/shared/Pagination'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

interface PointCode {
  id: number
  code?: string
  hint?: string
  points: number
  note?: string
  status: string
  redeemed_username?: string
  redeemed_at?: number
  created_at?: number
  expires_at?: number
}

interface RegCode {
  id: number
  code?: string
  max_uses?: number
  used_count?: number
  enabled?: boolean
  status?: string
  created_at: number
}

function maskCode(code: string) {
  if (code.length <= 6) return '••••••'
  return `${code.slice(0, 3)}••••${code.slice(-3)}`
}

export function AdminCodes() {
  const location = useLocation()
  const toast = useToast()

  const initialTab = location.pathname.includes('reg-codes') ? 'reg' : 'point'
  const [tab, setTab] = useState<'point' | 'reg'>(initialTab)

  const [pointCodes, setPointCodes] = useState<PointCode[]>([])
  const [regCodes, setRegCodes] = useState<RegCode[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [revealed, setRevealed] = useState<Record<string, boolean>>({})
  const [selectedPointIds, setSelectedPointIds] = useState<number[]>([])
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  // 批量签发表单
  const [genCount, setGenCount] = useState('5')
  const [genPoints, setGenPoints] = useState('100')
  const [genMaxUses, setGenMaxUses] = useState('1')
  const [generating, setGenerating] = useState(false)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [pRes, rRes] = await Promise.allSettled([
        apiList<PointCode>('/api/admin/point-codes'),
        apiList<RegCode>('/api/admin/reg-codes'),
      ])
      if (pRes.status === 'fulfilled') setPointCodes(pRes.value)
      if (rRes.status === 'fulfilled') setRegCodes(rRes.value)
    } catch (e: any) {
      setError(e?.message || '加载码列表失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const handleGeneratePoints = async () => {
    setGenerating(true)
    try {
      await apiPost('/api/admin/point-codes/generate', {
        count: Math.max(1, Number(genCount) || 1),
        points: Math.max(1, Number(genPoints) || 100),
      })
      toast.success('积分兑换码已签发')
      load()
    } catch (e: any) {
      toast.error(e?.message || '签发失败')
    } finally {
      setGenerating(false)
    }
  }

  const handleDisablePoints = async (ids: number[]) => {
    if (ids.length === 0) return
    try {
      await apiPost('/api/admin/point-codes/disable', { ids })
      toast.success(`已停用 ${ids.length} 条积分码`)
      setSelectedPointIds([])
      load()
    } catch (e: any) {
      toast.error(e?.message || '停用失败')
    }
  }

  const handleGenerateReg = async () => {
    setGenerating(true)
    try {
      await apiPost('/api/admin/reg-codes/generate', {
        count: Math.max(1, Number(genCount) || 1),
        max_uses: Math.max(1, Number(genMaxUses) || 1),
      })
      toast.success('注册码已签发')
      load()
    } catch (e: any) {
      toast.error(e?.message || '签发失败')
    } finally {
      setGenerating(false)
    }
  }

  const toggleRegCode = async (rc: RegCode) => {
    const nextEnabled = rc.enabled === false
    try {
      await apiPut(`/api/admin/reg-codes/${rc.id}`, { enabled: nextEnabled })
      toast.success(nextEnabled ? '已启用注册码' : '已停用注册码')
      load()
    } catch (e: any) {
      toast.error(e?.message || '操作失败')
    }
  }

  const deleteRegCode = async (id: number) => {
    try {
      await apiDelete(`/api/admin/reg-codes/${id}`)
      toast.success('已删除注册码')
      load()
    } catch (e: any) {
      toast.error(e?.message || '删除失败')
    }
  }

  if (loading && pointCodes.length === 0 && regCodes.length === 0) {
    return <LoadingState text="加载码管理…" />
  }
  if (error) return <ErrorState message={error} onRetry={load} />

  const pagedPoints = pointCodes.slice((page - 1) * pageSize, page * pageSize)
  const pagedRegs = regCodes.slice((page - 1) * pageSize, page * pageSize)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">码管理</h1>
          <p className="text-xs text-muted-foreground">
            默认掩码展示，点击复制不必先显码；历史摘要记录明确提示不可恢复明文
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button>
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v as any)
          setPage(1)
        }}
      >
        <TabsList>
          <TabsTrigger value="point">积分兑换码 ({pointCodes.length})</TabsTrigger>
          <TabsTrigger value="reg">注册码 ({regCodes.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="point" className="space-y-3">
          <Card className="p-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-2">
                <div className="grid w-24 gap-1 text-xs">
                  <Label htmlFor="pc-cnt">签发数量</Label>
                  <Input
                    id="pc-cnt"
                    type="number"
                    value={genCount}
                    onChange={(e) => setGenCount(e.target.value)}
                  />
                </div>
                <div className="grid w-28 gap-1 text-xs">
                  <Label htmlFor="pc-pts">单码积分</Label>
                  <Input
                    id="pc-pts"
                    type="number"
                    value={genPoints}
                    onChange={(e) => setGenPoints(e.target.value)}
                  />
                </div>
                <Button size="default" disabled={generating} onClick={handleGeneratePoints}>
                  <Plus className="h-4 w-4" /> 批量签发
                </Button>
              </div>

              {selectedPointIds.length > 0 && (
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => handleDisablePoints(selectedPointIds)}
                >
                  <Ban className="h-3.5 w-3.5" /> 批量停用 ({selectedPointIds.length})
                </Button>
              )}
            </div>
          </Card>

          {pointCodes.length === 0 ? (
            <EmptyState title="暂无积分兑换码" />
          ) : (
            <>
              <Card className="overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                      <th className="w-10 px-3 py-2.5 text-center">选择</th>
                      <th className="px-3 py-2.5 font-medium">兑换码</th>
                      <th className="px-3 py-2.5 font-medium text-right">积分</th>
                      <th className="px-3 py-2.5 font-medium text-center">状态</th>
                      <th className="px-3 py-2.5 font-medium">核销用户</th>
                      <th className="px-3 py-2.5 font-medium text-right">创建时间</th>
                      <th className="px-3 py-2.5 font-medium text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {pagedPoints.map((c) => {
                      const key = `p-${c.id}`
                      const hasPlain = Boolean(c.code)
                      const isShown = Boolean(revealed[key])
                      return (
                        <tr key={c.id} className="hover:bg-muted/30">
                          <td className="px-3 py-2.5 text-center">
                            <Checkbox
                              aria-label={`选择积分码 #${c.id}`}
                              checked={selectedPointIds.includes(c.id)}
                              onCheckedChange={() =>
                                setSelectedPointIds((prev) =>
                                  prev.includes(c.id)
                                    ? prev.filter((x) => x !== c.id)
                                    : [...prev, c.id],
                                )
                              }
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            {hasPlain ? (
                              <div className="inline-flex items-center gap-1.5">
                                <code className="font-mono">
                                  {isShown ? c.code : maskCode(c.code!)}
                                </code>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7"
                                  aria-label={isShown ? '隐藏兑换码' : '显示兑换码'}
                                  onClick={() =>
                                    setRevealed((r) => ({ ...r, [key]: !r[key] }))
                                  }
                                >
                                  {isShown ? (
                                    <EyeOff className="h-3.5 w-3.5" />
                                  ) : (
                                    <Eye className="h-3.5 w-3.5" />
                                  )}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7"
                                  aria-label="复制兑换码"
                                  onClick={async () => {
                                    await copyText(c.code!)
                                    toast.success('已复制兑换码')
                                  }}
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            ) : (
                              <span className="text-muted-foreground">
                                {c.hint || '••••'} · 原码不可恢复
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                            {c.points}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <Badge
                              variant={
                                c.status === 'unused' || c.status === 'active'
                                  ? 'ok'
                                  : c.status === 'used'
                                    ? 'default'
                                    : 'danger'
                              }
                            >
                              {c.status}
                            </Badge>
                          </td>
                          <td className="px-3 py-2.5">{c.redeemed_username || '—'}</td>
                          <td className="px-3 py-2.5 text-right text-muted-foreground tabular-nums">
                            {formatDateTime(c.created_at || c.redeemed_at || 0)}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={c.status === 'disabled' || c.status === 'used'}
                              onClick={() => handleDisablePoints([c.id])}
                            >
                              停用
                            </Button>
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
                total={pointCodes.length}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
              />
            </>
          )}
        </TabsContent>

        <TabsContent value="reg" className="space-y-3">
          <Card className="p-4">
            <div className="flex flex-wrap items-end gap-2">
              <div className="grid w-24 gap-1 text-xs">
                <Label htmlFor="rc-cnt">签发数量</Label>
                <Input
                  id="rc-cnt"
                  type="number"
                  value={genCount}
                  onChange={(e) => setGenCount(e.target.value)}
                />
              </div>
              <div className="grid w-28 gap-1 text-xs">
                <Label htmlFor="rc-uses">可用次数</Label>
                <Input
                  id="rc-uses"
                  type="number"
                  value={genMaxUses}
                  onChange={(e) => setGenMaxUses(e.target.value)}
                />
              </div>
              <Button size="default" disabled={generating} onClick={handleGenerateReg}>
                <Plus className="h-4 w-4" /> 批量签发注册码
              </Button>
            </div>
          </Card>

          {regCodes.length === 0 ? (
            <EmptyState title="暂无注册码" />
          ) : (
            <>
              <Card className="overflow-x-auto">
                <table className="w-full min-w-[620px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/60 text-muted-foreground">
                      <th className="px-3 py-2.5 font-medium">注册码</th>
                      <th className="px-3 py-2.5 font-medium text-right">使用次数</th>
                      <th className="px-3 py-2.5 font-medium text-center">状态</th>
                      <th className="px-3 py-2.5 font-medium text-right">创建时间</th>
                      <th className="px-3 py-2.5 font-medium text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {pagedRegs.map((rc) => {
                      const key = `r-${rc.id}`
                      const isShown = Boolean(revealed[key])
                      return (
                        <tr key={rc.id} className="hover:bg-muted/30">
                          <td className="px-3 py-2.5">
                            {rc.code ? (
                              <div className="inline-flex items-center gap-1.5">
                                <code className="font-mono">
                                  {isShown ? rc.code : maskCode(rc.code)}
                                </code>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7"
                                  aria-label={isShown ? '隐藏注册码' : '显示注册码'}
                                  onClick={() =>
                                    setRevealed((r) => ({ ...r, [key]: !r[key] }))
                                  }
                                >
                                  {isShown ? (
                                    <EyeOff className="h-3.5 w-3.5" />
                                  ) : (
                                    <Eye className="h-3.5 w-3.5" />
                                  )}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7"
                                  aria-label="复制注册码"
                                  onClick={async () => {
                                    await copyText(rc.code!)
                                    toast.success('已复制注册码')
                                  }}
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            ) : (
                              <span className="text-muted-foreground">原码不可恢复</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">
                            {rc.used_count ?? 0} / {rc.max_uses ?? 1}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <Badge variant={rc.enabled !== false ? 'ok' : 'default'}>
                              {rc.enabled !== false ? '启用' : '停用'}
                            </Badge>
                          </td>
                          <td className="px-3 py-2.5 text-right text-muted-foreground tabular-nums">
                            {formatDateTime(rc.created_at)}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => toggleRegCode(rc)}
                              >
                                {rc.enabled !== false ? '停用' : '启用'}
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label="删除注册码"
                                onClick={() => deleteRegCode(rc.id)}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                              </Button>
                            </div>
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
                total={regCodes.length}
                onPageChange={setPage}
                onPageSizeChange={setPageSize}
              />
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
