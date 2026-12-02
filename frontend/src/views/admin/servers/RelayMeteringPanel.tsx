/**
 * [INPUT]: depends on react, @heroui/react Button, ReuiBlocks StatusPill, apiGet/apiPut/apiPost, appToast
 * [OUTPUT]: exports RelayMeteringPanel collapsible relay identity metering config, preflight verification, and rollout poll panel
 * [POS]: expandable governance card placed at the top of AdminServersView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@heroui/react'
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react'
import { apiGet, apiPost, apiPut } from '@/api/client'
import { StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'

export function RelayMeteringPanel() {
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [state, setState] = useState<any>({
    enabled: false,
    cumulative_enabled: false,
    per_user_enabled: false,
    cumulative_started: false,
    links: [],
    credentials: [],
    sync: {},
  })

  const [enabled, setEnabled] = useState(false)
  const [cumulative, setCumulative] = useState(false)
  const [perUser, setPerUser] = useState(false)

  const [preflighting, setPreflighting] = useState(false)
  const [preflight, setPreflight] = useState<any>(null)
  const [confirming, setConfirming] = useState(false)
  const [polling, setPolling] = useState(false)
  const [credAction, setCredAction] = useState<{ cred: any; action: 'retire' | 'restore' } | null>(null)
  const pollTimerRef = useRef<number | undefined>(undefined)

  const load = useCallback(async (resetDraft = false) => {
    setLoading(true)
    setError('')
    try {
      const res = await apiGet<any>('/api/admin/relay-metering')
      setState({ links: [], credentials: [], sync: {}, ...res })
      setLoaded(true)
      if (resetDraft) {
        setEnabled(Boolean(res?.enabled))
        setCumulative(Boolean(res?.cumulative_enabled || res?.cumulative_started))
        setPerUser(Boolean(res?.per_user_enabled))
      }
      return res
    } catch (e: any) {
      setError(e?.message || '读取链路计量失败')
      return null
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load(true)
    return () => {
      if (pollTimerRef.current) window.clearTimeout(pollTimerRef.current)
    }
  }, [load])

  const startPoll = useCallback(async () => {
    setPolling(true)
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 2000))
      const res = await load(false)
      const agg = res?.sync?.['-1']
      if (!agg || ['ok', 'failed'].includes(agg.state)) break
    }
    setPolling(false)
  }, [load])

  async function runPreflight() {
    setPreflight(null)
    setConfirming(true)
    setPreflighting(true)
    setError('')
    try {
      const q = new URLSearchParams({
        enabled: String(enabled),
        cumulative_enabled: String(cumulative),
        per_user_enabled: String(perUser),
      })
      setPreflight(await apiGet(`/api/admin/relay-metering/preflight?${q}`))
    } catch (e: any) {
      setError(e?.message || '预检失败')
    } finally {
      setPreflighting(false)
    }
  }

  async function save() {
    if (!preflight?.valid) return
    setBusy(true)
    setError('')
    try {
      await apiPut('/api/admin/relay-metering', {
        enabled,
        cumulative_enabled: cumulative,
        per_user_enabled: perUser,
        confirm: true,
      })
      setConfirming(false)
      appToast.success('链路计量设置已保存，正在下发节点')
      await load(true)
      void startPoll()
    } catch (e: any) {
      setError(e?.message || '保存失败')
    } finally {
      setBusy(false)
    }
  }

  async function runCredAction() {
    if (!credAction) return
    setBusy(true)
    try {
      await apiPost('/api/admin/relay-metering/credentials', {
        ...credAction.cred,
        action: credAction.action,
        confirm: true,
      })
      setCredAction(null)
      appToast.success('已提交凭据变更下发')
      await load(false)
      void startPoll()
    } catch (e: any) {
      setError(e?.message || '凭据变更失败')
    } finally {
      setBusy(false)
    }
  }

  const syncRows = useMemo(() => {
    const sync = state.sync || {}
    return Object.entries(sync)
      .filter(([k]) => Number(k) >= 0)
      .map(([k, v]: [string, any]) => ({
        id: Number(k),
        name: Number(k) === 0 ? '面板本机' : `服务器 #${k}`,
        ...v,
      }))
  }, [state.sync])

  return (
    <div className="rounded-[20px] border border-border bg-surface px-4 py-3 text-xs shadow-surface">
      <button
        type="button"
        onClick={() => {
          const next = !open
          setOpen(next)
          if (next) void load(true)
        }}
        className="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
      >
        <div className="flex items-center gap-2">
          {open ? <ChevronDown className="h-4 w-4 text-muted" /> : <ChevronRight className="h-4 w-4 text-muted" />}
          <span className="text-sm font-semibold text-foreground">中转链路计量</span>
          <StatusPill
            status={loaded ? (state.enabled ? 'online' : 'info') : 'warning'}
            label={loaded ? (state.enabled ? '已启用独立身份' : '未启用') : '待确认'}
          />
        </div>
        <span className="text-[11px] text-muted">每台节点独立实测、入口统一扣费</span>
      </button>

      {open ? (
        <div className="mt-3 space-y-3 border-t border-separator pt-3">
          {error ? (
            <div className="rounded-xl border border-danger/35 bg-danger/10 px-3 py-2 text-danger">{error}</div>
          ) : null}

          <div className="space-y-2">
            <label className="flex cursor-pointer items-center gap-2 text-foreground">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => {
                  setEnabled(e.target.checked)
                  if (!e.target.checked) setPerUser(false)
                  setConfirming(false)
                }}
              />
              <span>启用每条入口到落地的独立中转身份</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-foreground">
              <input
                type="checkbox"
                disabled={Boolean(state.cumulative_started)}
                checked={cumulative}
                onChange={(e) => {
                  setCumulative(e.target.checked)
                  setConfirming(false)
                }}
              />
              <span>启用累计快照采集（避免每次读取清零；已启动节点不可逆回退）</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-foreground">
              <input
                type="checkbox"
                disabled={!enabled}
                checked={perUser}
                onChange={(e) => {
                  setPerUser(e.target.checked)
                  setConfirming(false)
                }}
              />
              <span>启用逐用户中转实测（需先启用独立中转身份）</span>
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" isPending={preflighting} onPress={() => void runPreflight()}>
              检查变更影响
            </Button>
            <Button size="sm" variant="outline" isPending={loading} onPress={() => void load(true)}>
              <RefreshCw className="h-3.5 w-3.5" />
              刷新状态
            </Button>
          </div>

          {confirming && preflight ? (
            <div className="space-y-2 rounded-xl border border-warning/40 bg-warning/10 p-3">
              <div className="font-semibold text-foreground">
                {preflight.valid ? '预检通过，核对受影响节点后确认保存：' : '预检未通过，设置尚未保存：'}
              </div>
              {preflight.errors?.length ? (
                <ul className="list-disc pl-4 text-danger">
                  {preflight.errors.map((err: string, i: number) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              ) : null}
              {preflight.nodes?.length ? (
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {preflight.nodes.map((n: any) => (
                    <div key={n.server_id} className="rounded-lg bg-surface/80 p-2">
                      <div className="font-semibold text-foreground">
                        {n.name} · {n.requires_reinstall ? '需重装内核' : n.requires_check ? '需重新检测' : '能力就绪'}
                      </div>
                      <div className="text-[11px] text-muted">内核 {n.version || '未知'}</div>
                    </div>
                  ))}
                </div>
              ) : null}
              <div className="flex gap-2">
                <Button size="sm" variant="primary" isPending={busy} isDisabled={!preflight.valid} onPress={() => void save()}>
                  确认保存并下发
                </Button>
                <Button size="sm" variant="secondary" onPress={() => setConfirming(false)}>
                  取消
                </Button>
              </div>
            </div>
          ) : null}

          {syncRows.length ? (
            <div className="space-y-1.5 rounded-xl border border-border bg-surface-secondary/40 p-3">
              <div className="font-semibold text-foreground">
                节点下发状态 {polling ? '（自动刷新中…）' : ''}
              </div>
              {syncRows.map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-2">
                  <span>{r.name}</span>
                  <StatusPill
                    status={r.state === 'ok' ? 'online' : r.state === 'failed' ? 'offline' : 'warning'}
                    label={r.state || 'pending'}
                  />
                </div>
              ))}
            </div>
          ) : null}

          {state.credentials?.length ? (
            <div className="space-y-1.5 rounded-xl border border-border bg-surface-secondary/40 p-3">
              <div className="font-semibold text-foreground">兼容凭据生命周期</div>
              {state.credentials.map((c: any, idx: number) => (
                <div key={idx} className="flex flex-wrap items-center justify-between gap-2 border-t border-separator pt-1.5 first:border-0 first:pt-0">
                  <span>
                    <strong>{c.name}</strong> · {c.state}
                  </span>
                  <div className="flex gap-1.5">
                    {c.state === 'active' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        isDisabled={!c.can_retire}
                        onPress={() => setCredAction({ cred: c, action: 'retire' })}
                      >
                        停用旧凭据
                      </Button>
                    ) : null}
                    {c.state === 'retired' || c.state === 'retiring' ? (
                      <Button size="sm" variant="outline" onPress={() => setCredAction({ cred: c, action: 'restore' })}>
                        恢复兼容
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
              {credAction ? (
                <div className="mt-2 flex items-center justify-between rounded-lg bg-warning/15 p-2 text-warning">
                  <span>
                    确认{credAction.action === 'retire' ? '停用' : '恢复'}「{credAction.cred.name}」？
                  </span>
                  <div className="flex gap-1.5">
                    <Button size="sm" variant="primary" isPending={busy} onPress={() => void runCredAction()}>
                      确认
                    </Button>
                    <Button size="sm" variant="secondary" onPress={() => setCredAction(null)}>
                      取消
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
