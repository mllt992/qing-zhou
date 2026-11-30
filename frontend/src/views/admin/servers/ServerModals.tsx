/**
 * [INPUT]: depends on react, @heroui/react Button/Input/Modal/Spinner/Switch/TextArea, EChartBox, ReuiBlocks, useThemeStore
 * [OUTPUT]: exports ServerFormModal, ComplianceCheckModal, ServerDnsModal, and ServerTrafficDrawer (Modal-based)
 * [POS]: modular centered dialogs and traffic analysis modal backing AdminServersView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useMemo } from 'react'
import { Button, Input, Modal, Spinner, Switch, TextArea } from '@heroui/react'
import type { EChartsOption } from 'echarts'
import { StatusPill } from '@/components/ui/ReuiBlocks'
import { EChartBox } from '@/hooks/useECharts'
import { useThemeStore } from '@/stores/theme'
import { fmtBytes, fmtDate, fmtDateTime, pct } from '@/utils/format'

export function ServerFormModal({
  open,
  onOpenChange,
  editing,
  form,
  setForm,
  keyMode,
  setKeyMode,
  keyOptions,
  keysConfigured,
  keyDir,
  saving,
  testing,
  onSave,
  onTest,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  editing: boolean
  form: any
  setForm: (f: any) => void
  keyMode: 'paste' | 'file'
  setKeyMode: (m: 'paste' | 'file') => void
  keyOptions: { label: string; value: string; disabled?: boolean }[]
  keysConfigured: boolean
  keyDir: string
  saving: boolean
  testing: boolean
  onSave: () => void
  onTest: () => void
}) {
  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="lg" placement="center">
          <Modal.Dialog className="max-h-[90vh] overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="border-b border-separator pb-3">
              <Modal.Heading className="text-base font-semibold">
                {editing ? '编辑服务器' : '添加服务器'}
              </Modal.Heading>
            </Modal.Header>
            <Modal.Body className="space-y-3 overflow-y-auto py-4 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-muted">名称 *</label>
                  <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">SSH 主机 / IP *</label>
                  <Input value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">对外域名（可选）</label>
                  <Input
                    value={form.domain}
                    onChange={(e) => setForm({ ...form, domain: e.target.value })}
                    placeholder="如 hk01.example.com"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">IPv6 订阅地址（可选）</label>
                  <Input value={form.host_v6} onChange={(e) => setForm({ ...form, host_v6: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">IPv6 对外域名（可选）</label>
                  <Input value={form.domain_v6} onChange={(e) => setForm({ ...form, domain_v6: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">SSH 端口</label>
                  <Input
                    type="number"
                    min={1}
                    max={65535}
                    value={String(form.port)}
                    onChange={(e) => setForm({ ...form, port: Number(e.target.value) || 22 })}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 border-t border-separator pt-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-muted">SSH 用户</label>
                  <Input
                    value={form.ssh_user}
                    onChange={(e) => {
                      const v = e.target.value
                      const trim = v.trim()
                      setForm({ ...form, ssh_user: v, use_sudo: trim !== 'root' && trim !== '' })
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">SSH 密码</label>
                  <Input
                    type="password"
                    value={form.ssh_password}
                    onChange={(e) => setForm({ ...form, ssh_password: e.target.value })}
                    placeholder="与密钥二选一"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span>启用 sudo 提权（非 root 用户必选）</span>
                <Switch
                  isSelected={Boolean(form.use_sudo)}
                  onChange={(v) => setForm({ ...form, use_sudo: v })}
                  aria-label="sudo 提权"
                />
              </div>

              {form.use_sudo ? (
                <div>
                  <label className="mb-1 block font-medium text-muted">sudo 密码（留空则走免密 sudo）</label>
                  <Input
                    type="password"
                    value={form.sudo_password}
                    onChange={(e) => setForm({ ...form, sudo_password: e.target.value })}
                  />
                </div>
              ) : null}

              <div className="space-y-2 border-t border-separator pt-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-muted">SSH 私钥来源</span>
                  <div className="flex gap-1 rounded-full bg-surface-secondary p-0.5">
                    <button
                      type="button"
                      onClick={() => setKeyMode('paste')}
                      className={`cursor-pointer rounded-full px-2.5 py-0.5 ${
                        keyMode === 'paste' ? 'bg-segment font-semibold text-segment-foreground' : 'text-muted'
                      }`}
                    >
                      粘贴
                    </button>
                    <button
                      type="button"
                      onClick={() => setKeyMode('file')}
                      className={`cursor-pointer rounded-full px-2.5 py-0.5 ${
                        keyMode === 'file' ? 'bg-segment font-semibold text-segment-foreground' : 'text-muted'
                      }`}
                    >
                      服务器文件
                    </button>
                  </div>
                </div>
                {keyMode === 'paste' ? (
                  <TextArea
                    rows={3}
                    value={form.ssh_key}
                    onChange={(e) => setForm({ ...form, ssh_key: e.target.value })}
                    placeholder="-----BEGIN ... PRIVATE KEY-----"
                  />
                ) : (
                  <div>
                    <select
                      value={form.ssh_key_path}
                      onChange={(e) => setForm({ ...form, ssh_key_path: e.target.value })}
                      className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                    >
                      <option value="">选择私钥文件…</option>
                      {keyOptions.map((o) => (
                        <option key={o.value} value={o.value} disabled={o.disabled}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <div className="mt-1 text-[11px] text-muted">
                      目录：{keyDir || '未配置 QZ_SSH_KEY_DIR'} {keysConfigured ? '' : '（仅支持粘贴私钥）'}
                    </div>
                  </div>
                )}
                <div>
                  <label className="mb-1 block font-medium text-muted">密钥密码（可选）</label>
                  <Input
                    type="password"
                    value={form.ssh_key_pass}
                    onChange={(e) => setForm({ ...form, ssh_key_pass: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 border-t border-separator pt-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-muted">配置路径</label>
                  <Input value={form.config_path} onChange={(e) => setForm({ ...form, config_path: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">systemd 单元</label>
                  <Input value={form.systemd_unit} onChange={(e) => setForm({ ...form, systemd_unit: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">sing-box 二进制路径</label>
                  <Input value={form.sing_box_bin} onChange={(e) => setForm({ ...form, sing_box_bin: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">v2ray API 监听</label>
                  <Input value={form.v2ray_listen} onChange={(e) => setForm({ ...form, v2ray_listen: e.target.value })} />
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span>启用服务器（订阅下发与自动同步）</span>
                <Switch
                  isSelected={Boolean(form.enabled)}
                  onChange={(v) => setForm({ ...form, enabled: v })}
                  aria-label="启用服务器"
                />
              </div>
            </Modal.Body>
            <Modal.Footer className="flex items-center justify-between border-t border-separator pt-3">
              <Button size="sm" variant="outline" isPending={testing} onPress={onTest}>
                测试 SSH 连接
              </Button>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onPress={() => onOpenChange(false)}>
                  取消
                </Button>
                <Button size="sm" variant="primary" isPending={saving} onPress={onSave}>
                  保存
                </Button>
              </div>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}

export function ComplianceCheckModal({
  open,
  onOpenChange,
  running,
  result,
  onRerun,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  running: boolean
  result: any | null
  onRerun: () => void
}) {
  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="lg" placement="center">
          <Modal.Dialog className="max-h-[85vh] overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="border-b border-separator pb-3">
              <Modal.Heading className="text-base font-semibold">合规检测</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="space-y-3 overflow-y-auto py-4 text-xs">
              <p className="text-muted">
                按服务商常见规则检查公网未鉴权代理与公开端口暴露；只读检测，不会修改任何配置。
              </p>
              {running ? (
                <div className="flex justify-center py-10">
                  <Spinner />
                </div>
              ) : result ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill status={result.counts?.high ? 'offline' : 'online'} label={`高危 ${result.counts?.high || 0}`} />
                    <StatusPill status={result.counts?.medium ? 'warning' : 'info'} label={`中危 ${result.counts?.medium || 0}`} />
                    <StatusPill status="info" label={`低危 ${result.counts?.low || 0}`} />
                    <span className="ml-auto text-muted">检测于 {fmtDateTime(result.checked_at)}</span>
                    <Button size="sm" variant="outline" onPress={onRerun}>
                      重新检测
                    </Button>
                  </div>
                  <div className="space-y-2.5">
                    {(result.servers || []).map((s: any) => (
                      <div key={s.server_id} className="rounded-xl border border-border bg-surface-secondary/40 p-3">
                        <div className="mb-1.5 flex items-center justify-between">
                          <span className="font-semibold text-foreground">
                            {s.name} <span className="font-normal text-muted">({s.host})</span>
                          </span>
                          <StatusPill
                            status={s.findings?.length ? 'warning' : 'online'}
                            label={s.findings?.length ? `${s.findings.length} 项需关注` : '未发现问题'}
                          />
                        </div>
                        {(s.findings || []).map((f: any, idx: number) => (
                          <div key={idx} className="mt-1.5 rounded-lg border border-border bg-surface p-2">
                            <div className="font-semibold text-foreground">
                              [{f.severity}] {f.title}
                            </div>
                            <div className="text-muted">{f.detail}</div>
                            <div className="text-accent">建议：{f.fix}</div>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </>
              ) : null}
            </Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}

export function ServerDnsModal({
  open,
  onOpenChange,
  server,
  cfZones,
  cfConfigured,
  zonesLoading,
  dnsForm,
  setDnsForm,
  dnsResult,
  saving,
  deleting,
  onSubmit,
  onClear,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  server: any | null
  cfZones: any[]
  cfConfigured: boolean
  zonesLoading: boolean
  dnsForm: any
  setDnsForm: (f: any) => void
  dnsResult: any | null
  saving: boolean
  deleting: boolean
  onSubmit: () => void
  onClear: () => void
}) {
  const hasV4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(String(server?.host || '').trim())
  const hasV6 = /:/.test(String(server?.host_v6 || '').trim())

  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="md" placement="center">
          <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="border-b border-separator pb-3">
              <Modal.Heading className="text-base font-semibold">配置子域名 · {server?.name || ''}</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="space-y-3 py-4 text-xs">
              {zonesLoading ? (
                <div className="flex justify-center py-6">
                  <Spinner />
                </div>
              ) : (
                <>
                  {!cfConfigured ? (
                    <div className="rounded-xl border border-warning/35 bg-warning/10 p-2.5 text-warning">
                      未配置 Cloudflare Token，仅支持关闭下方同步开关后手动填写已解析域名。
                    </div>
                  ) : null}
                  {cfZones.length ? (
                    <div className="flex items-center gap-2">
                      <Input
                        value={dnsForm.prefix}
                        onChange={(e) => {
                          const p = e.target.value.trim().toLowerCase().replace(/[^a-z0-9-]/g, '')
                          const z = dnsForm.zone
                          setDnsForm({
                            ...dnsForm,
                            prefix: e.target.value,
                            ...(p && z ? { domain: `${p}.${z}`, ...(hasV6 ? { domain_v6: `${p}-v6.${z}` } : {}) } : {}),
                          })
                        }}
                        placeholder="前缀，如 hk01"
                        className="flex-1"
                      />
                      <select
                        value={dnsForm.zone}
                        onChange={(e) => {
                          const z = e.target.value
                          const p = dnsForm.prefix.trim().toLowerCase().replace(/[^a-z0-9-]/g, '')
                          setDnsForm({
                            ...dnsForm,
                            zone: z,
                            ...(p && z ? { domain: `${p}.${z}`, ...(hasV6 ? { domain_v6: `${p}-v6.${z}` } : {}) } : {}),
                          })
                        }}
                        className="h-9 w-44 rounded-xl border border-field-border bg-field-background px-2.5 text-xs text-field-foreground"
                      >
                        {cfZones.map((z) => (
                          <option key={z.name} value={z.name}>
                            {z.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                  <div>
                    <label className="mb-1 block font-medium text-muted">主子域名</label>
                    <Input value={dnsForm.domain} onChange={(e) => setDnsForm({ ...dnsForm, domain: e.target.value })} />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>写入 Cloudflare IPv4 (A → {server?.host || '—'})</span>
                    <Switch
                      isSelected={dnsForm.sync_v4}
                      isDisabled={!hasV4}
                      onChange={(v) => setDnsForm({ ...dnsForm, sync_v4: v })}
                      aria-label="写入 IPv4"
                    />
                  </div>
                  {hasV6 ? (
                    <>
                      <div className="flex items-center justify-between">
                        <span>写入 Cloudflare IPv6 (AAAA → {server?.host_v6})</span>
                        <Switch
                          isSelected={dnsForm.sync_v6}
                          onChange={(v) => setDnsForm({ ...dnsForm, sync_v6: v })}
                          aria-label="写入 IPv6"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-medium text-muted">独立 IPv6 子域名（可选）</label>
                        <Input
                          value={dnsForm.domain_v6}
                          onChange={(e) => setDnsForm({ ...dnsForm, domain_v6: e.target.value })}
                        />
                      </div>
                    </>
                  ) : null}
                  {dnsResult ? (
                    <div className="rounded-xl border border-success/35 bg-success/10 p-2.5 text-success">
                      已同步完成 {(dnsResult.results || []).map((r: any) => `${r.type} ${r.name}`).join('、')}
                    </div>
                  ) : null}
                </>
              )}
            </Modal.Body>
            <Modal.Footer className="flex items-center justify-between border-t border-separator pt-3">
              <div>
                {server?.domain || server?.domain_v6 ? (
                  <Button size="sm" variant="danger-soft" isPending={deleting} onPress={onClear}>
                    清除子域名
                  </Button>
                ) : null}
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onPress={() => onOpenChange(false)}>
                  关闭
                </Button>
                <Button size="sm" variant="primary" isPending={saving} onPress={onSubmit}>
                  保存并同步 DNS
                </Button>
              </div>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}

const ACCOUNTING_MODE_LABELS: Record<string, string> = {
  sum: '双向合计',
  max: '取大单向',
  rx: '仅入站',
  tx: '仅出站',
}

export function ServerTrafficDrawer({
  open,
  onOpenChange,
  loading,
  analysis,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  loading: boolean
  analysis: any | null
}) {
  const isDark = useThemeStore((s) => s.colorMode) === 'dark'

  const option = useMemo<EChartsOption | null>(() => {
    const rows = analysis?.daily || []
    if (!rows.length) return null

    const labelColor = isDark ? '#9ca3af' : '#71717a'
    const gridColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)'
    const maxBytes = Math.max(1, ...rows.map((d: any) => Math.max((d.rx || 0) + (d.tx || 0), d.total || 0)))

    const KiB = 1024
    const MiB = KiB * 1024
    const GiB = MiB * 1024
    const TiB = GiB * 1024
    const { div, unit } =
      maxBytes >= TiB
        ? { div: TiB, unit: 'TB' }
        : maxBytes >= GiB
          ? { div: GiB, unit: 'GB' }
          : maxBytes >= MiB
            ? { div: MiB, unit: 'MB' }
            : maxBytes >= KiB
              ? { div: KiB, unit: 'KB' }
              : { div: 1, unit: 'B' }

    const toUnit = (val: number) => Number(((val || 0) / div).toFixed(3))

    return {
      grid: { left: 8, right: 16, top: 14, bottom: 6, containLabel: true },
      tooltip: {
        trigger: 'axis',
        backgroundColor: isDark ? 'rgba(22, 22, 26, 0.94)' : 'rgba(255, 255, 255, 0.96)',
        borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.08)',
        borderWidth: 1,
        padding: [10, 12],
        textStyle: { color: isDark ? '#fafafa' : '#18181b', fontSize: 12 },
        axisPointer: {
          type: 'shadow',
          shadowStyle: { color: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.03)' },
        },
        formatter: (params: any) => {
          const list = Array.isArray(params) ? params : [params]
          const idx = list[0]?.dataIndex ?? 0
          const row = rows[idx]
          if (!row) return ''
          return [
            `<div style="font-weight:600;margin-bottom:6px">${String(row.date || '')}</div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;margin:2px 0"><span style="color:${labelColor}"><span style="display:inline-block;width:7px;height:7px;border-radius:99px;background:#3b82f6;margin-right:6px"></span>入站 IN</span><b>${fmtBytes(row.rx)}</b></div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;margin:2px 0"><span style="color:${labelColor}"><span style="display:inline-block;width:7px;height:7px;border-radius:99px;background:#10b981;margin-right:6px"></span>出站 OUT</span><b>${fmtBytes(row.tx)}</b></div>`,
            `<div style="display:flex;justify-content:space-between;gap:16px;margin-top:6px;padding-top:5px;border-top:1px solid ${gridColor}"><span style="color:${labelColor}"><span style="display:inline-block;width:7px;height:7px;border-radius:99px;background:#f59e0b;margin-right:6px"></span>计费量</span><b>${fmtBytes(row.total)}</b></div>`,
          ].join('')
        },
      },
      legend: { show: false },
      xAxis: {
        type: 'category',
        data: rows.map((d: any) => String(d.date || '').slice(5)),
        axisLabel: { color: labelColor, fontSize: 11, hideOverlap: true },
        axisLine: { lineStyle: { color: gridColor } },
        axisTick: { show: false },
      },
      yAxis: {
        type: 'value',
        splitNumber: 4,
        splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
        axisLabel: {
          color: labelColor,
          fontSize: 11,
          formatter: (v: number) => (v === 0 ? '0' : `${Number(v.toFixed(2))} ${unit}`),
        },
      },
      series: [
        {
          name: 'IN',
          type: 'bar',
          stack: 'phy',
          barMaxWidth: 18,
          data: rows.map((d: any) => toUnit(d.rx)),
          itemStyle: { color: '#3b82f6' },
        },
        {
          name: 'OUT',
          type: 'bar',
          stack: 'phy',
          barMaxWidth: 18,
          data: rows.map((d: any) => toUnit(d.tx)),
          itemStyle: { color: '#10b981', borderRadius: [3, 3, 0, 0] },
        },
        {
          name: '计费量',
          type: 'line',
          smooth: true,
          showSymbol: rows.length <= 14,
          symbolSize: 5,
          lineStyle: { width: 2, color: '#f59e0b' },
          itemStyle: { color: '#f59e0b' },
          data: rows.map((d: any) => toUnit(d.total)),
        },
      ],
    }
  }, [analysis, isDark])

  const tPct = analysis ? pct(analysis.usage?.total || 0, analysis.limit_bytes || 0) : 0
  const rem = analysis ? Math.max(0, (analysis.limit_bytes || 0) - (analysis.usage?.total || 0)) : 0
  const modeLabel = analysis?.accounting_mode ? ACCOUNTING_MODE_LABELS[analysis.accounting_mode] || analysis.accounting_mode : ''
  const barTone = tPct > 95 ? 'bg-danger' : tPct > 80 ? 'bg-warning' : 'bg-accent'

  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="lg" placement="center" className="sm:w-full">
          <Modal.Dialog className="max-h-[88vh] w-full max-w-3xl overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="border-b border-separator pb-3 pr-8">
              <Modal.Heading className="text-base font-semibold">
                周期流量分析 {analysis?.server_name ? `· ${analysis.server_name}` : ''}
              </Modal.Heading>
              {analysis ? (
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  {analysis.cycle_start && analysis.next_reset ? (
                    <span className="tabular-nums">
                      计费周期：{fmtDate(analysis.cycle_start)} 至 {fmtDate(analysis.next_reset)}
                    </span>
                  ) : null}
                  {modeLabel ? (
                    <span className="rounded-full border border-border bg-surface-secondary/70 px-2 py-0.5 text-[11px] font-medium text-foreground">
                      {modeLabel}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </Modal.Header>
            <Modal.Body className="min-h-0 flex-1 space-y-4 overflow-y-auto py-4 text-xs">
              {loading ? (
                <div className="flex justify-center py-14">
                  <Spinner />
                </div>
              ) : analysis ? (
                <>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-border bg-surface-secondary/50 p-3">
                      <div className="text-muted">本周期已用</div>
                      <div className="mt-1 text-base font-bold tabular-nums text-foreground">
                        {fmtBytes(analysis.usage?.total)}
                      </div>
                      <div className="mt-1 text-[11px] tabular-nums text-muted">
                        ↓ {fmtBytes(analysis.usage?.rx)} · ↑ {fmtBytes(analysis.usage?.tx)}
                      </div>
                    </div>
                    <div className="rounded-xl border border-border bg-surface-secondary/50 p-3">
                      <div className="text-muted">剩余流量</div>
                      <div className="mt-1 text-base font-bold tabular-nums text-foreground">
                        {analysis.limit_bytes > 0 ? fmtBytes(rem) : '未设上限'}
                      </div>
                      <div className="mt-1 text-[11px] tabular-nums text-muted">
                        {analysis.limit_bytes > 0 ? `配额 ${fmtBytes(analysis.limit_bytes)}` : '不限制总量'}
                      </div>
                    </div>
                    <div className="rounded-xl border border-border bg-surface-secondary/50 p-3">
                      <div className="text-muted">近期日均</div>
                      <div className="mt-1 text-base font-bold tabular-nums text-foreground">
                        {analysis.projection?.available ? fmtBytes(analysis.projection.daily_rate_bytes) : '—'}
                      </div>
                    </div>
                    <div className="rounded-xl border border-border bg-surface-secondary/50 p-3">
                      <div className="text-muted">预计还可新增</div>
                      <div className="mt-1 text-base font-bold tabular-nums text-success">
                        {analysis.projection?.available ? `${analysis.projection.estimated_additional_users} 人` : '—'}
                      </div>
                    </div>
                  </div>

                  {!analysis.projection?.available && analysis.projection?.reason ? (
                    <div className="rounded-xl border border-border bg-surface-secondary/35 px-3 py-2 text-[11px] text-muted">
                      {analysis.projection.reason}
                    </div>
                  ) : null}

                  {analysis.limit_bytes > 0 ? (
                    <div className="rounded-xl border border-border bg-surface-secondary/40 p-3">
                      <div className="flex justify-between">
                        <span>周期额度消耗</span>
                        <strong className="tabular-nums">{tPct.toFixed(1)}%</strong>
                      </div>
                      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface">
                        <div className={`h-full transition-all ${barTone}`} style={{ width: `${Math.min(100, tPct)}%` }} />
                      </div>
                    </div>
                  ) : null}

                  <div className="rounded-2xl border border-border bg-surface-secondary/35 p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-foreground">每日流量趋势</span>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full bg-[#3b82f6]" />
                          入站 IN
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full bg-[#10b981]" />
                          出站 OUT
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-2 w-2 rounded-full bg-[#f59e0b]" />
                          计费量
                        </span>
                      </div>
                    </div>
                    {option ? (
                      <EChartBox option={option} style={{ height: 280 }} />
                    ) : (
                      <div className="py-12 text-center text-muted">当前周期暂无每日流量采样</div>
                    )}
                  </div>

                  {analysis.attribution?.sources?.length ? (
                    <div className="space-y-2 border-t border-separator pt-3">
                      <div className="font-semibold text-foreground">用户流量归因 Top</div>
                      <div className="space-y-1.5">
                        {analysis.attribution.sources.slice(0, 15).map((src: any, idx: number) => (
                          <div
                            key={src.user_id || idx}
                            className="flex items-center justify-between rounded-xl border border-border/60 bg-surface-secondary/40 px-3 py-2"
                          >
                            <span className="flex items-center gap-2">
                              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-surface px-1 text-[11px] font-semibold tabular-nums text-muted">
                                #{idx + 1}
                              </span>
                              <strong className="text-foreground">{src.username || src.name}</strong>
                            </span>
                            <span className="tabular-nums text-muted">
                              {fmtBytes(src.total)}（↑ {fmtBytes(src.up)} / ↓ {fmtBytes(src.down)}）
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </>
              ) : null}
            </Modal.Body>
            <Modal.Footer className="flex justify-end border-t border-separator pt-3">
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
