/**
 * [INPUT]: depends on react, react-router-dom, @heroui/react Button/Spinner/Switch, RelayMeteringPanel, ServerModals, ConfirmModal, ReuiBlocks, apiGet/apiList/apiPost/apiPut/apiDelete
 * [OUTPUT]: exports AdminServersView remote SSH node manager, TCP/kernel diagnostics, Cloudflare subdomain tool, and upgrade runner
 * [POS]: admin route /admin/servers
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Spinner, Switch } from '@heroui/react'
import { Activity, ArrowLeft, ArrowRight, Compass, Cpu, Globe, Plus, RefreshCw, ShieldCheck, Trash2, Wifi } from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost, apiPut } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { BentoMetricCard, StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { fmtDateTime } from '@/utils/format'
import { RelayMeteringPanel } from './servers/RelayMeteringPanel'
import {
  ComplianceCheckModal,
  ServerDnsModal,
  ServerFormModal,
  ServerTrafficDrawer,
} from './servers/ServerModals'

function shortVer(v?: string) {
  if (!v) return '—'
  const idx = v.indexOf('+')
  return idx < 0 ? v : `${v.slice(0, idx)}+qz`
}

const mkForm = () => ({
  name: '',
  host: '',
  domain: '',
  host_v6: '',
  domain_v6: '',
  port: 22,
  ssh_user: 'root',
  ssh_password: '',
  ssh_key: '',
  ssh_key_pass: '',
  use_sudo: false,
  sudo_password: '',
  ssh_key_path: '',
  config_path: '/etc/sing-box/config.json',
  systemd_unit: 'sing-box',
  sing_box_bin: '/usr/local/bin/sing-box',
  v2ray_listen: '127.0.0.1:18080',
  enabled: true,
})

export function AdminServersView() {
  const navigate = useNavigate()
  const [servers, setServers] = useState<any[]>([])
  const [versions, setVersions] = useState<any[]>([])
  const [minSupported, setMinSupported] = useState('1.12.0')
  const [loading, setLoading] = useState(true)
  const [verLoading, setVerLoading] = useState(false)
  const [tcpChecking, setTcpChecking] = useState(false)
  const [tcp, setTcp] = useState<Record<number, { state: 'checking' | 'ok' | 'blocked'; ms?: number; error?: string }>>({})

  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState<any | null>(null)
  const [form, setForm] = useState(mkForm)
  const [keyMode, setKeyMode] = useState<'paste' | 'file'>('paste')
  const [keyFiles, setKeyFiles] = useState<any[]>([])
  const [keyDir, setKeyDir] = useState('')
  const [keysConfigured, setKeysConfigured] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)

  const [showCompliance, setShowCompliance] = useState(false)
  const [complianceRunning, setComplianceRunning] = useState(false)
  const [complianceRes, setComplianceRes] = useState<any | null>(null)

  const [dnsServer, setDnsServer] = useState<any | null>(null)
  const [cfZones, setCfZones] = useState<any[]>([])
  const [cfConfigured, setCfConfigured] = useState(false)
  const [zonesLoading, setZonesLoading] = useState(false)
  const [dnsForm, setDnsForm] = useState({
    prefix: '',
    zone: '',
    domain: '',
    domain_v6: '',
    sync_v4: true,
    sync_v6: false,
    cleanup_old: true,
  })
  const [dnsResult, setDnsResult] = useState<any | null>(null)
  const [dnsSaving, setDnsSaving] = useState(false)
  const [dnsDeleting, setDnsDeleting] = useState(false)
  const [dnsOverwriteOpen, setDnsOverwriteOpen] = useState(false)

  const [trafficOpen, setTrafficOpen] = useState(false)
  const [trafficLoading, setTrafficLoading] = useState(false)
  const [trafficAnalysis, setTrafficAnalysis] = useState<any | null>(null)

  const [confirmAction, setConfirmAction] = useState<{
    kind: 'upgrade' | 'clearKey' | 'delete' | 'clearDns'
    target: any
  } | null>(null)
  const mountedRef = useRef(true)

  const loadVersions = useCallback(async () => {
    try {
      const d = await apiGet<any>('/api/admin/nodes/singbox')
      if (!mountedRef.current) return
      setVersions(d?.nodes || [])
      if (d?.min_supported) setMinSupported(d.min_supported)
    } catch {}
  }, [])

  const checkTcp = useCallback(async (s: any) => {
    setTcp((prev) => ({ ...prev, [s.id]: { state: 'checking' } }))
    try {
      const r = await apiGet<any>(`/api/admin/sb/port-check?server_id=${s.id}&port=${s.port || 22}`)
      setTcp((prev) => ({
        ...prev,
        [s.id]: r?.reachable ? { state: 'ok', ms: r.ms } : { state: 'blocked', error: r?.error },
      }))
    } catch (e: any) {
      setTcp((prev) => ({ ...prev, [s.id]: { state: 'blocked', error: e?.message } }))
    }
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const list = await apiList('/api/admin/servers')
      if (!mountedRef.current) return
      setServers(list)
      return list
    } catch {
      return []
    } finally {
      if (mountedRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void (async () => {
      const list = (await load()) || []
      void loadVersions()
      if (list.length) {
        setTcpChecking(true)
        await Promise.all(list.map((s: any) => checkTcp(s)))
        if (mountedRef.current) setTcpChecking(false)
      }
    })()
    return () => {
      mountedRef.current = false
    }
  }, [load, loadVersions, checkTcp])

  const extraVers = useMemo(
    () => versions.filter((v) => v.server_id === 0 || !servers.some((s) => s.id === v.server_id)),
    [versions, servers],
  )
  const badKernelCount = useMemo(
    () => versions.filter((v) => v.too_old || (v.version && !v.has_v2ray_api)).length,
    [versions],
  )
  const blockedCount = useMemo(
    () => servers.filter((s) => tcp[s.id]?.state === 'blocked').length,
    [servers, tcp],
  )

  async function openForm(s?: any) {
    setEditing(s || null)
    if (s) {
      setForm({
        name: s.name || '',
        host: s.host || '',
        domain: s.domain || '',
        host_v6: s.host_v6 || '',
        domain_v6: s.domain_v6 || '',
        port: s.port || 22,
        ssh_user: s.ssh_user || 'root',
        ssh_password: '',
        ssh_key: '',
        ssh_key_pass: s.ssh_key_pass || '',
        use_sudo: s.use_sudo ?? false,
        sudo_password: s.sudo_password || '',
        ssh_key_path: s.ssh_key_path || '',
        config_path: s.config_path || '/etc/sing-box/config.json',
        systemd_unit: s.systemd_unit || 'sing-box',
        sing_box_bin: s.sing_box_bin || '/usr/local/bin/sing-box',
        v2ray_listen: s.v2ray_listen || '127.0.0.1:18080',
        enabled: s.enabled ?? true,
      })
      setKeyMode(s.ssh_key_path ? 'file' : 'paste')
    } else {
      setForm(mkForm())
      setKeyMode('paste')
    }
    setShowForm(true)
    try {
      const r = await apiGet<any>('/api/admin/ssh-keys')
      setKeyFiles(r?.files || [])
      setKeyDir(r?.dir || '')
      setKeysConfigured(Boolean(r?.configured))
    } catch {
      setKeyFiles([])
      setKeysConfigured(false)
    }
  }

  async function saveServer() {
    setSaving(true)
    try {
      const b: any = { ...form }
      if (!b.ssh_password) delete b.ssh_password
      if (!b.ssh_key) delete b.ssh_key
      if (!b.use_sudo) b.sudo_password = ''
      if (keyMode === 'paste') b.ssh_key_path = ''
      else delete b.ssh_key
      if (editing) await apiPut(`/api/admin/servers/${editing.id}`, b)
      else await apiPost('/api/admin/servers', b)
      appToast.success('保存成功')
      setShowForm(false)
      await load()
    } catch (e: any) {
      appToast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function openDns(s: any) {
    setDnsServer(s)
    setDnsResult(null)
    setDnsForm({
      prefix: '',
      zone: '',
      domain: s.domain || '',
      domain_v6: s.domain_v6 || '',
      sync_v4: /^(\d{1,3}\.){3}\d{1,3}$/.test(String(s.host || '').trim()),
      sync_v6: /:/.test(String(s.host_v6 || '').trim()),
      cleanup_old: true,
    })
    setZonesLoading(true)
    try {
      const r = await apiGet<any>('/api/admin/cf/zones')
      setCfConfigured(Boolean(r?.configured))
      const zones: any[] = r?.zones || []
      setCfZones(zones)
      const dom = String(s.domain || '').trim().toLowerCase()
      const hit = zones.find((z: any) => dom === z.name || dom.endsWith(`.${z.name}`))
      const nextZone = hit?.name || zones[0]?.name || ''
      const nextPrefix = hit && dom.endsWith(`.${hit.name}`) ? dom.slice(0, dom.length - hit.name.length - 1) : ''
      if (nextZone || nextPrefix) {
        setDnsForm((prev: any) => ({
          ...prev,
          zone: prev.zone || nextZone,
          prefix: prev.prefix || nextPrefix,
        }))
      }
    } catch {
      setCfConfigured(false)
      setCfZones([])
    } finally {
      setZonesLoading(false)
    }
  }

  async function submitDns(overwrite: boolean) {
    if (!dnsServer) return
    setDnsSaving(true)
    try {
      const res = await apiPost<any>(`/api/admin/servers/${dnsServer.id}/dns`, {
        domain: dnsForm.domain.trim(),
        domain_v6: dnsForm.domain_v6.trim(),
        sync_v4: dnsForm.sync_v4,
        sync_v6: dnsForm.sync_v6,
        overwrite,
        cleanup_old: dnsForm.cleanup_old,
      })
      setDnsResult(res)
      appToast.success('子域名已保存并同步')
      await load()
    } catch (e: any) {
      if (!overwrite && (e?.status === 409 || String(e?.message || '').includes('已存在'))) {
        setDnsOverwriteOpen(true)
      } else {
        appToast.error(e?.message || '保存失败')
      }
    } finally {
      setDnsSaving(false)
    }
  }

  async function runConfirmAction() {
    if (!confirmAction) return
    const { kind, target } = confirmAction
    setConfirmAction(null)
    try {
      if (kind === 'delete') {
        await apiDelete(`/api/admin/servers/${target.id}`)
        appToast.success('已删除服务器')
        await load()
      } else if (kind === 'clearKey') {
        const r = await apiPost<any>(`/api/admin/servers/${target.id}/clear-host-key`)
        appToast.success(r?.message || '已重新信任主机密钥')
        await load()
      } else if (kind === 'clearDns') {
        setDnsDeleting(true)
        await apiDelete(`/api/admin/servers/${target.id}/dns?delete_cf=1`)
        appToast.success('已清除子域名')
        setDnsServer(null)
        await load()
      } else if (kind === 'upgrade') {
        await apiPost(`/api/admin/nodes/${target.server_id}/singbox/upgrade`)
        appToast.info('已开始后台安装 sing-box')
        for (let i = 0; i < 60; i++) {
          await new Promise((r) => setTimeout(r, 4000))
          if (!mountedRef.current) return
          const d = await apiGet<any>('/api/admin/nodes/singbox')
          setVersions(d?.nodes || [])
          const row = (d?.nodes || []).find((v: any) => v.server_id === target.server_id)
          if (row && !row.upgrading) {
            if (row.upgrade_error) appToast.error('内核安装失败')
            else appToast.success(`内核安装完成：${row.version || ''}`)
            break
          }
        }
      }
    } catch (e: any) {
      appToast.error(e?.message || '操作失败')
    } finally {
      setDnsDeleting(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">服务器管理</h2>
          <p className="mt-0.5 text-xs text-muted">远程落地/中转机器管理、SSH 接管、内核检测及周期流量归因分析。</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            isPending={complianceRunning}
            onPress={async () => {
              setShowCompliance(true)
              setComplianceRunning(true)
              try {
                setComplianceRes(await apiPost('/api/admin/compliance/check'))
              } catch (e: any) {
                appToast.error(e?.message || '检测失败')
              } finally {
                setComplianceRunning(false)
              }
            }}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            合规检测
          </Button>
          <Button size="sm" variant="primary" onPress={() => void openForm()}>
            <Plus className="h-3.5 w-3.5" />
            添加服务器
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <BentoMetricCard label="全部远程服务器" value={String(servers.length)} />
        <BentoMetricCard label="已启用" value={String(servers.filter((s) => s.enabled).length)} badge="在线纳管" badgeTone="success" />
        <BentoMetricCard label="探针开启" value={String(servers.filter((s) => s.probe_enabled).length)} />
        <BentoMetricCard
          label="内核 / 统计异常"
          value={String(badKernelCount)}
          badge={badKernelCount ? '需关注' : '正常'}
          badgeTone={badKernelCount ? 'danger' : 'neutral'}
        />
        <BentoMetricCard
          label="TCP 疑似阻断"
          value={String(blockedCount)}
          badge={blockedCount ? '异常' : '畅通'}
          badgeTone={blockedCount ? 'danger' : 'neutral'}
        />
      </div>

      <RelayMeteringPanel />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="text-sm font-semibold text-foreground">服务器列表</span>
          <span className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-muted">
            内核要求 ≥ {minSupported}
          </span>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            isPending={tcpChecking}
            onPress={async () => {
              setTcpChecking(true)
              await Promise.all(servers.map((s) => checkTcp(s)))
              setTcpChecking(false)
            }}
          >
            <Wifi className="h-3.5 w-3.5" />
            检测 TCP 连通
          </Button>
          <Button
            size="sm"
            variant="secondary"
            isPending={verLoading}
            onPress={async () => {
              setVerLoading(true)
              try {
                await apiPost('/api/admin/nodes/singbox/refresh')
                await new Promise((r) => setTimeout(r, 2500))
                await loadVersions()
              } finally {
                setVerLoading(false)
              }
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重测内核版本
          </Button>
        </div>
      </div>

      {loading && !servers.length && !extraVers.length ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : servers.length === 0 && extraVers.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface py-12 text-center text-xs text-muted">
          暂无服务器，点击「添加服务器」开始部署
        </div>
      ) : (
        <div className="space-y-3">
          {servers.map((s, idx) => {
            const ver = versions.find((v) => v.server_id === s.id)
            const tcpState = tcp[s.id]
            return (
              <div
                key={s.id}
                className={`grid grid-cols-1 overflow-hidden rounded-[20px] border border-border bg-surface shadow-surface lg:grid-cols-[1.05fr_1fr] ${
                  !s.enabled ? 'opacity-65' : ''
                }`}
              >
                <div className="flex flex-col gap-3 p-4">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-surface-secondary font-mono text-[11px] font-semibold">
                      {idx + 1}
                    </span>
                    <strong className="truncate text-base text-foreground">{s.name}</strong>
                    {!s.enabled ? <StatusPill status="warning" label="已禁用" /> : null}
                    <span className="flex-1" />
                    <Button
                      isIconOnly
                      size="sm"
                      variant="outline"
                      isDisabled={idx === 0}
                      aria-label="前移"
                      onPress={async () => {
                        const next = [...servers]
                        ;[next[idx], next[idx - 1]] = [next[idx - 1], next[idx]]
                        setServers(next)
                        await apiPost('/api/admin/servers/reorder', { ids: next.map((x) => x.id) }).catch(() => {})
                      }}
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      isIconOnly
                      size="sm"
                      variant="outline"
                      isDisabled={idx === servers.length - 1}
                      aria-label="后移"
                      onPress={async () => {
                        const next = [...servers]
                        ;[next[idx], next[idx + 1]] = [next[idx + 1], next[idx]]
                        setServers(next)
                        await apiPost('/api/admin/servers/reorder', { ids: next.map((x) => x.id) }).catch(() => {})
                      }}
                    >
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                    <Switch
                      isSelected={Boolean(s.enabled)}
                      onChange={async (v) => {
                        setServers((prev) => prev.map((x) => (x.id === s.id ? { ...x, enabled: v } : x)))
                        try {
                          await apiPut(`/api/admin/servers/${s.id}`, { enabled: v })
                          appToast.success(v ? '已启用' : '已禁用')
                        } catch (e: any) {
                          setServers((prev) => prev.map((x) => (x.id === s.id ? { ...x, enabled: !v } : x)))
                          appToast.error(e?.message || '更新失败')
                        }
                      }}
                      aria-label="启用服务器"
                    />
                  </div>

                  <div className="space-y-1 text-xs">
                    <div>
                      <span className="text-muted">SSH 主机：</span>
                      <code className="font-mono text-foreground">{s.host}:{s.port}</code>
                    </div>
                    <div>
                      <span className="text-muted">对外域名：</span>
                      <span className={s.domain ? 'font-mono text-success' : 'text-muted'}>
                        {s.domain || '未绑定（使用 IP）'}
                      </span>
                    </div>
                    {s.domain_v6 || s.host_v6 ? (
                      <div>
                        <span className="text-muted">IPv6：</span>
                        <span className="font-mono text-foreground">{s.domain_v6 || s.host_v6}</span>
                      </div>
                    ) : null}
                  </div>

                  <div className="mt-auto flex flex-wrap gap-1.5 border-t border-separator pt-3">
                    <Button
                      size="sm"
                      variant="primary"
                      onPress={async () => {
                        setTrafficOpen(true)
                        setTrafficLoading(true)
                        try {
                          setTrafficAnalysis(await apiGet(`/api/admin/monitor/servers/${s.id}/traffic-analysis`))
                        } catch (e: any) {
                          appToast.error(e?.message || '加载失败')
                        } finally {
                          setTrafficLoading(false)
                        }
                      }}
                    >
                      <Activity className="h-3.5 w-3.5" />
                      流量分析
                    </Button>
                    <Button size="sm" variant="secondary" onPress={() => navigate(`/admin/setup?server=${s.id}`)}>
                      <Compass className="h-3.5 w-3.5" />
                      向导
                    </Button>
                    <Button size="sm" variant="outline" onPress={() => void openDns(s)}>
                      <Globe className="h-3.5 w-3.5" />
                      子域名
                    </Button>
                    <Button size="sm" variant="outline" onPress={() => void openForm(s)}>
                      编辑
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onPress={async () => {
                        try {
                          await apiPost(`/api/admin/servers/${s.id}/rebuild`)
                          appToast.success('配置已重建下发')
                        } catch (e: any) {
                          appToast.error(e?.message || '下发失败')
                        }
                      }}
                    >
                      重建推送
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onPress={() => setConfirmAction({ kind: 'clearKey', target: s })}
                    >
                      清主机密钥
                    </Button>
                    <Button
                      size="sm"
                      variant="danger-soft"
                      onPress={() => setConfirmAction({ kind: 'delete', target: s })}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                <div className="flex flex-col gap-2 border-t border-separator bg-surface-secondary/40 p-4 text-xs lg:border-t-0 lg:border-l">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-foreground">运行状态</span>
                    <StatusPill
                      status={
                        tcpState?.state === 'blocked' || ver?.error || ver?.too_old
                          ? 'offline'
                          : ver?.version
                            ? 'online'
                            : 'info'
                      }
                      label={
                        tcpState?.state === 'blocked' || ver?.error
                          ? '存在异常'
                          : ver?.version
                            ? '运行正常'
                            : '待检测'
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between border-b border-separator py-1.5">
                    <span className="text-muted">TCP 连通</span>
                    <span className="flex items-center gap-2">
                      <span
                        className={
                          tcpState?.state === 'ok'
                            ? 'text-success font-medium'
                            : tcpState?.state === 'blocked'
                              ? 'text-danger font-medium'
                              : 'text-muted'
                        }
                      >
                        {tcpState?.state === 'ok'
                          ? `连通 · ${Math.round(tcpState.ms || 0)}ms`
                          : tcpState?.state === 'blocked'
                            ? '疑似阻断'
                            : '未检测'}
                      </span>
                      <button type="button" onClick={() => void checkTcp(s)} className="cursor-pointer text-accent hover:underline">
                        重测
                      </button>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator py-1.5">
                    <span className="text-muted">sing-box 内核</span>
                    <span className="flex items-center gap-2">
                      <code className="font-mono font-semibold text-foreground">{shortVer(ver?.version)}</code>
                      <Button
                        size="sm"
                        variant="outline"
                        isPending={Boolean(ver?.upgrading)}
                        onPress={() =>
                          setConfirmAction({
                            kind: 'upgrade',
                            target: { server_id: s.id, name: s.name },
                          })
                        }
                      >
                        <Cpu className="h-3.5 w-3.5" />
                        {ver?.upgrading ? '安装中' : ver?.version ? '重装内核' : '安装内核'}
                      </Button>
                    </span>
                  </div>
                  {ver?.error ? <div className="text-danger">探测失败：{ver.error}</div> : null}
                  {ver?.upgrade_error ? <div className="font-mono text-[11px] text-danger">{ver.upgrade_error}</div> : null}
                  {ver?.checked_at ? <div className="mt-auto text-[11px] text-muted">检测于 {fmtDateTime(ver.checked_at)}</div> : null}
                </div>
              </div>
            )
          })}

          {extraVers.map((n) => (
            <div key={`x${n.server_id}`} className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-border bg-surface p-4 text-xs shadow-surface">
              <div>
                <div className="flex items-center gap-2">
                  <strong className="text-sm text-foreground">{n.name || '面板本机'}</strong>
                  <StatusPill status="info" label={n.server_id === 0 ? '面板本机' : '未登记'} />
                </div>
                <div className="mt-1 text-muted">内核版本：<code className="font-mono">{shortVer(n.version)}</code></div>
              </div>
              <Button
                size="sm"
                variant="primary"
                isPending={Boolean(n.upgrading)}
                onPress={() => setConfirmAction({ kind: 'upgrade', target: n })}
              >
                {n.upgrading ? '安装中' : n.version ? '重装内核' : '安装 sing-box'}
              </Button>
            </div>
          ))}
        </div>
      )}

      <ServerFormModal
        open={showForm}
        onOpenChange={setShowForm}
        editing={Boolean(editing)}
        form={form}
        setForm={setForm}
        keyMode={keyMode}
        setKeyMode={setKeyMode}
        keyOptions={keyFiles.map((f) => ({
          label: f.name + (!f.readable ? '（不可读）' : !f.mode_ok ? '（权限过松）' : ''),
          value: f.name,
          disabled: !f.readable,
        }))}
        keysConfigured={keysConfigured}
        keyDir={keyDir}
        saving={saving}
        testing={testing}
        onSave={() => void saveServer()}
        onTest={async () => {
          if (!editing?.id) {
            appToast.warning('请先保存服务器后再测试')
            return
          }
          setTesting(true)
          try {
            await apiPost(`/api/admin/servers/${editing.id}/test`)
            appToast.success('SSH 连接成功')
          } catch (e: any) {
            appToast.error(e?.message || '连接失败')
          } finally {
            setTesting(false)
          }
        }}
      />

      <ComplianceCheckModal
        open={showCompliance}
        onOpenChange={setShowCompliance}
        running={complianceRunning}
        result={complianceRes}
        onRerun={async () => {
          setComplianceRunning(true)
          try {
            setComplianceRes(await apiPost('/api/admin/compliance/check'))
          } finally {
            setComplianceRunning(false)
          }
        }}
      />

      <ServerDnsModal
        open={Boolean(dnsServer)}
        onOpenChange={(v) => !v && setDnsServer(null)}
        server={dnsServer}
        cfZones={cfZones}
        cfConfigured={cfConfigured}
        zonesLoading={zonesLoading}
        dnsForm={dnsForm}
        setDnsForm={setDnsForm}
        dnsResult={dnsResult}
        saving={dnsSaving}
        deleting={dnsDeleting}
        onSubmit={() => void submitDns(false)}
        onClear={() => setConfirmAction({ kind: 'clearDns', target: dnsServer })}
      />

      <ServerTrafficDrawer open={trafficOpen} onOpenChange={setTrafficOpen} loading={trafficLoading} analysis={trafficAnalysis} />

      <ConfirmModal
        open={dnsOverwriteOpen}
        onOpenChange={setDnsOverwriteOpen}
        title="Cloudflare 已存在同名解析"
        description="确认将该记录覆盖指向当前服务器（灰云仅 DNS）吗？"
        confirmText="确认覆盖"
        onConfirm={() => {
          setDnsOverwriteOpen(false)
          return submitDns(true)
        }}
      />

      <ConfirmModal
        open={confirmAction !== null}
        onOpenChange={(v) => !v && setConfirmAction(null)}
        title={
          confirmAction?.kind === 'delete'
            ? '确认删除服务器'
            : confirmAction?.kind === 'clearKey'
              ? '清除已固定的 SSH 主机密钥？'
              : confirmAction?.kind === 'clearDns'
                ? '清除服务器子域名'
                : '确认重装 sing-box 内核'
        }
        description={
          confirmAction?.kind === 'delete'
            ? `确定删除服务器「${confirmAction.target?.name || ''}」？`
            : confirmAction?.kind === 'clearKey'
              ? `面板将忘记「${confirmAction.target?.name || ''}」的 SSH 主机密钥并在下次连接时重新记录。`
              : confirmAction?.kind === 'clearDns'
                ? '将清空绑定域名并删除 Cloudflare 上由轻舟创建的托管记录。'
                : `将在「${confirmAction?.target?.name || ''}」安装面板发布的 sing-box 并短暂重启服务。`
        }
        confirmText="确认执行"
        tone={confirmAction?.kind === 'delete' || confirmAction?.kind === 'clearDns' ? 'danger' : 'warning'}
        onConfirm={runConfirmAction}
      />
    </div>
  )
}
