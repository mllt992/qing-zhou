/**
 * [INPUT]: depends on react, @heroui/react Modal/Button/Spinner, apiGet, PaginationBar, and fmtBytes/fmtDateTime
 * [OUTPUT]: exports AdminAudienceModal component for node/group/server/package subscriber breakdown
 * [POS]: reusable admin modal inspecting deduplicated eligible users and active plan buckets
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Modal, Spinner } from '@heroui/react'
import { RefreshCw, Users } from 'lucide-react'
import { apiGet } from '@/api/client'
import { PaginationBar } from '@/components/PaginationBar'
import { fmtBytes, fmtDateTime } from '@/utils/format'

export type AudienceScope = 'node' | 'group' | 'server' | 'package'

interface AudienceBucket {
  id: number | string
  name?: string
  kind?: string
  used_up: number
  used_down: number
  traffic_limit: number
  expiry_at?: number
}

interface AudienceUser {
  user_id: number
  username: string
  buckets: AudienceBucket[]
}

export interface AdminAudienceModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  scope: AudienceScope
  targetId: number | null
  title?: string
}

export function AdminAudienceModal({
  open,
  onOpenChange,
  scope,
  targetId,
  title = '可用用户明细',
}: AdminAudienceModalProps) {
  const [users, setUsers] = useState<AudienceUser[]>([])
  const [total, setTotal] = useState<number | null>(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const seqRef = useRef(0)

  const load = useCallback(
    async (p: number) => {
      if (!open || !targetId) return
      const seq = ++seqRef.current
      setLoading(true)
      setError('')
      try {
        const data = await apiGet<{ users: AudienceUser[]; total: number }>(
          `/api/admin/stats/audience?scope=${scope}&id=${targetId}&page=${p}`,
        )
        if (seq !== seqRef.current) return
        setUsers(Array.isArray(data?.users) ? data.users : [])
        setTotal(typeof data?.total === 'number' ? data.total : 0)
      } catch (e: any) {
        if (seq === seqRef.current) {
          setError(e?.message || '读取权限失败')
          setUsers([])
        }
      } finally {
        if (seq === seqRef.current) setLoading(false)
      }
    },
    [open, scope, targetId],
  )

  useEffect(() => {
    if (open && targetId) {
      setPage(1)
      void load(1)
    }
  }, [open, scope, targetId, load])

  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="lg" placement="center">
          <Modal.Dialog className="max-h-[86vh] overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="border-b border-separator pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-accent-soft text-accent-soft-foreground">
                  <Users className="h-4 w-4" />
                </span>
                <div>
                  <Modal.Heading className="text-base font-semibold text-foreground">{title}</Modal.Heading>
                  <p className="text-xs text-muted">
                    当前有权限使用：{total === null ? '—' : `${total} 位用户`}（按用户去重，非实时在线数）
                  </p>
                </div>
              </div>
            </Modal.Header>
            <Modal.Body className="overflow-y-auto py-4">
              <p className="mb-3 rounded-xl bg-surface-secondary/70 px-3 py-2 text-xs text-muted">
                下方用量为所列套餐或额度的累计用量，不代表本节点或单台机器上的历史消耗；免费节点可由免费权限直接开放。
              </p>

              {error ? (
                <div className="mb-3 flex items-center justify-between rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                  <span>{error}</span>
                  <Button size="sm" variant="ghost" onPress={() => void load(page)}>
                    <RefreshCw className="h-3.5 w-3.5" />
                    重试
                  </Button>
                </div>
              ) : null}

              {loading ? (
                <div className="flex items-center justify-center py-12">
                  <Spinner />
                </div>
              ) : users.length === 0 && !error ? (
                <div className="py-10 text-center text-xs text-muted">暂无有权限的用户</div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-border">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="bg-surface-secondary/70 text-muted">
                      <tr>
                        <th className="px-3 py-2.5 font-medium">用户</th>
                        <th className="px-3 py-2.5 font-medium">生效套餐 / 额度</th>
                        <th className="px-3 py-2.5 font-medium">累计已用</th>
                        <th className="px-3 py-2.5 font-medium">剩余 / 状态</th>
                        <th className="px-3 py-2.5 font-medium">额度 / 到期</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-separator">
                      {users.map((u) => {
                        const buckets = Array.isArray(u.buckets) ? u.buckets : []
                        if (buckets.length === 0) {
                          return (
                            <tr key={u.user_id} className="hover:bg-surface-secondary/40">
                              <td className="px-3 py-2 font-medium text-foreground">
                                {u.username} <span className="text-muted">(#{u.user_id})</span>
                              </td>
                              <td className="px-3 py-2 text-muted">免费节点权限</td>
                              <td className="px-3 py-2 text-muted">—</td>
                              <td className="px-3 py-2 text-success">免费开放</td>
                              <td className="px-3 py-2 text-muted">—</td>
                            </tr>
                          )
                        }
                        return buckets.map((b, idx) => {
                          const used = (b.used_up || 0) + (b.used_down || 0)
                          const rem = Math.max(0, (b.traffic_limit || 0) - used)
                          return (
                            <tr key={`${u.user_id}-${b.id}-${idx}`} className="hover:bg-surface-secondary/40">
                              <td className="px-3 py-2 font-medium text-foreground whitespace-nowrap">
                                {idx === 0 ? (
                                  <>
                                    {u.username} <span className="text-muted">(#{u.user_id})</span>
                                  </>
                                ) : (
                                  ''
                                )}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap text-foreground">
                                {b.name || (b.kind === 'free' ? '免费流量' : '公共池 / 赠送额度')}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap tabular-nums text-foreground">
                                {fmtBytes(used)}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap tabular-nums text-muted">
                                {b.kind === 'free' ? '不限量 · 免费计量' : `${fmtBytes(rem)} · 生效中`}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap tabular-nums text-muted">
                                {b.kind === 'free' ? '免费计量' : fmtBytes(b.traffic_limit)} ·{' '}
                                {b.expiry_at ? fmtDateTime(b.expiry_at) : '无到期时间'}
                              </td>
                            </tr>
                          )
                        })
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {total && total > 50 ? (
                <PaginationBar
                  className="mt-3"
                  total={total}
                  page={page}
                  pageSize={50}
                  unit="位用户"
                  onPageChange={(next) => {
                    setPage(next)
                    void load(next)
                  }}
                />
              ) : null}
            </Modal.Body>
            <Modal.Footer className="border-t border-separator pt-3">
              <Button size="sm" variant="secondary" onPress={() => onOpenChange(false)}>
                关闭
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}
