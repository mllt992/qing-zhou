/**
 * [INPUT]: depends on react, @heroui/react Modal/Button/Input/Switch/TextArea, apiPut, toLocalDatetimeInput, appToast
 * [OUTPUT]: exports AssetEditModal centered dialog for editing server billing, expiry alerts, traffic quota & calibration
 * [POS]: modular asset configuration modal launched from AdminMonitorView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useEffect, useState } from 'react'
import { Button, Input, Modal, Switch, TextArea } from '@heroui/react'
import { apiPut } from '@/api/client'
import { appToast } from '@/components/ui/ToastProvider'
import { toLocalDatetimeInput } from '@/utils/format'

const GB = 1024 * 1024 * 1024

function resetTimeOf(minutes: number) {
  const n = Math.max(0, Math.min(1439, Number(minutes) || 0))
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`
}

function resetMinuteOf(value: string) {
  const [h, m] = String(value || '00:00').split(':').map(Number)
  return Math.max(0, Math.min(1439, (h || 0) * 60 + (m || 0)))
}

export interface AssetEditModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  server: any | null
  onSaved: () => void | Promise<void>
}

export function AssetEditModal({ open, onOpenChange, server, onSaved }: AssetEditModalProps) {
  const [saving, setSaving] = useState(false)
  const [calibrating, setCalibrating] = useState(false)

  const [form, setForm] = useState({
    provider: '',
    location: '',
    spec: '',
    price: 0,
    notes: '',
    probe_enabled: false,
    public_show_traffic: true,
    public_show_price: true,
    expiry_notify_enabled: false,
    expiry_notify_days: 3,
    expiry_notify_mode: 'count' as 'count' | 'daily',
    expiry_notify_count: 1,
    traffic_reset_day: 1,
    traffic_alert_percent: 80,
    traffic_accounting_mode: 'sum' as 'sum' | 'max' | 'rx' | 'tx',
  })
  const [expiry, setExpiry] = useState('')
  const [trafficGB, setTrafficGB] = useState(0)
  const [usedGB, setUsedGB] = useState(0)
  const [resetTime, setResetTime] = useState('00:00')

  useEffect(() => {
    if (!open || !server) return
    setForm({
      provider: server.provider || '',
      location: server.location || '',
      spec: server.spec || '',
      price: server.price || 0,
      notes: server.notes || '',
      probe_enabled: Boolean(server.probe_enabled),
      public_show_traffic: server.public_show_traffic !== false,
      public_show_price: server.public_show_price !== false,
      expiry_notify_enabled: server.expiry_notify_enabled === true,
      expiry_notify_days: server.expiry_notify_days || 3,
      expiry_notify_mode: server.expiry_notify_mode === 'daily' ? 'daily' : 'count',
      expiry_notify_count: server.expiry_notify_count || 1,
      traffic_reset_day: server.traffic_reset_day || 1,
      traffic_alert_percent: server.traffic_alert_percent || 80,
      traffic_accounting_mode: ['sum', 'max', 'rx', 'tx'].includes(server.traffic_accounting_mode)
        ? server.traffic_accounting_mode
        : 'sum',
    })
    setExpiry(toLocalDatetimeInput(server.expiry_date))
    setTrafficGB(Math.round(((server.traffic_limit_bytes || 0) / GB) * 100) / 100)
    setUsedGB(Math.round(((server.month_traffic?.total || 0) / GB) * 100) / 100)
    setResetTime(resetTimeOf(server.traffic_reset_minute))
  }, [open, server])

  async function handleCalibrate() {
    if (!server) return
    setCalibrating(true)
    try {
      await apiPut(`/api/admin/servers/${server.id}/monitor`, {
        traffic_reset_day: form.traffic_reset_day,
        traffic_reset_minute: resetMinuteOf(resetTime),
        traffic_accounting_mode: form.traffic_accounting_mode,
      })
      await apiPut(`/api/admin/servers/${server.id}/traffic-calibration`, {
        used_bytes: Math.round(Math.max(0, usedGB || 0) * GB),
      })
      appToast.success('当前周期流量已校准')
      await onSaved()
    } catch (e: any) {
      appToast.error(e?.message || '校准失败')
    } finally {
      setCalibrating(false)
    }
  }

  async function handleSave() {
    if (!server) return
    if (form.expiry_notify_enabled && !expiry) {
      appToast.error('启用到期提醒前请先填写到期时间')
      return
    }
    setSaving(true)
    try {
      const body: any = { ...form }
      if (server.local) delete body.probe_enabled
      body.expiry_date = expiry ? Math.floor(new Date(expiry).getTime() / 1000) : 0
      body.traffic_limit_bytes = Math.round(Math.max(0, trafficGB || 0) * GB)
      body.traffic_reset_minute = resetMinuteOf(resetTime)
      await apiPut(`/api/admin/servers/${server.id}/monitor`, body)
      appToast.success('保存成功')
      onOpenChange(false)
      await onSaved()
    } catch (e: any) {
      appToast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="lg" placement="center" className="sm:w-full">
          <Modal.Dialog className="max-h-[88vh] w-full max-w-2xl overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="border-b border-separator pb-3 pr-8">
              <Modal.Heading className="text-base font-semibold">
                {server?.local ? '编辑资产信息 · 面板本机' : `编辑资产 · ${server?.name || ''}`}
              </Modal.Heading>
            </Modal.Header>
            <Modal.Body className="min-h-0 flex-1 space-y-4 overflow-y-auto py-4 text-xs">
              {server?.local ? (
                <div className="rounded-xl border border-accent/25 bg-accent-soft/35 px-3 py-2 text-muted">
                  面板本机由面板自采集，无需安装探针。填写到期时间后可开启本机到期提醒。
                </div>
              ) : null}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-muted">提供商</label>
                  <Input value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">位置</label>
                  <Input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">规格</label>
                  <Input value={form.spec} onChange={(e) => setForm({ ...form, spec: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">月费 (¥)</label>
                  <Input
                    type="number"
                    min={0}
                    value={String(form.price)}
                    onChange={(e) => setForm({ ...form, price: Math.max(0, Number(e.target.value) || 0) })}
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-muted">到期时间</label>
                <Input type="datetime-local" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
              </div>

              <div className="space-y-3 border-t border-separator pt-3">
                <div className="font-semibold text-foreground">Telegram 到期提醒</div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">启用提醒</span>
                  <Switch
                    isSelected={form.expiry_notify_enabled}
                    onChange={(v) => setForm({ ...form, expiry_notify_enabled: v })}
                    aria-label="启用到期提醒"
                  />
                </div>
                {form.expiry_notify_enabled ? (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block font-medium text-muted">提前天数</label>
                      <Input
                        type="number"
                        min={1}
                        max={365}
                        value={String(form.expiry_notify_days)}
                        onChange={(e) =>
                          setForm({ ...form, expiry_notify_days: Math.max(1, Number(e.target.value) || 1) })
                        }
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-muted">重复方式</label>
                      <select
                        value={form.expiry_notify_mode}
                        onChange={(e) =>
                          setForm({ ...form, expiry_notify_mode: e.target.value as 'count' | 'daily' })
                        }
                        className="h-10 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                      >
                        <option value="count">每天一次（限次数）</option>
                        <option value="daily">每天提醒直到到期</option>
                      </select>
                    </div>
                    {form.expiry_notify_mode === 'count' ? (
                      <div className="col-span-2">
                        <label className="mb-1 block font-medium text-muted">提醒总次数</label>
                        <Input
                          type="number"
                          min={1}
                          max={365}
                          value={String(form.expiry_notify_count)}
                          onChange={(e) =>
                            setForm({ ...form, expiry_notify_count: Math.max(1, Number(e.target.value) || 1) })
                          }
                        />
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="space-y-3 border-t border-separator pt-3">
                <div className="font-semibold text-foreground">月流量上限与校准</div>
                <div>
                  <label className="mb-1 block font-medium text-muted">月上限 (GB，0 为不限)</label>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={String(trafficGB)}
                    onChange={(e) => setTrafficGB(Math.max(0, Number(e.target.value) || 0))}
                  />
                </div>
                {trafficGB > 0 ? (
                  <div className="space-y-3">
                    <div>
                      <label className="mb-1 block font-medium text-muted">计费口径</label>
                      <select
                        value={form.traffic_accounting_mode}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            traffic_accounting_mode: e.target.value as 'sum' | 'max' | 'rx' | 'tx',
                          })
                        }
                        className="h-10 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                      >
                        <option value="sum">双向合计（IN + OUT）</option>
                        <option value="max">双向取大（MAX IN / OUT）</option>
                        <option value="rx">仅入站（IN）</option>
                        <option value="tx">仅出站（OUT）</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="mb-1 block font-medium text-muted">每月重置日</label>
                        <Input
                          type="number"
                          min={1}
                          max={31}
                          value={String(form.traffic_reset_day)}
                          onChange={(e) =>
                            setForm({ ...form, traffic_reset_day: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })
                          }
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-medium text-muted">重置时间</label>
                        <Input type="time" value={resetTime} onChange={(e) => setResetTime(e.target.value)} />
                      </div>
                      <div>
                        <label className="mb-1 block font-medium text-muted">告警阈值 %</label>
                        <Input
                          type="number"
                          min={1}
                          max={100}
                          value={String(form.traffic_alert_percent)}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              traffic_alert_percent: Math.min(100, Math.max(1, Number(e.target.value) || 80)),
                            })
                          }
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-muted">当前已用校准 (GB)</label>
                      <div className="flex items-center gap-2">
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={String(usedGB)}
                          onChange={(e) => setUsedGB(Math.max(0, Number(e.target.value) || 0))}
                          className="flex-1"
                        />
                        <Button size="sm" variant="secondary" isPending={calibrating} onPress={() => void handleCalibrate()}>
                          校准
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="space-y-2.5 border-t border-separator pt-3">
                <div className="font-semibold text-foreground">首页监控大屏与探针</div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">公开页显示流量</span>
                  <Switch
                    isSelected={form.public_show_traffic}
                    onChange={(v) => setForm({ ...form, public_show_traffic: v })}
                    aria-label="公开页显示流量"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">公开页显示价格</span>
                  <Switch
                    isSelected={form.public_show_price}
                    onChange={(v) => setForm({ ...form, public_show_price: v })}
                    aria-label="公开页显示价格"
                  />
                </div>
                {!server?.local ? (
                  <div className="flex items-center justify-between">
                    <span className="text-muted">启用探针</span>
                    <Switch
                      isSelected={form.probe_enabled}
                      onChange={(v) => setForm({ ...form, probe_enabled: v })}
                      aria-label="启用探针"
                    />
                  </div>
                ) : null}
                <div>
                  <label className="mb-1 block font-medium text-muted">备注</label>
                  <TextArea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
                </div>
              </div>
            </Modal.Body>
            <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
              <Button size="sm" variant="secondary" onPress={() => onOpenChange(false)}>
                取消
              </Button>
              <Button size="sm" variant="primary" isPending={saving} onPress={() => void handleSave()}>
                保存设置
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}
