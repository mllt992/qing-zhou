/**
 * [INPUT]: depends on react, react-router-dom, @heroui/react Button/Input/SearchField/Switch, InboundEditModal, applyInboundToggle, apiGet/apiPost/apiPut/apiDelete
 * [OUTPUT]: exports InboundsTab managing machine-grouped inbounds, batch enable/delete, protocol presets, TLS/port checks, and Realm
 * [POS]: Inbounds tab inside AdminSingboxView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Input, SearchField, Switch } from '@heroui/react'
import { ArrowDown, ArrowUp, Compass, Copy, Edit3, Plus, ShieldCheck, Trash2, Wifi } from 'lucide-react'
import { apiDelete, apiGet, apiPost, apiPut } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { SectionCard, StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { applyInboundToggle } from '@/utils/inboundBatch'
import { scenarioForInbound } from '@/utils/setupWizard'
import { InboundEditModal } from './InboundEditModal'
import {
  INBOUND_PRESETS,
  TLS_PROBE_QUIC,
  jp,
  maskHost,
  normFlow,
  realmFields,
  versionAtLeast,
} from './shared'

const blankIe = () => ({
  id: 0,
  type: 'vless',
  tag: '',
  listen: '::',
  listen_port: 443,
  tls_id: 0,
  server_id: 0,
  enabled: true,
  tfo: false,
  mptcp: false,
  cc: 'bbr',
  zero_rtt: false,
  up_mbps: 0,
  down_mbps: 0,
  obfs_type: '',
  obfs_password: '',
  obfs_min_packet: 0,
  obfs_max_packet: 0,
  bbr_profile: '',
  disable_chrome_parrot: false,
  hop_interval: '',
  hop_interval_max: '',
  masquerade: '',
  realm_enabled: false,
  realm_server_url: '',
  realm_token: '',
  realm_id: '',
  realm_stun: '',
  realm_ip_version: '',
  net: 'tcp',
  ws_path: '/',
  ws_host: '',
  ws_early_data: 0,
  grpc_service: '',
  grpc_multi: false,
  ss_method: '2022-blake3-aes-128-gcm',
  flow: 'xtls-rprx-vision',
  anytls_idle_check: 0,
  anytls_idle_timeout: 0,
  anytls_min_idle: 0,
  anytls_padding_mode: 'default' as 'default' | 'random' | 'custom',
  anytls_padding_scheme: '',
  mux: false,
  brutal: false,
  brutal_up: 0,
  brutal_down: 0,
  upstream_inbound_id: 0,
  egress_id: 0,
})

export function InboundsTab({
  machines,
  inbounds,
  tlsList,
  egresses,
  nodeVersions,
  realmMinVersion,
  showIp,
  onReload,
  onPollSync,
  chainSourceId,
  setChainSourceId,
  externalOpenRequest,
  clearExternalOpenRequest,
}: {
  machines: any[]
  inbounds: any[]
  tlsList: any[]
  egresses: any[]
  nodeVersions: Record<number, string>
  realmMinVersion: string
  showIp: boolean
  onReload: () => Promise<void>
  onPollSync: () => void
  chainSourceId: number
  setChainSourceId: (id: number) => void
  externalOpenRequest: { tag: string; serverId: number } | null
  clearExternalOpenRequest: () => void
}) {
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [checkedIds, setCheckedIds] = useState<Set<number>>(new Set())
  const [batchBusy, setBatchBusy] = useState(false)
  const [portResult, setPortResult] = useState<Record<number, any>>({})
  const [tlsCheck, setTlsCheck] = useState<Record<number, any>>({})

  const [showModal, setShowModal] = useState(false)
  const [ie, setIe] = useState(blankIe)
  const [saving, setSaving] = useState(false)
  const [quickCertLoading, setQuickCertLoading] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState<{ mode: 'single' | 'batch'; id?: number; msg: string } | null>(null)

  useEffect(() => {
    if (!externalOpenRequest) return
    clearExternalOpenRequest()
    const next = blankIe()
    next.tag = externalOpenRequest.tag
    next.server_id = externalOpenRequest.serverId
    setIe(next)
    setShowModal(true)
  }, [externalOpenRequest, clearExternalOpenRequest])

  const dispHost = (h: string) => (showIp ? h : maskHost(h))

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase()
    return machines
      .map((m) => {
        const all = inbounds.filter((n) => (n.server_id || 0) === m.id)
        const items = q
          ? all.filter((n) => String(n.tag || '').toLowerCase().includes(q) || String(n.type || '').toLowerCase().includes(q))
          : all
        return { machine: m, items, total: all.length, enabledCount: all.filter((n) => n.enabled).length }
      })
      .filter((g) => !q || g.items.length > 0)
  }, [machines, inbounds, search])

  const realmNodeVer = nodeVersions[ie.server_id || 0] || ''
  const realmSupported = versionAtLeast(realmNodeVer, realmMinVersion)

  function openInbound(n?: any, clone = false, presetServerId = 0) {
    setChainSourceId(0)
    if (n) {
      const o = jp(n.options)
      const tr = o.transport || {}
      const mx = o.multiplex || {}
      const br = mx.brutal || {}
      const obfs = o.obfs || {}
      setIe({
        id: clone ? 0 : n.id,
        type: n.type,
        tag: clone ? `${n.tag}-copy` : n.tag,
        listen: n.listen || '::',
        listen_port: n.listen_port,
        tls_id: n.tls_id || 0,
        server_id: n.server_id || 0,
        enabled: clone ? false : n.enabled,
        tfo: Boolean(o.tcp_fast_open),
        mptcp: Boolean(o.tcp_multi_path),
        cc: o.congestion_control || 'bbr',
        zero_rtt: Boolean(o.zero_rtt_handshake),
        up_mbps: o.up_mbps || 0,
        down_mbps: o.down_mbps || 0,
        obfs_type: obfs.type || (obfs.password ? 'salamander' : ''),
        obfs_password: obfs.password || '',
        obfs_min_packet: obfs.min_packet_size || 0,
        obfs_max_packet: obfs.max_packet_size || 0,
        bbr_profile: o.bbr_profile || '',
        disable_chrome_parrot: Boolean(o.disable_chrome_parrot),
        hop_interval: o.hop_interval || '',
        hop_interval_max: o.hop_interval_max || '',
        masquerade: typeof o.masquerade === 'string' ? o.masquerade : o.masquerade?.url || '',
        ...realmFields(o.realm),
        net: tr.type || 'tcp',
        ws_path: tr.path || '/',
        ws_host: tr.host || '',
        ws_early_data: tr.max_early_data || 0,
        grpc_service: tr.service_name || '',
        grpc_multi: Boolean(tr.multi_mode),
        ss_method: o.method || '2022-blake3-aes-128-gcm',
        flow: normFlow(o.flow),
        anytls_idle_check: o.idle_session_check_interval || 0,
        anytls_idle_timeout: o.idle_session_timeout || 0,
        anytls_min_idle: o.min_idle_session || 0,
        anytls_padding_mode: Array.isArray(o.padding_scheme) && o.padding_scheme.length > 0 ? 'custom' : 'default',
        anytls_padding_scheme: Array.isArray(o.padding_scheme) ? o.padding_scheme.join('\n') : '',
        mux: Boolean(mx.enabled),
        brutal: Boolean(br.enabled),
        brutal_up: br.up_mbps || 0,
        brutal_down: br.down_mbps || 0,
        upstream_inbound_id: n.upstream_inbound_id || 0,
        egress_id: n.egress_id || 0,
      })
    } else {
      const next = blankIe()
      next.server_id = presetServerId
      setIe(next)
    }
    setShowModal(true)
  }

  async function saveInbound() {
    if (ie.type === 'hysteria2' && ie.obfs_type && !ie.obfs_password.trim()) {
      appToast.error('启用 Hysteria2 混淆时必须填写混淆密码')
      return
    }
    if (ie.type === 'hysteria2' && ie.realm_enabled && (!realmSupported || !ie.realm_server_url.trim() || !ie.realm_id.trim())) {
      appToast.error('Realm 未满足版本要求或未填写服务地址/ID')
      return
    }
    setSaving(true)
    try {
      const o: any = { tcp_fast_open: ie.tfo, tcp_multi_path: ie.mptcp }
      if (ie.type === 'vless') o.flow = ie.flow
      if (ie.type === 'tuic') {
        o.congestion_control = ie.cc
        o.zero_rtt_handshake = ie.zero_rtt
      }
      if (ie.type === 'hysteria2' || ie.type === 'hysteria') {
        if (ie.up_mbps) o.up_mbps = ie.up_mbps
        if (ie.down_mbps) o.down_mbps = ie.down_mbps
      }
      if (ie.type === 'hysteria2') {
        const obfsPassword = ie.obfs_password.trim()
        if (ie.obfs_type && obfsPassword) {
          const obfs: any = { type: ie.obfs_type, password: obfsPassword }
          if (ie.obfs_type === 'gecko') {
            if (ie.obfs_min_packet > 0) obfs.min_packet_size = ie.obfs_min_packet
            if (ie.obfs_max_packet > 0) obfs.max_packet_size = ie.obfs_max_packet
          }
          o.obfs = obfs
        }
        if (ie.bbr_profile) o.bbr_profile = ie.bbr_profile
        if (ie.disable_chrome_parrot) o.disable_chrome_parrot = true
        if (ie.hop_interval) o.hop_interval = ie.hop_interval
        if (ie.hop_interval_max) o.hop_interval_max = ie.hop_interval_max
        if (ie.masquerade) o.masquerade = ie.masquerade
        if (ie.realm_enabled) {
          const realm: any = { server_url: ie.realm_server_url.trim(), realm_id: ie.realm_id.trim() }
          if (ie.realm_token.trim()) realm.token = ie.realm_token.trim()
          const stuns = ie.realm_stun.split(/[\n,]/).map((s) => s.trim()).filter(Boolean)
          if (stuns.length) realm.stun_servers = stuns
          if (ie.realm_ip_version === '4' || ie.realm_ip_version === '6') realm.ip_version = Number(ie.realm_ip_version)
          o.realm = realm
        }
      }
      if (ie.type === 'shadowsocks') o.method = ie.ss_method
      if (ie.type === 'anytls') {
        if (ie.anytls_idle_check) o.idle_session_check_interval = ie.anytls_idle_check
        if (ie.anytls_idle_timeout) o.idle_session_timeout = ie.anytls_idle_timeout
        if (ie.anytls_min_idle) o.min_idle_session = ie.anytls_min_idle
        if (ie.anytls_padding_mode !== 'default') {
          const lines = String(ie.anytls_padding_scheme || '')
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean)
          if (lines.length > 0) o.padding_scheme = lines
        }
      }
      if (['vless', 'vmess', 'trojan'].includes(ie.type)) {
        if (ie.net !== 'tcp') {
          o.transport = { type: ie.net }
          if (ie.net === 'ws' || ie.net === 'httpupgrade') {
            o.transport.path = ie.ws_path || '/'
            if (ie.ws_host) o.transport.host = ie.ws_host
            if (ie.ws_early_data > 0) {
              o.transport.max_early_data = ie.ws_early_data
              o.transport.early_data_header_name = 'Sec-WebSocket-Protocol'
            }
          }
          if (ie.net === 'grpc') {
            o.transport.service_name = ie.grpc_service || ''
            o.transport.multi_mode = ie.grpc_multi
          }
        }
        if (ie.mux) {
          o.multiplex = { enabled: true }
          if (ie.brutal) o.multiplex.brutal = { enabled: true, up_mbps: ie.brutal_up, down_mbps: ie.brutal_down }
        }
      }
      const body = {
        type: ie.type,
        tag: ie.tag,
        listen: ie.listen || '::',
        listen_port: ie.listen_port,
        tls_id: ie.type === 'shadowsocks' ? 0 : ie.tls_id || 0,
        server_id: ie.server_id || 0,
        enabled: ie.enabled,
        upstream_inbound_id: ie.upstream_inbound_id || 0,
        egress_id: ie.egress_id || 0,
        options: JSON.stringify(o),
      }
      const created = ie.id
        ? await apiPut<any>(`/api/admin/sb/inbounds/${ie.id}`, body)
        : await apiPost<any>('/api/admin/sb/inbounds', body)
      if (chainSourceId && created?.id) {
        const src = inbounds.find((x) => x.id === chainSourceId)
        if (src) {
          await apiPut(`/api/admin/sb/inbounds/${src.id}`, {
            type: src.type,
            tag: src.tag,
            listen: src.listen || '::',
            listen_port: src.listen_port,
            tls_id: src.tls_id,
            server_id: src.server_id,
            enabled: src.enabled,
            upstream_inbound_id: created.id,
            options: JSON.stringify(jp(src.options)),
          })
        }
      }
      setChainSourceId(0)
      appToast.success('已保存，配置推送中…')
      setShowModal(false)
      await onReload()
      onPollSync()
    } catch (e: any) {
      appToast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function batchToggle(enable: boolean) {
    const targets = inbounds.filter((n) => checkedIds.has(n.id))
    if (!targets.length || batchBusy) return
    setBatchBusy(true)
    try {
      const res = await applyInboundToggle(targets, enable, (n) =>
        apiPut(`/api/admin/sb/inbounds/${n.id}`, {
          type: n.type,
          tag: n.tag,
          listen: n.listen || '::',
          listen_port: n.listen_port,
          tls_id: n.tls_id,
          server_id: n.server_id,
          enabled: enable,
          upstream_inbound_id: n.upstream_inbound_id || 0,
          options: JSON.stringify(jp(n.options)),
        }),
      )
      setCheckedIds(new Set(res.failures.map((f) => f.id)))
      appToast.success(`${res.updated} 个入站已更新`)
      await onReload()
      if (res.updated) onPollSync()
    } finally {
      setBatchBusy(false)
    }
  }

  async function executeDelete() {
    if (!deleteConfirm) return
    const target = deleteConfirm
    setDeleteConfirm(null)
    if (target.mode === 'single' && target.id) {
      try {
        await apiDelete(`/api/admin/sb/inbounds/${target.id}`)
        appToast.success('已删除入站')
        await onReload()
        onPollSync()
      } catch (e: any) {
        appToast.error(e?.message || '删除失败')
      }
    } else if (target.mode === 'batch') {
      let ok = 0
      for (const id of [...checkedIds]) {
        try {
          await apiDelete(`/api/admin/sb/inbounds/${id}`)
          ok++
        } catch {}
      }
      setCheckedIds(new Set())
      appToast.success(`已删除 ${ok} 个入站`)
      await onReload()
      onPollSync()
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <SearchField aria-label="搜索入站" value={search} onChange={setSearch} className="w-56">
            <Input placeholder="搜索入站 Tag 或协议..." />
          </SearchField>
          <select
            value=""
            onChange={(e) => {
              const p = INBOUND_PRESETS[e.target.value]
              if (!p) return
              setChainSourceId(0)
              setIe({ ...blankIe(), ...p.patch })
              setShowModal(true)
            }}
            className="h-9 rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
          >
            <option value="">一键协议模板…</option>
            {Object.entries(INBOUND_PRESETS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {checkedIds.size ? (
            <>
              <Button size="sm" variant="secondary" isPending={batchBusy} onPress={() => void batchToggle(true)}>
                批量启用 ({checkedIds.size})
              </Button>
              <Button size="sm" variant="outline" isPending={batchBusy} onPress={() => void batchToggle(false)}>
                批量禁用
              </Button>
              <Button
                size="sm"
                variant="danger-soft"
                onPress={() =>
                  setDeleteConfirm({
                    mode: 'batch',
                    msg: `确定批量删除选中的 ${checkedIds.size} 个入站？绑定它们的自建节点会一并移除。`,
                  })
                }
              >
                批量删除
              </Button>
            </>
          ) : null}
          <Button size="sm" variant="primary" onPress={() => openInbound()}>
            <Plus className="h-3.5 w-3.5" />
            添加入站
          </Button>
        </div>
      </div>

      {groups.map((g) => (
        <SectionCard
          key={g.machine.id}
          title={g.machine.name}
          subtitle={`启用 ${g.enabledCount} / ${g.total}${showIp && !g.machine.isLocal ? ` · ${g.machine.host}` : ''}`}
          extra={
            <Button size="sm" variant="outline" onPress={() => openInbound(undefined, false, g.machine.id)}>
              + 入站
            </Button>
          }
        >
          {g.items.length === 0 ? (
            <div className="py-5 text-center text-xs text-muted">该机器暂无入站</div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {g.items.map((r: any, idx: number) => {
                const tls = tlsList.find((t) => t.id === r.tls_id)
                const canWizard = Boolean(r.server_id && scenarioForInbound(r, tls || null))
                const showCheckBtn = (Boolean(r.tls_id) || jp(r.options)?.tls?.enabled) && !TLS_PROBE_QUIC.includes(r.type)
                const pr = portResult[r.id]
                const tc = tlsCheck[r.id]
                return (
                  <div
                    key={r.id}
                    className={`flex flex-col gap-2 rounded-2xl border border-border bg-surface-secondary/40 p-3.5 text-xs ${
                      !r.enabled ? 'opacity-65' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checkedIds.has(r.id)}
                        onChange={() =>
                          setCheckedIds((prev) => {
                            const next = new Set(prev)
                            next.has(r.id) ? next.delete(r.id) : next.add(r.id)
                            return next
                          })
                        }
                      />
                      <strong className="truncate text-sm text-foreground">{r.tag}</strong>
                      <StatusPill status="info" label={`${String(r.type).toUpperCase()} :${r.listen_port}`} />
                      <span className="flex-1" />
                      <Switch
                        isSelected={Boolean(r.enabled)}
                        onChange={async (v) => {
                          try {
                            await apiPut(`/api/admin/sb/inbounds/${r.id}`, {
                              type: r.type,
                              tag: r.tag,
                              listen: r.listen || '::',
                              listen_port: r.listen_port,
                              tls_id: r.tls_id,
                              server_id: r.server_id,
                              enabled: v,
                              upstream_inbound_id: r.upstream_inbound_id || 0,
                              options: JSON.stringify(jp(r.options)),
                            })
                            await onReload()
                            onPollSync()
                          } catch (e: any) {
                            appToast.error(e?.message || '更新失败')
                          }
                        }}
                        aria-label="启用入站"
                      />
                    </div>

                    <div className="text-muted">
                      TLS：{tls ? tls.name : '无'}
                      {r.egress_id ? ` · 出口：${egresses.find((e) => e.id === r.egress_id)?.name || r.egress_id}` : ''}
                    </div>
                    {r.tls_warning ? <div className="text-[11px] text-warning">{r.tls_warning}</div> : null}
                    {pr ? (
                      <div className={`text-[11px] ${pr.reachable ? 'text-success' : 'text-danger'}`}>
                        端口测试：{pr.reachable ? `连通 ${Math.round(pr.ms || 0)}ms` : pr.error || '不可达'}
                      </div>
                    ) : null}
                    {tc ? (
                      <div className={`text-[11px] ${tc.status === 'ok' ? 'text-success' : tc.status === 'warning' ? 'text-warning' : 'text-danger'}`}>
                        TLS 握手：{tc.status}
                      </div>
                    ) : null}

                    <div className="mt-auto flex flex-wrap items-center gap-1 border-t border-separator pt-2">
                      <Button size="sm" variant="outline" onPress={() => openInbound(r)}>
                        <Edit3 className="h-3.5 w-3.5" />
                        编辑
                      </Button>
                      <Button size="sm" variant="outline" onPress={() => openInbound(r, true)}>
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                      {canWizard ? (
                        <Button size="sm" variant="outline" onPress={() => navigate(`/admin/setup?inbound=${r.id}`)}>
                          <Compass className="h-3.5 w-3.5" />
                        </Button>
                      ) : null}
                      <span title="检测端口连通">
                        <Button
                          isIconOnly
                          size="sm"
                          variant="outline"
                          aria-label="检测端口"
                          onPress={async () => {
                            try {
                              const res = await apiGet(`/api/admin/sb/port-check?server_id=${r.server_id || 0}&port=${r.listen_port}`)
                              setPortResult((prev) => ({ ...prev, [r.id]: res }))
                            } catch (e: any) {
                              setPortResult((prev) => ({ ...prev, [r.id]: { reachable: false, error: e?.message } }))
                            }
                          }}
                        >
                          <Wifi className="h-3.5 w-3.5" />
                        </Button>
                      </span>
                      {showCheckBtn ? (
                        <span title="验证 TLS 握手">
                          <Button
                            isIconOnly
                            size="sm"
                            variant="outline"
                            aria-label="验证 TLS"
                            onPress={async () => {
                              try {
                                const res = await apiPost(`/api/admin/sb/inbounds/${r.id}/tls-check`, {})
                                setTlsCheck((prev) => ({ ...prev, [r.id]: res }))
                              } catch (e: any) {
                                appToast.error(e?.message || '检测失败')
                              }
                            }}
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                          </Button>
                        </span>
                      ) : null}
                      <Button
                        size="sm"
                        variant="danger-soft"
                        onPress={() => {
                          const refs = inbounds.filter((i) => i.upstream_inbound_id === r.id)
                          setDeleteConfirm({
                            mode: 'single',
                            id: r.id,
                            msg: refs.length
                              ? `${refs.map((x) => x.tag).join('、')} 正以它为落地，删除后将退回直连。确定继续？`
                              : `确定删除入站「${r.tag}」吗？`,
                          })
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                      <span className="ml-auto flex gap-1">
                        <Button
                          isIconOnly
                          size="sm"
                          variant="outline"
                          isDisabled={idx === 0}
                          aria-label="上移"
                          onPress={async () => {
                            const arr = [...inbounds]
                            const i = arr.findIndex((x) => x.id === g.items[idx].id)
                            const j = arr.findIndex((x) => x.id === g.items[idx - 1].id)
                            if (i >= 0 && j >= 0) {
                              ;[arr[i], arr[j]] = [arr[j], arr[i]]
                              await apiPost('/api/admin/sb/inbounds/reorder', { ids: arr.map((x) => x.id) })
                              await onReload()
                            }
                          }}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          isIconOnly
                          size="sm"
                          variant="outline"
                          isDisabled={idx === g.items.length - 1}
                          aria-label="下移"
                          onPress={async () => {
                            const arr = [...inbounds]
                            const i = arr.findIndex((x) => x.id === g.items[idx].id)
                            const j = arr.findIndex((x) => x.id === g.items[idx + 1].id)
                            if (i >= 0 && j >= 0) {
                              ;[arr[i], arr[j]] = [arr[j], arr[i]]
                              await apiPost('/api/admin/sb/inbounds/reorder', { ids: arr.map((x) => x.id) })
                              await onReload()
                            }
                          }}
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </SectionCard>
      ))}

      <InboundEditModal
        open={showModal}
        onOpenChange={(v) => {
          setShowModal(v)
          if (!v) setChainSourceId(0)
        }}
        ie={ie}
        setIe={setIe}
        machines={machines}
        tlsList={tlsList}
        inbounds={inbounds}
        egresses={egresses}
        dispHost={dispHost}
        realmMinVersion={realmMinVersion}
        realmSupported={realmSupported}
        quickCertLoading={quickCertLoading}
        setQuickCertLoading={setQuickCertLoading}
        saving={saving}
        onSave={saveInbound}
        onReload={onReload}
      />

      <ConfirmModal
        open={deleteConfirm !== null}
        onOpenChange={(v) => !v && setDeleteConfirm(null)}
        title="确认删除入站"
        description={deleteConfirm?.msg || ''}
        confirmText="确认删除"
        tone="danger"
        onConfirm={executeDelete}
      />
    </div>
  )
}
