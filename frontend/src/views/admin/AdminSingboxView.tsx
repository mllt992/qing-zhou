/**
 * [INPUT]: depends on react, @heroui/react Button/Spinner, TlsTab, InboundsTab, EgressTab, TopologyTab, PreviewTab, ReuiBlocks, apiGet/apiGetRaw/apiList
 * [OUTPUT]: exports AdminSingboxView modular sing-box configuration console (5 tabs + global IP privacy mask toggle)
 * [POS]: admin route /admin/singbox
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Spinner } from '@heroui/react'
import { Eye, EyeOff, RefreshCw } from 'lucide-react'
import { apiGet, apiGetRaw, apiList } from '@/api/client'
import { BentoMetricCard } from '@/components/ui/ReuiBlocks'
import { EgressTab } from './singbox/EgressTab'
import { InboundsTab } from './singbox/InboundsTab'
import { TlsTab } from './singbox/TlsTab'
import { PreviewTab, TopologyTab } from './singbox/TopologyPreviewTabs'

type SbTab = 'tls' | 'inbounds' | 'egress' | 'topology' | 'preview'
const IP_KEY = 'qz.sb.showIp'

export function AdminSingboxView() {
  const [tab, setTab] = useState<SbTab>('tls')
  const [loading, setLoading] = useState(true)
  const [showIp, setShowIp] = useState(() => localStorage.getItem(IP_KEY) === '1')

  const [tlsList, setTlsList] = useState<any[]>([])
  const [certList, setCertList] = useState<any[]>([])
  const [inbounds, setInbounds] = useState<any[]>([])
  const [servers, setServers] = useState<any[]>([])
  const [egresses, setEgresses] = useState<any[]>([])
  const [nodeVersions, setNodeVersions] = useState<Record<number, string>>({})
  const [realmMinVersion, setRealmMinVersion] = useState('1.14.0')
  const [syncStatus, setSyncStatus] = useState<Record<string, any>>({})

  const [chainSourceId, setChainSourceId] = useState(0)
  const [externalOpenReq, setExternalOpenReq] = useState<{ tag: string; serverId: number } | null>(null)
  const [previewSid, setPreviewSid] = useState(0)
  const [previewJson, setPreviewJson] = useState('')
  const previewPickedRef = useRef(false)
  const tabRef = useRef<SbTab>('tls')
  tabRef.current = tab
  const previewSidRef = useRef(0)
  previewSidRef.current = previewSid
  const syncTimerRef = useRef<number | undefined>(undefined)

  const machines = useMemo(() => {
    const list = [{ id: 0, name: '本机', host: '面板本机', isLocal: true }]
    servers.forEach((s) => {
      if (s.enabled !== false) list.push({ id: s.id, name: s.name || `服务器 #${s.id}`, host: s.host || '—', isLocal: false })
    })
    return list
  }, [servers])

  const refreshSyncStatus = useCallback(async () => {
    try {
      const data = await apiGet<Record<string, any>>('/api/admin/sb/sync-status')
      setSyncStatus(data || {})
      return data || {}
    } catch {
      return {}
    }
  }, [])

  const pollSyncStatus = useCallback(() => {
    if (syncTimerRef.current) window.clearInterval(syncTimerRef.current)
    let ticks = 0
    syncTimerRef.current = window.setInterval(async () => {
      const st = await refreshSyncStatus()
      ticks++
      const busy = Object.values(st).some((x: any) => x && (x.state === 'pending' || x.state === 'running'))
      if (!busy || ticks >= 20) {
        window.clearInterval(syncTimerRef.current)
        syncTimerRef.current = undefined
      }
    }, 1500)
  }, [refreshSyncStatus])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [t, i, s, e, c, vers] = await Promise.all([
        apiList('/api/admin/sb/tls'),
        apiList('/api/admin/sb/inbounds'),
        apiList('/api/admin/servers'),
        apiList('/api/admin/sb/egresses'),
        apiList('/api/admin/certs').catch(() => []),
        apiGet<any>('/api/admin/nodes/singbox').catch(() => null),
      ])
      setTlsList(t)
      setInbounds(i)
      setServers(s)
      setEgresses(e)
      setCertList(c)
      if (tabRef.current === 'preview') {
        const sid = previewSidRef.current
        const url = sid ? `/api/admin/sb/preview?server_id=${sid}` : '/api/admin/sb/preview'
        apiGetRaw(url)
          .then((res) => setPreviewJson(JSON.stringify(res, null, 2)))
          .catch(() => setPreviewJson(''))
      } else {
        setPreviewJson('')
      }
      const vMap: Record<number, string> = {}
      ;(vers?.nodes || []).forEach((n: any) => {
        vMap[n.server_id] = n.version || ''
      })
      setNodeVersions(vMap)
      if (vers?.realm_min_version) setRealmMinVersion(vers.realm_min_version)
    } catch {} finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    void refreshSyncStatus()
    return () => {
      if (syncTimerRef.current) window.clearInterval(syncTimerRef.current)
    }
  }, [load, refreshSyncStatus])

  function toggleIp() {
    const next = !showIp
    setShowIp(next)
    try {
      localStorage.setItem(IP_KEY, next ? '1' : '0')
    } catch {}
  }

  async function jumpPreview(sid: number) {
    previewPickedRef.current = true
    setTab('preview')
    setPreviewSid(sid)
    try {
      const url = sid ? `/api/admin/sb/preview?server_id=${sid}` : '/api/admin/sb/preview'
      setPreviewJson(JSON.stringify(await apiGetRaw(url), null, 2))
    } catch {}
  }

  const enabledInboundCount = inbounds.filter((i) => i.enabled).length
  const egressBoundCount = inbounds.filter((i) => i.egress_id).length
  const syncHealthy = machines.filter((m) => syncStatus[String(m.id)]?.state === 'ok').length
  const syncFailed = machines.filter((m) => syncStatus[String(m.id)]?.state === 'failed').length

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">sing-box 配置</h2>
          <p className="mt-0.5 text-xs text-muted">
            TLS / Reality、协议入站、第三方代理出口、链路拓扑与 JSON 运行配置管理。
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onPress={toggleIp}>
            {showIp ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {showIp ? '隐藏 IP' : '显示真实 IP'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            isPending={loading}
            onPress={() => {
              void load()
              void refreshSyncStatus()
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <BentoMetricCard label="TLS / Reality" value={String(tlsList.length)} onClick={() => setTab('tls')} />
        <BentoMetricCard
          label="入站端口"
          value={String(inbounds.length)}
          sub={`启用 ${enabledInboundCount} 个`}
          onClick={() => setTab('inbounds')}
        />
        <BentoMetricCard
          label="代理出口"
          value={String(egresses.length)}
          sub={`已挂载 ${egressBoundCount}`}
          onClick={() => setTab('egress')}
        />
        <BentoMetricCard
          label="同步健康"
          value={`${syncHealthy} / ${machines.length}`}
          badge="同步状态"
          badgeTone="success"
          onClick={() => setTab('topology')}
        />
        <BentoMetricCard
          label="下发异常"
          value={String(syncFailed)}
          badge={syncFailed ? '需关注' : '正常'}
          badgeTone={syncFailed ? 'danger' : 'neutral'}
          onClick={() => setTab('topology')}
        />
      </div>

      <div className="flex flex-wrap items-center gap-1 rounded-full bg-surface-secondary p-1 text-xs w-fit">
        {(
          [
            ['tls', 'TLS / Reality'],
            ['inbounds', '入站配置'],
            ['egress', '代理出口'],
            ['topology', '链路拓扑'],
            ['preview', '配置预览'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              setTab(k)
              if (k === 'preview') {
                const target =
                  (previewPickedRef.current ? machines.find((m) => m.id === previewSid) : undefined) ||
                  machines.find((m) => inbounds.some((i) => (i.server_id || 0) === m.id && i.enabled)) ||
                  machines[0]
                if (target) void jumpPreview(target.id)
              }
            }}
            className={`cursor-pointer rounded-full px-3.5 py-1.5 font-medium transition-colors ${
              tab === k ? 'bg-segment text-segment-foreground shadow-xs' : 'text-muted hover:text-foreground'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading && !inbounds.length && !tlsList.length ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : tab === 'tls' ? (
        <TlsTab
          machines={machines}
          tlsList={tlsList}
          certList={certList}
          inbounds={inbounds}
          showIp={showIp}
          onReload={load}
        />
      ) : tab === 'inbounds' ? (
        <InboundsTab
          machines={machines}
          inbounds={inbounds}
          tlsList={tlsList}
          egresses={egresses}
          nodeVersions={nodeVersions}
          realmMinVersion={realmMinVersion}
          showIp={showIp}
          onReload={load}
          onPollSync={pollSyncStatus}
          chainSourceId={chainSourceId}
          setChainSourceId={setChainSourceId}
          externalOpenRequest={externalOpenReq}
          clearExternalOpenRequest={() => setExternalOpenReq(null)}
        />
      ) : tab === 'egress' ? (
        <EgressTab
          egresses={egresses}
          certList={certList}
          inbounds={inbounds}
          showIp={showIp}
          onReload={load}
        />
      ) : tab === 'topology' ? (
        <TopologyTab
          machines={machines}
          inbounds={inbounds}
          egresses={egresses}
          syncStatus={syncStatus}
          showIp={showIp}
          onReload={load}
          onPollSync={pollSyncStatus}
          onAddLandingAfter={(ib) => {
            setChainSourceId(ib.id)
            setExternalOpenReq({ tag: `${ib.tag || 'node'}-landing`, serverId: ib.server_id || 0 })
            setTab('inbounds')
          }}
          onPreviewMachine={(sid) => void jumpPreview(sid)}
        />
      ) : (
        <PreviewTab
          machines={machines}
          egresses={egresses}
          showIp={showIp}
          previewSid={previewSid}
          setPreviewSid={(sid) => {
            previewPickedRef.current = true
            setPreviewSid(sid)
          }}
          previewJson={previewJson}
          setPreviewJson={setPreviewJson}
        />
      )}
    </div>
  )
}
