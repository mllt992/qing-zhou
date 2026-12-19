import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Ban, Copy, Eye, EyeOff, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { apiDelete, apiList, apiPost, apiPut } from '@/api'
import { copyText } from '@/utils/clipboard'
import { fmtDateTime } from '@/utils/format'
import { useToast } from '@/contexts/ToastContext'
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
  hint?: string
  points: number
  note?: string
  status: string
  redeemed_username?: string
  redeemed_at?: number
  expires_at?: number
}

interface RegCode {
  id: number
  code?: string
  max_uses?: number
  used?: number
  enabled?: boolean
  note?: string
  created_at: number
}

function maskCode(code: string) {
  if (code.length <= 6) return '••••••'
  return `${code.slice(0, 3)}••••${code.slice(-3)}`
}

export function AdminCodes() {
  const location = useLocation()
  const toast = useToast()

  const [tab, setTab] = useState<'point' | 'reg'>(
    location.pathname.includes('reg-codes') ? 'reg' : 'point',
  )
  const [pointCodes, setPointCodes] = useState<PointCode[]>([])
  const [regCodes, setRegCodes] = useState<RegCode[]>([])
  const [issuedPlain, setIssuedPlain] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [revealed, setRevealed] = useState<Record<string, boolean>>({})
  const [selectedPointIds, setSelectedPointIds] = useState<number[]>([])
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)

  const [genCount, setGenCount] = useState('5')
  const [genPoints, setGenPoints] = useState('100')
  const [genDays, setGenDays] = useState('30')
  const [genMaxUses, setGenMaxUses] = useState('1')
  const [genNote, setGenNote] = useState('')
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
      setError(e?.message || '加载码管理失败')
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
      const res = await apiPost<{ codes?: string[] }>('/api/admin/point-codes/generate', {
        count: Math.max(1, Number(genCount) || 1),
        points: Math.max(1, Number(genPoints) || 100),
        days: Math.max(1, Number(genDays) || 30),
        note: genNote.trim(),
      })
      setIssuedPlain(res?.codes || [])
      toast.success(`已签发 ${res?.codes?.length || 0} 条积分兑换码（明文仅本次显示）`)
      load()
    } catch (e: any) {
      toast.error(e?.message || '签发失败')
    } finally {
      setGenerating(false)
    }
  }

  const handleDisablePoints = async (ids: number[]) => {
    if (!ids.length) return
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
        max_uses: Math.max(0, Number(genMaxUses) || 1),
        note: genNote.trim(),
      })
      toast.success('注册码已签发')
      load()
    } catch (e: any) {
      toast.error(e?.message || '签发失败')
    } finally {
      setGenerating(false)
    }
  }

  if (loading && pointCodes.length === 0 && regCodes.length === 0) {
    return <LoadingState text="加载码管理…" />
  }
  if (error) return <ErrorState message={error} onRetry={load} />

  const pagedPoints = pointCodes.slice((page - 1) * pageSize, page * pageSize)
  const pagedRegs = regCodes.slice((page - 1) * pageSize, page * pageSize)

  return (
    <div className="g87 g87-stack">
      <div className="g87-title">
        <div>
          <h1>码管理</h1>
          <p>码默认遮蔽；每条独立提供显隐与复制。历史摘要仅保留不可逆哈希，明确标注原码不可恢复。</p>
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

        <TabsContent value="point" className="g87-stack">
          <div className="g87-panel">
            <div className="g87-toolbar">
              <div className="g87-field w-24">
                <Label htmlFor="pc-cnt">数量</Label>
                <Input id="pc-cnt" type="number" value={genCount} onChange={(e) => setGenCount(e.target.value)} />
              </div>
              <div className="g87-field w-28">
                <Label htmlFor="pc-pts">面额积分</Label>
                <Input id="pc-pts" type="number" value={genPoints} onChange={(e) => setGenPoints(e.target.value)} />
              </div>
              <div className="g87-field w-28">
                <Label htmlFor="pc-days">有效天数</Label>
                <Input id="pc-days" type="number" value={genDays} onChange={(e) => setGenDays(e.target.value)} />
              </div>
              <div className="g87-field min-w-[160px] flex-1">
                <Label htmlFor="pc-note">备注（可选）</Label>
                <Input id="pc-note" value={genNote} onChange={(e) => setGenNote(e.target.value)} />
              </div>
              <Button disabled={generating} onClick={handleGeneratePoints}>
                <Plus className="h-4 w-4" /> 批量签发
              </Button>
              {selectedPointIds.length > 0 && (
                <Button variant="destructive" onClick={() => handleDisablePoints(selectedPointIds)}>
                  <Ban className="h-3.5 w-3.5" /> 停用所选 ({selectedPointIds.length})
                </Button>
              )}
            </div>

            {issuedPlain.length > 0 && (
              <div className="g87-inset mt-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <strong>本次签发明文（仅本次可见，不写入本地存储）</strong>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await copyText(issuedPlain.join('\n'))
                      toast.success('已复制全部新码')
                    }}
                  >
                    复制全部
                  </Button>
                </div>
                <textarea readOnly rows={Math.min(5, issuedPlain.length)} value={issuedPlain.join('\n')} className="w-full rounded border border-border bg-muted p-2 text-xs" />
              </div>
            )}
          </div>

          {pointCodes.length === 0 ? (
            <EmptyState title="暂无积分兑换码" />
          ) : (
            <>
              <div className="g87-panel g87-table">
                <table className="g88-record-table">
                  <thead>
                    <tr>
                      <th className="g88-check-cell">选</th>
                      <th>兑换码</th>
                      <th>积分</th>
                      <th>备注</th>
                      <th className="g88-status-cell">状态</th>
                      <th>核销用户</th>
                      <th>到期时间</th>
                      <th className="g88-actions-cell">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedPoints.map((c) => (
                      <tr key={c.id}>
                        <td className="g88-check-cell">
                          <Checkbox
                            aria-label={`选择积分码 #${c.id}`}
                            checked={selectedPointIds.includes(c.id)}
                            onCheckedChange={() =>
                              setSelectedPointIds((prev) =>
                                prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id],
                              )
                            }
                          />
                        </td>
                        <td>
                          <span className="g88-hash-note">
                            {c.hint || '••••'} · 原码不可恢复
                          </span>
                        </td>
                        <td className="font-semibold tabular-nums">{c.points}</td>
                        <td>{c.note || '—'}</td>
                        <td className="g88-status-cell">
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
                        <td>{c.redeemed_username || '—'}</td>
                        <td className="tabular-nums">{c.expires_at ? fmtDateTime(c.expires_at) : '—'}</td>
                        <td className="g88-actions-cell">
                          <div className="g88-row-actions">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={c.status === 'disabled' || c.status === 'used'}
                              onClick={() => handleDisablePoints([c.id])}
                            >
                              停用
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={page} pageSize={pageSize} total={pointCodes.length} onPageChange={setPage} onPageSizeChange={setPageSize} />
            </>
          )}
        </TabsContent>

        <TabsContent value="reg" className="g87-stack">
          <div className="g87-panel">
            <div className="g87-toolbar">
              <div className="g87-field w-24">
                <Label htmlFor="rc-cnt">数量</Label>
                <Input id="rc-cnt" type="number" value={genCount} onChange={(e) => setGenCount(e.target.value)} />
              </div>
              <div className="g87-field w-28">
                <Label htmlFor="rc-uses">可用次数 (0=不限)</Label>
                <Input id="rc-uses" type="number" value={genMaxUses} onChange={(e) => setGenMaxUses(e.target.value)} />
              </div>
              <div className="g87-field min-w-[160px] flex-1">
                <Label htmlFor="rc-note">备注</Label>
                <Input id="rc-note" value={genNote} onChange={(e) => setGenNote(e.target.value)} />
              </div>
              <Button disabled={generating} onClick={handleGenerateReg}>
                <Plus className="h-4 w-4" /> 批量签发
              </Button>
            </div>
          </div>

          {regCodes.length === 0 ? (
            <EmptyState title="暂无注册码" />
          ) : (
            <>
              <div className="g87-panel g87-table">
                <table className="g88-record-table">
                  <thead>
                    <tr>
                      <th>注册码</th>
                      <th>使用次数</th>
                      <th>备注</th>
                      <th className="g88-status-cell">状态</th>
                      <th>创建时间</th>
                      <th className="g88-actions-cell">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedRegs.map((rc) => {
                      const key = `r-${rc.id}`
                      const shown = Boolean(revealed[key])
                      return (
                        <tr key={rc.id}>
                          <td>
                            <div className="g88-code">
                              <code className="font-mono">{rc.code ? (shown ? rc.code : maskCode(rc.code)) : '—'}</code>
                              {rc.code && (
                                <div className="g88-code-tools">
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label={shown ? '隐藏注册码' : '显示注册码'}
                                    onClick={() => setRevealed((r) => ({ ...r, [key]: !r[key] }))}
                                  >
                                    {shown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label="复制注册码"
                                    onClick={async () => {
                                      await copyText(rc.code!)
                                      toast.success('已复制注册码')
                                    }}
                                  >
                                    <Copy className="h-3.5 w-3.5" />
                                  </Button>
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="tabular-nums">
                            {rc.used ?? 0} / {rc.max_uses ? rc.max_uses : '不限'}
                          </td>
                          <td>{rc.note || '—'}</td>
                          <td className="g88-status-cell">
                            <Badge variant={rc.enabled !== false ? 'ok' : 'default'}>
                              {rc.enabled !== false ? '启用' : '停用'}
                            </Badge>
                          </td>
                          <td className="tabular-nums">{fmtDateTime(rc.created_at)}</td>
                          <td className="g88-actions-cell">
                            <div className="g88-row-actions">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={async () => {
                                  await apiPut(`/api/admin/reg-codes/${rc.id}`, { enabled: rc.enabled === false })
                                  load()
                                }}
                              >
                                {rc.enabled !== false ? '停用' : '启用'}
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label="删除注册码"
                                onClick={async () => {
                                  await apiDelete(`/api/admin/reg-codes/${rc.id}`)
                                  toast.success('已删除注册码')
                                  load()
                                }}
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
              </div>
              <Pagination page={page} pageSize={pageSize} total={regCodes.length} onPageChange={setPage} onPageSizeChange={setPageSize} />
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
