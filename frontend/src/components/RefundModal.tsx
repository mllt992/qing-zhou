/**
 * [INPUT]: depends on react, Button/Modal/Spinner from @heroui/react, apiGet/apiPost, fmtBytes/fmtTotal, appToast
 * [OUTPUT]: exports RefundModal admin order refund preview and execution dialog
 * [POS]: shared admin refund preview & submission dialog mounted by AdminOrdersView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useEffect, useState } from 'react'
import { Button, Modal, Spinner } from '@heroui/react'
import { apiGet, apiPost } from '@/api/client'
import { fmtBytes, fmtTotal } from '@/utils/format'
import { appToast } from './ui/ToastProvider'

export interface RefundModalProps {
  open: boolean
  orderId: number | null
  onOpenChange: (open: boolean) => void
  onDone: () => void
}

export function RefundModal({ open, orderId, onOpenChange, onDone }: RefundModalProps) {
  const [mode, setMode] = useState<'prorated' | 'full'>('prorated')
  const [preview, setPreview] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  async function fetchPreview(targetId: number, targetMode: 'prorated' | 'full') {
    setLoading(true)
    try {
      const data = await apiGet(`/api/admin/orders/${targetId}/refund-preview?mode=${targetMode}`)
      setPreview(data)
    } catch (err: any) {
      appToast.error(err?.message || '获取退款预览失败')
      setPreview(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (open && orderId) {
      setMode('prorated')
      setPreview(null)
      void fetchPreview(orderId, 'prorated')
    }
  }, [open, orderId])

  function handleModeChange(next: 'prorated' | 'full') {
    if (next === mode || !orderId) return
    setMode(next)
    void fetchPreview(orderId, next)
  }

  async function handleConfirm() {
    if (!orderId) return
    setSubmitting(true)
    try {
      const r = await apiPost<any>(`/api/admin/orders/${orderId}/refund`, { mode })
      appToast.success(`已退款 ${r?.refund_points ?? ''} 积分`)
      onOpenChange(false)
      onDone()
    } catch (err: any) {
      appToast.error(err?.message || '退款失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal isOpen={open} onOpenChange={(v) => !submitting && onOpenChange(v)}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="sm" placement="center">
          <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="pb-2">
              <Modal.Heading className="text-base font-semibold text-foreground">退款确认</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="py-2">
              {loading && !preview ? (
                <div className="flex justify-center py-8">
                  <Spinner />
                </div>
              ) : preview ? (
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between text-muted">
                    <span>商品</span>
                    <strong className="font-semibold text-foreground">{preview.name || '—'}</strong>
                  </div>
                  <div className="flex items-center justify-between text-muted">
                    <span>类型</span>
                    <strong className="font-semibold text-foreground">
                      {preview.type === 'plan' ? '套餐' : '流量包'}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between text-muted">
                    <span>原价</span>
                    <strong className="font-semibold text-foreground tabular-nums">{preview.price_points} 积分</strong>
                  </div>
                  <div className="flex items-center justify-between text-muted">
                    <span>套餐额度</span>
                    <strong className="font-semibold text-foreground tabular-nums">{fmtTotal(preview.total_traffic)}</strong>
                  </div>
                  <div className="flex items-center justify-between text-muted">
                    <span>已用流量</span>
                    <strong className="font-semibold text-foreground tabular-nums">{fmtBytes(preview.used_traffic)}</strong>
                  </div>
                  <div className="flex items-center justify-between text-muted">
                    <span>可退流量</span>
                    <strong className="font-semibold text-foreground tabular-nums">{fmtBytes(preview.refund_traffic)}</strong>
                  </div>
                  {preview.traffic_ratio >= 0 ? (
                    <div className="flex items-center justify-between text-muted">
                      <span>流量剩余比例</span>
                      <strong className="font-semibold text-foreground tabular-nums">
                        {(preview.traffic_ratio * 100).toFixed(1)}%
                      </strong>
                    </div>
                  ) : null}
                  {preview.time_ratio >= 0 ? (
                    <div className="flex items-center justify-between text-muted">
                      <span>时间剩余比例</span>
                      <strong className="font-semibold text-foreground tabular-nums">
                        {(preview.time_ratio * 100).toFixed(1)}%
                      </strong>
                    </div>
                  ) : null}
                  {preview.fee_percent > 0 ? (
                    <div className="flex items-center justify-between text-muted">
                      <span>手续费</span>
                      <strong className="font-semibold text-foreground tabular-nums">{preview.fee_percent}%</strong>
                    </div>
                  ) : null}

                  <div className="flex items-center justify-between pt-1 text-muted">
                    <span>退款方式</span>
                    <div className="inline-flex rounded-xl border border-border bg-surface-secondary p-0.5">
                      {(
                        [
                          { id: 'prorated', label: '按剩余比例' },
                          { id: 'full', label: '全额退' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleModeChange(opt.id)}
                          className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            mode === opt.id
                              ? 'bg-segment text-segment-foreground shadow-xs'
                              : 'text-muted hover:text-foreground'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-baseline justify-between border-t border-separator pt-2.5 text-sm">
                    <span className="font-medium text-foreground">应退积分</span>
                    <span className="font-bold text-success tabular-nums">
                      {preview.refund_points} 积分
                      <span className="ml-1 text-[11px] font-normal text-muted">
                        （{Math.round((preview.ratio || 0) * 100)}%）
                      </span>
                    </span>
                  </div>

                  {preview.already_refunded ? (
                    <p className="pt-1 text-xs font-medium text-warning">该订单已退款。</p>
                  ) : preview.refund_points === 0 ? (
                    <p className="pt-1 text-xs font-medium text-warning">额度已用尽，本次退款为 0 积分（权益仍会撤销）。</p>
                  ) : null}
                </div>
              ) : (
                <div className="py-6 text-center text-xs text-muted">无法加载退款预览</div>
              )}
            </Modal.Body>
            <Modal.Footer className="flex justify-end gap-2 pt-3">
              <Button size="sm" variant="secondary" isDisabled={submitting} onPress={() => onOpenChange(false)}>
                取消
              </Button>
              <Button
                size="sm"
                variant="primary"
                isPending={submitting}
                isDisabled={!preview || Boolean(preview.already_refunded)}
                onPress={() => {
                  void handleConfirm()
                }}
              >
                {submitting ? '处理中...' : '确认退款'}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}
