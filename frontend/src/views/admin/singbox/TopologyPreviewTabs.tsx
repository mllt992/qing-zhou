/**
 * [INPUT]: depends on react, @heroui/react Button/Spinner, apiGet/apiGetRaw/apiPost/apiPut, copyText, maskHost/maskConfigText
 * [OUTPUT]: exports TopologyTab and PreviewTab components for AdminSingboxView
 * [POS]: Topology & JSON Config Preview tabs inside AdminSingboxView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useMemo, useState } from 'react'
import { Button, Spinner } from '@heroui/react'
import { ArrowRight, CheckCircle2, Copy, RefreshCw, Unlink } from 'lucide-react'
import { apiGet, apiGetRaw, apiPost, apiPut } from '@/api/client'
import { SectionCard, StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { copyText } from '@/utils/clipboard'
import { jp, maskConfigText, maskHost } from './shared'

export function TopologyTab({
  machines,
  inbounds,
  egresses,
  syncStatus,
  showIp,
  onReload,
  onPollSync,
  onAddLandingAfter,
  onPreviewMachine,
}: {
  machines: any[]
  inbounds: any[]
  egresses: any[]
  syncStatus: Record<string, any>
  showIp: boolean
  onReload: () => Promise<void>
  onPollSync: () => void
  onAddLandingAfter: (inbound: any) => void
  onPreviewMachine: (serverId: number) => void
}) {
  const [resyncing, setResyncing] = useState<number | null>(null)
  const [egressPickerFor, setEgressPickerFor] = useState<number | null>(null)
  const [pickedEgress, setPickedEgress] = useState<number>(0)

  const inboundById = useMemo(() => new Map(inbounds.map((i) => [i.id, i])), [inbounds])
  const egressById = useMemo(() => new Map(egresses.map((e) => [e.id, e])), [egresses])
  const dispHost = (h: string) => (showIp ? h : maskHost(h))

  function chainOf(r: any) {
    const segs: any[] = []
    const seen = new Set<number>([r.id])
    let cur = r
    while (cur.upstream_inbound_id) {
      const next = inboundById.get(cur.upstream_inbound_id)
      if (!next || seen.has(next.id)) {
        segs.push({ kind: 'broken-landing' })
        return segs
      }
      seen.add(next.id)
      segs.push({ kind: 'landing', ib: next })
      cur = next
    }
    if (cur.egress_id) {
      const e = egressById.get(cur.egress_id)
      segs.push(e ? { kind: 'egress', eg: e } : { kind: 'broken-egress' })
    }
    return segs
  }

  async function updateBinding(r: any, patch: { upstream_inbound_id: number; egress_id: number }, msg: string) {
    try {
      await apiPut(`/api/admin/sb/inbounds/${r.id}`, {
        type: r.type,
        tag: r.tag,
        listen: r.listen || '::',
        listen_port: r.listen_port,
        tls_id: r.tls_id,
        server_id: r.server_id,
        enabled: r.enabled,
        upstream_inbound_id: patch.upstream_inbound_id,
        egress_id: patch.egress_id,
        options: JSON.stringify(jp(r.options)),
      })
      appToast.success(msg)
      setEgressPickerFor(null)
      await onReload()
      onPollSync()
    } catch (e: any) {
      appToast.error(e?.message || '更新失败')
    }
  }

  return (
    <div className="space-y-4">
      {machines.map((m) => {
        const list = inbounds.filter((n) => (n.server_id || 0) === m.id)
        const sync = syncStatus[String(m.id)]
        const badgeStatus: 'online' | 'offline' | 'warning' | 'info' =
          sync?.state === 'ok'
            ? 'online'
            : sync?.state === 'failed'
              ? 'offline'
              : sync?.state === 'running'
                ? 'warning'
                : 'info'
        return (
          <SectionCard
            key={m.id}
            title={m.name}
            subtitle={showIp ? m.host : maskHost(m.host)}
            extra={
              <div className="flex flex-wrap items-center gap-2">
                {sync?.state ? <StatusPill status={badgeStatus} label={sync.state === 'ok' ? '已同步' : sync.state === 'failed' ? '下发失败' : sync.state} /> : null}
                <Button size="sm" variant="outline" onPress={() => onPreviewMachine(m.id)}>
                  查看配置
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  isPending={resyncing === m.id}
                  onPress={async () => {
                    setResyncing(m.id)
                    try {
                      await apiPost('/api/admin/sb/resync', { server_id: m.id })
                      appToast.success('已排队重新下发')
                      onPollSync()
                    } catch (e: any) {
                      appToast.error(e?.message || '下发失败')
                    } finally {
                      setResyncing(null)
                    }
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  重新下发
                </Button>
              </div>
            }
          >
            {sync?.state === 'failed' && sync.error ? (
              <div className="mb-3 rounded-xl border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger">
                下发失败：{showIp ? sync.error : maskConfigText(sync.error, machines, egresses)}
              </div>
            ) : null}
            {list.length === 0 ? (
              <div className="py-4 text-center text-xs text-muted">暂无入站</div>
            ) : (
              <div className="space-y-2">
                {list.map((r) => {
                  const segs = chainOf(r)
                  return (
                    <div key={r.id} className="space-y-2 rounded-xl border border-border bg-surface-secondary/35 p-3 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-accent-soft px-2.5 py-1 font-semibold text-foreground">
                          {r.tag} (:{r.listen_port})
                        </span>
                        {segs.map((seg, idx) => (
                          <span key={idx} className="inline-flex items-center gap-2">
                            <ArrowRight className="h-3.5 w-3.5 text-muted" />
                            {seg.kind === 'landing' ? (
                              <span className="rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-1 text-foreground">
                                中转：{seg.ib.tag}
                              </span>
                            ) : seg.kind === 'egress' ? (
                              <span className="rounded-lg border border-purple-500/30 bg-purple-500/10 px-2.5 py-1 text-foreground">
                                出口：{seg.eg.name} ({dispHost(seg.eg.host)})
                              </span>
                            ) : (
                              <StatusPill status="offline" label={seg.kind} />
                            )}
                          </span>
                        ))}
                        <ArrowRight className="h-3.5 w-3.5 text-muted" />
                        <span className="rounded-lg bg-success/15 px-2.5 py-1 font-medium text-success">互联网</span>

                        <span className="ml-auto flex flex-wrap gap-1.5">
                          <Button size="sm" variant="outline" onPress={() => onAddLandingAfter(r)}>
                            + 串联落地
                          </Button>
                          {egresses.length ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onPress={() => {
                                setEgressPickerFor(egressPickerFor === r.id ? null : r.id)
                                setPickedEgress(r.egress_id || egresses[0].id)
                              }}
                            >
                              + 挂出口
                            </Button>
                          ) : null}
                          {r.upstream_inbound_id ? (
                            <Button
                              size="sm"
                              variant="danger-soft"
                              onPress={() => void updateBinding(r, { upstream_inbound_id: 0, egress_id: r.egress_id || 0 }, '已解除中转')}
                            >
                              <Unlink className="h-3.5 w-3.5" />
                              解除中转
                            </Button>
                          ) : null}
                          {r.egress_id ? (
                            <Button
                              size="sm"
                              variant="danger-soft"
                              onPress={() => void updateBinding(r, { upstream_inbound_id: 0, egress_id: 0 }, '已解除出口')}
                            >
                              <Unlink className="h-3.5 w-3.5" />
                              解除出口
                            </Button>
                          ) : null}
                        </span>
                      </div>

                      {egressPickerFor === r.id ? (
                        <div className="flex flex-wrap items-center gap-2 border-t border-separator pt-2">
                          <select
                            value={pickedEgress}
                            onChange={(e) => setPickedEgress(Number(e.target.value))}
                            className="h-8 flex-1 rounded-lg border border-field-border bg-field-background px-2 text-xs text-field-foreground"
                          >
                            {egresses.map((e) => (
                              <option key={e.id} value={e.id}>
                                {e.name} · {dispHost(e.host)}:{e.port}
                              </option>
                            ))}
                          </select>
                          <Button
                            size="sm"
                            variant="primary"
                            onPress={() => void updateBinding(r, { upstream_inbound_id: 0, egress_id: pickedEgress }, '已挂载代理出口')}
                          >
                            确认挂载
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            )}
          </SectionCard>
        )
      })}
    </div>
  )
}

export function PreviewTab({
  machines,
  egresses,
  showIp,
  previewSid,
  setPreviewSid,
  previewJson,
  setPreviewJson,
}: {
  machines: any[]
  egresses: any[]
  showIp: boolean
  previewSid: number
  setPreviewSid: (id: number) => void
  previewJson: string
  setPreviewJson: (txt: string) => void
}) {
  const [loading, setLoading] = useState(false)
  const [checkLoading, setCheckLoading] = useState(false)
  const [checkResult, setCheckResult] = useState<any>(null)

  async function loadPreview(sid = previewSid) {
    setLoading(true)
    setCheckResult(null)
    try {
      const url = sid ? `/api/admin/sb/preview?server_id=${sid}` : '/api/admin/sb/preview'
      setPreviewJson(JSON.stringify(await apiGetRaw(url), null, 2))
    } catch (e: any) {
      setPreviewJson('')
      appToast.error(`生成预览失败：${e?.message || e}`)
    } finally {
      setLoading(false)
    }
  }

  const shownText = showIp ? previewJson : maskConfigText(previewJson, machines, egresses)

  return (
    <SectionCard
      title="sing-box 运行配置预览"
      subtitle="展示下发到目标机器的完整 config.json"
      extra={
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={previewSid}
            onChange={(e) => {
              const sid = Number(e.target.value)
              setPreviewSid(sid)
              void loadPreview(sid)
            }}
            className="h-8 rounded-lg border border-field-border bg-field-background px-2.5 text-xs text-field-foreground"
          >
            {machines.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <Button size="sm" variant="outline" isPending={loading} onPress={() => void loadPreview()}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新预览
          </Button>
          <Button
            size="sm"
            variant="secondary"
            isPending={checkLoading}
            onPress={async () => {
              setCheckLoading(true)
              try {
                const url = previewSid ? `/api/admin/sb/check?server_id=${previewSid}` : '/api/admin/sb/check'
                const res = await apiGet<any>(url)
                setCheckResult(res)
                if (res?.ok) appToast.success('sing-box check 校验通过')
                else appToast.warning('配置存在问题，请查看下方详情')
              } catch (e: any) {
                appToast.error(`校验失败：${e?.message || e}`)
              } finally {
                setCheckLoading(false)
              }
            }}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            校验语法
          </Button>
          <Button
            size="sm"
            variant="primary"
            isDisabled={!previewJson}
            onPress={async () => {
              if (await copyText(previewJson)) appToast.success('原始配置 JSON 已复制')
            }}
          >
            <Copy className="h-3.5 w-3.5" />
            复制配置
          </Button>
        </div>
      }
    >
      {checkResult ? (
        <div
          className={`mb-3 rounded-xl border px-3 py-2 text-xs ${
            checkResult.ok ? 'border-success/35 bg-success/10 text-success' : 'border-danger/35 bg-danger/10 text-danger'
          }`}
        >
          {checkResult.ok ? '配置校验通过（sing-box check OK）' : checkResult.error || checkResult.output || '校验失败'}
        </div>
      ) : null}

      {loading ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : shownText ? (
        <pre className="max-h-[62vh] overflow-auto rounded-2xl bg-slate-950 p-4 font-mono text-[11.5px] leading-relaxed text-slate-200">
          {shownText}
        </pre>
      ) : (
        <div className="py-10 text-center text-xs text-muted">点击右上角「刷新预览」加载 JSON 配置</div>
      )}
    </SectionCard>
  )
}
