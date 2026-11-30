/**
 * [INPUT]: depends on react, react-router-dom, @heroui/react Button/Spinner, setupWizard utils, SetupStepPanels, ConfirmModal, SectionCard, apiGet/apiList/apiPost/apiPut
 * [OUTPUT]: exports AdminSetupView step-by-step protocol deployment & inbound editing wizard
 * [POS]: admin route /admin/setup
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Button, Spinner } from '@heroui/react'
import { Check, ChevronLeft, ChevronRight, Compass } from 'lucide-react'
import { apiGet, apiList, apiPost, apiPut } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { SectionCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import {
  QUIC_TYPES,
  SCENARIOS,
  STEP_TITLES,
  canChooseCertMode,
  certCoversDomain,
  defaultUseRealCert,
  inboundOptions,
  matchingCertTls,
  matchingCerts,
  scenarioByKey,
  scenarioForInbound,
  splitDomain,
  tlsServerName,
  visibleSteps,
  type Scenario,
  type StepKey,
} from '@/utils/setupWizard'
import { SetupStepPanels } from './setup/SetupStepPanels'

export function AdminSetupView() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  const [loading, setLoading] = useState(true)
  const [servers, setServers] = useState<any[]>([])
  const [certs, setCerts] = useState<any[]>([])
  const [tlsList, setTlsList] = useState<any[]>([])
  const [inbounds, setInbounds] = useState<any[]>([])
  const [zones, setZones] = useState<any[]>([])
  const [cfConfigured, setCfConfigured] = useState(false)
  const [acmeInstalled, setAcmeInstalled] = useState(false)

  const [scenarioKey, setScenarioKey] = useState('https-proxy')
  const [useRealCert, setUseRealCert] = useState(true)
  const [cur, setCur] = useState<StepKey>('goal')
  const [reached, setReached] = useState(0)
  const [editingId, setEditingId] = useState(0)
  const [showEditPicker, setShowEditPicker] = useState(false)

  const [serverId, setServerId] = useState<number | null>(null)
  const [domain, setDomain] = useState('')
  const [prefix, setPrefix] = useState('')
  const [zone, setZone] = useState('')
  const [syncV6, setSyncV6] = useState(false)
  const [certId, setCertId] = useState(0)
  const [tlsId, setTlsId] = useState(0)
  const [tag, setTag] = useState('https-proxy')
  const [port, setPort] = useState(7648)
  const [listen, setListen] = useState('::')
  const [enabled, setEnabled] = useState(true)
  const [existingOptions, setExistingOptions] = useState('')
  const [existingUpstreamId, setExistingUpstreamId] = useState(0)
  const [existingEgressId, setExistingEgressId] = useState(0)

  const [acmeEmail, setAcmeEmail] = useState('')
  const [acmeMethod, setAcmeMethod] = useState('dns-cf')
  const [selfMode, setSelfMode] = useState<'new' | 'reuse'>('new')
  const [realitySni, setRealitySni] = useState('www.microsoft.com')
  const [dnsRes, setDnsRes] = useState<any>(null)
  const [savedId, setSavedId] = useState(0)
  const [verify, setVerify] = useState<any>(null)
  const [verifyHint, setVerifyHint] = useState('')
  const [overwriteConfirm, setOverwriteConfirm] = useState<{ mode: 'cf' | 'manual'; msg: string } | null>(null)

  const [busy, setBusy] = useState({
    dns: false,
    check: false,
    install: false,
    issue: false,
    tls: false,
    save: false,
    verify: false,
  })

  const scenario = useMemo(() => scenarioByKey(scenarioKey), [scenarioKey])
  const steps = useMemo(() => visibleSteps(scenario, useRealCert), [scenario, useRealCert])
  const idx = Math.max(0, steps.indexOf(cur))

  useEffect(() => {
    if (!steps.includes(cur)) {
      setCur(steps[Math.min(1, steps.length - 1)])
    }
  }, [steps, cur])

  const server = useMemo(() => servers.find((s) => s.id === serverId) || null, [servers, serverId])
  const effDomain = useMemo(() => String(server?.domain || '').trim().toLowerCase(), [server])
  const candidates = useMemo(() => matchingCerts(certs, effDomain), [certs, effDomain])
  const tlsName = useMemo(() => tlsList.find((t) => t.id === tlsId)?.name || '', [tlsList, tlsId])
  const isQuic = QUIC_TYPES.includes(scenario.type)
  const connectHost = server?.domain || server?.host || ''

  const editableInboundOpts = useMemo(
    () =>
      inbounds
        .filter((ib) => ib.server_id && scenarioForInbound(ib, tlsList.find((t) => t.id === ib.tls_id) || null))
        .map((ib) => {
          const sv = servers.find((s) => s.id === ib.server_id)
          return {
            id: ib.id,
            label: `${ib.tag}（${ib.type} :${ib.listen_port}${sv ? ' · ' + sv.name : ''}）`,
          }
        }),
    [inbounds, tlsList, servers],
  )

  const reusableTls = useMemo(
    () =>
      tlsList.filter(
        (t) => t.mode !== 'reality' && !(t.server_json || '').includes('"reality"') && (!t.server_id || t.server_id === serverId),
      ),
    [tlsList, serverId],
  )

  const reconcileBindings = useCallback(
    (s: any, currentCertId: number, currentTlsId: number, realCertFlag: boolean, sc: Scenario) => {
      const eff = String(s?.domain || '').trim().toLowerCase()
      const curCert = certs.find((c) => c.id === currentCertId)
      if (curCert && (!eff || !certCoversDomain(curCert.domain, eff))) setCertId(0)
      const curTls = tlsList.find((t) => t.id === currentTlsId)
      if (curTls) {
        const wrongServer = curTls.server_id && curTls.server_id !== s?.id
        const wrongSni = realCertFlag && canChooseCertMode(sc) && tlsServerName(curTls).toLowerCase() !== eff
        if (wrongServer || wrongSni) setTlsId(0)
      }
    },
    [certs, tlsList],
  )

  const selectServer = useCallback(
    (sid: number | null, sList = servers, zList = zones) => {
      setServerId(sid)
      const s = sList.find((x) => x.id === sid) || null
      const d = s?.domain || ''
      setDomain(d)
      const sp = splitDomain(d, zList.map((z: any) => z.name))
      setPrefix(sp.prefix)
      setZone(sp.zone || zList[0]?.name || '')
      setDnsRes(null)
      reconcileBindings(s, certId, tlsId, useRealCert, scenario)
    },
    [servers, zones, reconcileBindings, certId, tlsId, useRealCert, scenario],
  )

  const loadInboundIntoWizard = useCallback(
    (ib: any, sList = servers, tList = tlsList, zList = zones): boolean => {
      const tls = tList.find((t) => t.id === ib.tls_id) || null
      const sc = scenarioForInbound(ib, tls)
      if (!sc) return false
      setEditingId(ib.id)
      setShowEditPicker(true)
      setScenarioKey(sc.key)
      setTag(ib.tag)
      setPort(ib.listen_port)
      setListen(ib.listen || '::')
      setEnabled(Boolean(ib.enabled))
      setExistingOptions(typeof ib.options === 'string' ? ib.options : JSON.stringify(ib.options || {}))
      setExistingUpstreamId(ib.upstream_inbound_id || 0)
      setExistingEgressId(ib.egress_id || 0)
      setTlsId(ib.tls_id || 0)
      setCertId(tls?.cert_id || 0)
      const realFlag = canChooseCertMode(sc) ? Boolean(tls?.cert_id) : false
      setUseRealCert(realFlag)
      if (sc.tls === 'reality') {
        const sni = tlsServerName(tls)
        if (sni) setRealitySni(sni)
      } else if (sc.tls === 'cert' && !tls?.cert_id && ib.tls_id) {
        setSelfMode('reuse')
      }
      setServerId(ib.server_id || null)
      const sv = sList.find((x) => x.id === ib.server_id) || null
      const d = sv?.domain || ''
      setDomain(d)
      const sp = splitDomain(d, zList.map((z: any) => z.name))
      setPrefix(sp.prefix)
      setZone(sp.zone || zList[0]?.name || '')
      setDnsRes(null)
      setCur('server')
      setReached(visibleSteps(sc, realFlag).length - 1)
      return true
    },
    [servers, tlsList, zones],
  )

  useEffect(() => {
    let active = true
    async function bootstrap() {
      setLoading(true)
      try {
        const [sv, ce, tl, ibs, zr, pf] = await Promise.all([
          apiList('/api/admin/servers'),
          apiList('/api/admin/certs'),
          apiList('/api/admin/sb/tls'),
          apiList('/api/admin/sb/inbounds'),
          apiGet<any>('/api/admin/cf/zones').catch(() => null),
          apiGet<any>('/api/admin/setup/preflight').catch(() => null),
        ])
        if (!active) return
        setServers(sv)
        setCerts(ce)
        setTlsList(tl)
        setInbounds(ibs)
        const cfOk = Boolean(zr?.configured ?? pf?.cf_configured)
        const zList = zr?.zones || []
        setCfConfigured(cfOk)
        setZones(zList)
        setAcmeInstalled(Boolean(pf?.acme_installed))
        setAcmeEmail(pf?.acme_email || '')
        if (!cfOk) setAcmeMethod('http-01')

        const wantSc = searchParams.get('scenario') || ''
        if (wantSc && SCENARIOS.some((s) => s.key === wantSc)) {
          const sc = scenarioByKey(wantSc)
          setScenarioKey(wantSc)
          setTag(sc.tag)
          setPort(sc.port)
          setUseRealCert(defaultUseRealCert(sc))
        }
        const qInbound = searchParams.get('inbound')
        const qServer = searchParams.get('server')
        if (qInbound) {
          const ib = ibs.find((n: any) => n.id === Number(qInbound))
          if (!ib) {
            appToast.error('入站不存在')
          } else if (!loadInboundIntoWizard(ib, sv, tl, zList)) {
            appToast.warning('该协议暂不支持向导编辑，已跳转 sing-box 页面')
            navigate('/admin/singbox', { replace: true })
          }
        } else if (qServer && sv.some((s: any) => s.id === Number(qServer))) {
          const sid = Number(qServer)
          const sc = scenarioByKey('https-proxy')
          setScenarioKey('https-proxy')
          setTag(sc.tag)
          setPort(sc.port)
          setUseRealCert(defaultUseRealCert(sc))
          selectServer(sid, sv, zList)
          setCur('domain')
          setReached(2)
        } else if (sv.length) {
          selectServer(sv[0].id, sv, zList)
        }
      } catch (e: any) {
        appToast.error(e?.message || '加载向导数据失败')
      } finally {
        if (active) setLoading(false)
      }
    }
    void bootstrap()
    return () => {
      active = false
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (cur === 'cert' && !certId && candidates.length) {
      setCertId(candidates[0].id)
    }
  }, [cur, certId, candidates])

  const ensureTls = useCallback(async () => {
    if (!certId || !effDomain) return
    setBusy((b) => ({ ...b, tls: true }))
    try {
      const exist = matchingCertTls(tlsList, certId, effDomain, serverId)
      if (exist) {
        setTlsId(exist.id)
        appToast.success('已复用现有 TLS 配置')
        return
      }
      const t = await apiPost<any>('/api/admin/sb/tls/cert', {
        name: effDomain,
        server_id: 0,
        server_name: effDomain,
        cert_id: certId,
        insecure: false,
      })
      setTlsList(await apiList('/api/admin/sb/tls'))
      setTlsId(t.id)
      appToast.success('TLS 配置已创建')
    } catch (e: any) {
      appToast.error(e?.message || '创建 TLS 失败')
    } finally {
      setBusy((b) => ({ ...b, tls: false }))
    }
  }, [certId, effDomain, tlsList, serverId])

  const autoTlsAttemptedKeyRef = useRef('')

  useEffect(() => {
    if (cur !== 'tls') {
      autoTlsAttemptedKeyRef.current = ''
      return
    }
    if (!certId || !effDomain || tlsId) return
    const key = `${certId}:${effDomain}:${serverId ?? ''}`
    if (autoTlsAttemptedKeyRef.current === key) return
    autoTlsAttemptedKeyRef.current = key
    void ensureTls()
  }, [cur, certId, effDomain, serverId, tlsId, ensureTls])

  const canNext = useMemo(() => {
    switch (cur) {
      case 'server':
        return serverId != null
      case 'domain':
        return Boolean(effDomain)
      case 'cert':
        return Boolean(certId)
      case 'tls':
      case 'selfsigned':
      case 'reality':
        return Boolean(tlsId)
      case 'inbound':
        return Boolean(tag.trim()) && port > 0
      default:
        return true
    }
  }, [cur, serverId, effDomain, certId, tlsId, tag, port])

  function restart() {
    autoTlsAttemptedKeyRef.current = ''
    setEditingId(0)
    setShowEditPicker(false)
    setSavedId(0)
    setVerify(null)
    setTlsId(0)
    setCertId(0)
    setExistingOptions('')
    setExistingUpstreamId(0)
    setExistingEgressId(0)
    setDnsRes(null)
    setReached(0)
    setTag(scenario.tag)
    setPort(scenario.port)
    setUseRealCert(defaultUseRealCert(scenario))
    setCur('goal')
    setSearchParams({})
  }

  async function checkDns(targetDomain = effDomain) {
    if (!targetDomain) return
    setBusy((b) => ({ ...b, check: true }))
    try {
      setDnsRes(
        await apiPost('/api/admin/setup/dns-check', {
          domain: targetDomain,
          server_id: serverId || 0,
        }),
      )
    } catch (e: any) {
      appToast.error(e?.message || '检测解析失败')
    } finally {
      setBusy((b) => ({ ...b, check: false }))
    }
  }

  async function saveDomain(mode: 'cf' | 'manual', overwrite = false) {
    if (!server || !domain.trim()) return
    setBusy((b) => ({ ...b, dns: true }))
    try {
      await apiPost(`/api/admin/servers/${server.id}/dns`, {
        domain: domain.trim(),
        domain_v6: server.domain_v6 || '',
        sync_v4: mode === 'cf',
        sync_v6: mode === 'cf' && syncV6,
        overwrite,
        cleanup_old: true,
      })
      appToast.success(mode === 'cf' ? '解析已写入并保存域名' : '域名已保存')
      const sv = await apiList('/api/admin/servers')
      setServers(sv)
      const updatedServer = sv.find((x: any) => x.id === server.id) || { ...server, domain: domain.trim() }
      autoTlsAttemptedKeyRef.current = ''
      reconcileBindings(updatedServer, certId, tlsId, useRealCert, scenario)
      await checkDns(domain.trim().toLowerCase())
    } catch (e: any) {
      if (!overwrite && e?.status === 409) {
        setOverwriteConfirm({ mode, msg: `${e?.message || ''}\n\n确认将该 Cloudflare 记录覆盖为当前服务器吗？` })
      } else {
        appToast.error(e?.message || '保存失败')
      }
    } finally {
      setBusy((b) => ({ ...b, dns: false }))
    }
  }

  async function installAcme() {
    setBusy((b) => ({ ...b, install: true }))
    try {
      const r = await apiPost<any>('/api/admin/setup/acme/install', { email: acmeEmail.trim() }, { timeoutMs: 240_000 })
      setAcmeInstalled(Boolean(r?.acme_installed))
      appToast.success('acme.sh 已安装')
    } catch (e: any) {
      appToast.error(e?.message || '安装失败')
    } finally {
      setBusy((b) => ({ ...b, install: false }))
    }
  }

  async function issueCert() {
    if (!effDomain) return
    setBusy((b) => ({ ...b, issue: true }))
    try {
      const c = await apiPost<any>(
        '/api/admin/certs/acme',
        { name: effDomain, domain: effDomain, method: acmeMethod, webroot: '', acme_profile: 'auto' },
        { timeoutMs: 300_000 },
      )
      appToast.success('证书申请成功')
      setCerts(await apiList('/api/admin/certs'))
      if (c?.id) {
        setCertId(c.id)
        setTlsId(0)
      }
    } catch (e: any) {
      appToast.error(e?.message || '证书申请失败')
    } finally {
      setBusy((b) => ({ ...b, issue: false }))
    }
  }

  async function quickSelfSigned() {
    setBusy((b) => ({ ...b, tls: true }))
    try {
      const t = await apiPost<any>('/api/admin/sb/tls/quick-selfsigned', {
        server_id: serverId || 0,
        name: '自签-' + (tag || scenario.tag),
      })
      setTlsList(await apiList('/api/admin/sb/tls'))
      setTlsId(t.id)
      appToast.success('已生成自签证书')
    } catch (e: any) {
      appToast.error(e?.message || '生成失败')
    } finally {
      setBusy((b) => ({ ...b, tls: false }))
    }
  }

  async function createReality() {
    setBusy((b) => ({ ...b, tls: true }))
    try {
      const sni = realitySni.trim()
      const t = await apiPost<any>('/api/admin/sb/tls/reality', {
        name: 'reality-' + (tag || scenario.tag),
        server_id: serverId || 0,
        server_name: sni,
        handshake_server: sni,
      })
      setTlsList(await apiList('/api/admin/sb/tls'))
      setTlsId(t.id)
      appToast.success('Reality 配置已生成')
    } catch (e: any) {
      appToast.error(e?.message || '生成失败')
    } finally {
      setBusy((b) => ({ ...b, tls: false }))
    }
  }

  const runVerify = useCallback(
    async (id: number, manual: boolean) => {
      setVerify(null)
      if (isQuic) {
        setVerifyHint(`${scenario.title} 基于 UDP/QUIC，无法用 TCP 握手检测，请确保防火墙放行 UDP ${port}。`)
        return
      }
      if (scenario.tls !== 'cert' || !tlsId) {
        setVerifyHint('该配置无需证书检测。')
        return
      }
      setBusy((b) => ({ ...b, verify: true }))
      try {
        const attempts = manual ? 1 : 4
        for (let i = 0; i < attempts; i++) {
          if (!manual || i > 0) await new Promise((r) => setTimeout(r, manual ? 0 : 3000))
          const res = await apiPost<any>(`/api/admin/sb/inbounds/${id}/tls-check`, {})
          setVerify(res)
          if (res?.status !== 'error') break
        }
      } catch (e: any) {
        appToast.error(e?.message || '检测失败')
      } finally {
        setBusy((b) => ({ ...b, verify: false }))
      }
    },
    [isQuic, port, scenario, tlsId],
  )

  async function saveInbound() {
    if (serverId == null) return
    setBusy((b) => ({ ...b, save: true }))
    try {
      const body = {
        type: scenario.type,
        tag: tag.trim(),
        listen: listen || '::',
        listen_port: port,
        tls_id: scenario.tls === 'none' ? 0 : tlsId || 0,
        server_id: serverId,
        enabled,
        upstream_inbound_id: editingId ? existingUpstreamId : 0,
        egress_id: editingId ? existingEgressId : 0,
        options: inboundOptions(scenario, existingOptions),
      }
      const saved = editingId
        ? await apiPut<any>(`/api/admin/sb/inbounds/${editingId}`, body)
        : await apiPost<any>('/api/admin/sb/inbounds', body)
      const nextId = saved?.id || editingId
      setSavedId(nextId)
      if (nextId) setEditingId(nextId)
      setInbounds(await apiList('/api/admin/sb/inbounds'))
      appToast.success('入站已保存，配置正在同步…')
      setCur('verify')
      setReached(steps.length - 1)
      if (nextId) void runVerify(nextId, false)
    } catch (e: any) {
      appToast.error(e?.message || '保存失败')
    } finally {
      setBusy((b) => ({ ...b, save: false }))
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight text-foreground">
          <Compass className="h-5 w-5 text-accent" />
          配置向导
        </h2>
        <p className="mt-0.5 text-xs text-muted">
          按步骤引导完成：服务器 → 域名 → 证书 → TLS → 入站 → 验证；也支持编辑已有入站。
        </p>
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : (
        <SectionCard
          title="部署流程"
          extra={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-full bg-surface-secondary p-0.5 text-xs">
                <button
                  type="button"
                  onClick={restart}
                  className={`cursor-pointer rounded-full px-3 py-1 transition-colors ${
                    !editingId && !showEditPicker ? 'bg-segment font-semibold text-segment-foreground' : 'text-muted'
                  }`}
                >
                  新建配置
                </button>
                <button
                  type="button"
                  disabled={!editableInboundOpts.length}
                  onClick={() => {
                    setShowEditPicker(true)
                    if (!editingId && editableInboundOpts[0]) {
                      const ib = inbounds.find((x) => x.id === editableInboundOpts[0].id)
                      if (ib) {
                        loadInboundIntoWizard(ib)
                        setSearchParams({ inbound: String(ib.id) })
                      }
                    }
                  }}
                  className={`cursor-pointer rounded-full px-3 py-1 transition-colors disabled:opacity-40 ${
                    editingId || showEditPicker ? 'bg-segment font-semibold text-segment-foreground' : 'text-muted'
                  }`}
                >
                  编辑已有入站
                </button>
              </div>
              {showEditPicker || editingId ? (
                <select
                  value={editingId || ''}
                  onChange={(e) => {
                    const id = Number(e.target.value)
                    const ib = inbounds.find((x) => x.id === id)
                    if (ib) {
                      loadInboundIntoWizard(ib)
                      setSearchParams({ inbound: String(ib.id) })
                    }
                  }}
                  className="h-8 max-w-xs rounded-lg border border-field-border bg-field-background px-2.5 text-xs text-field-foreground"
                >
                  {editableInboundOpts.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
          }
        >
          {editingId ? (
            <div className="mb-4 rounded-xl border border-accent/30 bg-accent-soft/40 px-3 py-2 text-xs text-foreground">
              正在编辑入站 <strong>{tag}</strong>：高级参数与中转/出口绑定将原样保留。
            </div>
          ) : null}

          {/* Stepper */}
          <div className="mb-6 flex flex-wrap items-center gap-2 border-b border-separator pb-4">
            {steps.map((k, sIdx) => {
              const active = k === cur
              const done = sIdx < idx
              const clickable = Boolean(editingId) || sIdx <= reached
              return (
                <button
                  key={k}
                  type="button"
                  disabled={!clickable}
                  onClick={() => clickable && setCur(k)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-all disabled:cursor-not-allowed disabled:opacity-45 ${
                    active
                      ? 'border-accent bg-accent text-accent-foreground font-semibold'
                      : done
                        ? 'border-success/40 bg-success/10 text-success'
                        : 'border-border bg-surface-secondary text-muted'
                  }`}
                >
                  <span className="font-mono">{done ? <Check className="h-3 w-3" /> : sIdx + 1}</span>
                  <span>{STEP_TITLES[k]}</span>
                </button>
              )
            })}
          </div>

          <div className="min-h-[240px] space-y-4 text-xs">
            <SetupStepPanels
              cur={cur}
              scenario={scenario}
              scenarioKey={scenarioKey}
              setScenarioKey={setScenarioKey}
              useRealCert={useRealCert}
              setUseRealCert={setUseRealCert}
              servers={servers}
              serverId={serverId}
              selectServer={(sid) => selectServer(sid)}
              server={server}
              effDomain={effDomain}
              domain={domain}
              setDomain={setDomain}
              prefix={prefix}
              setPrefix={setPrefix}
              zone={zone}
              setZone={setZone}
              zones={zones}
              cfConfigured={cfConfigured}
              syncV6={syncV6}
              setSyncV6={setSyncV6}
              dnsRes={dnsRes}
              saveDomain={saveDomain}
              checkDns={checkDns}
              candidates={candidates}
              certId={certId}
              setCertId={setCertId}
              acmeInstalled={acmeInstalled}
              acmeEmail={acmeEmail}
              setAcmeEmail={setAcmeEmail}
              installAcme={installAcme}
              acmeMethod={acmeMethod}
              setAcmeMethod={setAcmeMethod}
              issueCert={issueCert}
              tlsId={tlsId}
              setTlsId={setTlsId}
              tlsName={tlsName}
              ensureTls={ensureTls}
              selfMode={selfMode}
              setSelfMode={setSelfMode}
              reusableTls={reusableTls}
              quickSelfSigned={quickSelfSigned}
              realitySni={realitySni}
              setRealitySni={setRealitySni}
              createReality={createReality}
              editingId={editingId}
              tag={tag}
              setTag={setTag}
              port={port}
              setPort={setPort}
              isQuic={isQuic}
              savedId={savedId}
              busy={busy}
              verify={verify}
              verifyHint={verifyHint}
              runVerify={(id, manual) => runVerify(id, Boolean(manual))}
              restart={restart}
              connectHost={connectHost}
              onNavigate={(p) => navigate(p)}
            />
          </div>

          {cur !== 'verify' ? (
            <div className="mt-6 flex items-center justify-between border-t border-separator pt-4">
              <Button
                size="sm"
                variant="outline"
                isDisabled={idx <= 0}
                onPress={() => setCur(steps[Math.max(0, idx - 1)])}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                上一步
              </Button>
              {cur !== 'inbound' ? (
                <Button
                  size="sm"
                  variant="primary"
                  isDisabled={!canNext}
                  onPress={() => {
                    const n = Math.min(idx + 1, steps.length - 1)
                    setCur(steps[n])
                    setReached((r) => Math.max(r, n))
                  }}
                >
                  下一步
                  <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  isPending={busy.save}
                  isDisabled={!canNext}
                  onPress={() => void saveInbound()}
                >
                  {editingId ? '保存并验证' : '创建并验证'}
                </Button>
              )}
            </div>
          ) : null}
        </SectionCard>
      )}

      <ConfirmModal
        open={overwriteConfirm !== null}
        onOpenChange={(v) => !v && setOverwriteConfirm(null)}
        title="Cloudflare 已存在同名解析记录"
        description={overwriteConfirm?.msg || ''}
        confirmText="确认覆盖"
        onConfirm={() => {
          const mode = overwriteConfirm?.mode || 'cf'
          setOverwriteConfirm(null)
          return saveDomain(mode, true)
        }}
      />
    </div>
  )
}
