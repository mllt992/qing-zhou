/**
 * [INPUT]: depends on react, @heroui/react Button/Input/Modal/Switch/TextArea, apiPost/apiPut/apiDelete, maskHost
 * [OUTPUT]: exports EgressTab managing third-party SOCKS5/HTTP egress proxies, single/concurrent tests, clone, and batch paste import
 * [POS]: Egress tab inside AdminSingboxView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useState } from 'react'
import { Button, Input, Modal, Switch, TextArea } from '@heroui/react'
import { Copy, Edit3, Plus, Trash2, Upload, Zap } from 'lucide-react'
import { apiDelete, apiPost, apiPut } from '@/api/client'
import { StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { maskHost } from './shared'

const blankEg = () => ({
  id: 0,
  name: '',
  type: 'socks',
  host: '',
  port: 1080,
  username: '',
  password: '',
  tls_enabled: false,
  sni: '',
  tls_cert_id: 0,
  tls_insecure: false,
  udp_mode: '',
  connect_timeout_ms: 0,
})

export function EgressTab({
  egresses,
  certList,
  inbounds,
  showIp,
  onReload,
}: {
  egresses: any[]
  certList: any[]
  inbounds: any[]
  showIp: boolean
  onReload: () => Promise<void>
}) {
  const [showModal, setShowModal] = useState(false)
  const [ee, setEe] = useState(blankEg)
  const [parseText, setParseText] = useState('')
  const [parsing, setParsing] = useState(false)
  const [saving, setSaving] = useState(false)

  const [testResults, setTestResults] = useState<Record<number, any>>({})
  const [testingId, setTestingId] = useState<number | null>(null)

  const [showImport, setShowImport] = useState(false)
  const [importText, setImportText] = useState('')
  const [importItems, setImportItems] = useState<any[]>([])
  const [importErrors, setImportErrors] = useState<any[]>([])
  const [importing, setImporting] = useState(false)

  const dispHost = (h: string) => (showIp ? h : maskHost(h))

  function openEgress(r?: any) {
    setParseText('')
    if (r) {
      setEe({
        id: r.id,
        name: r.name,
        type: r.type,
        host: r.host,
        port: r.port,
        username: r.username || '',
        password: r.password || '',
        tls_enabled: Boolean(r.tls_enabled),
        sni: r.sni || '',
        tls_cert_id: r.tls_cert_id || 0,
        tls_insecure: Boolean(r.tls_insecure),
        udp_mode: r.udp_mode || '',
        connect_timeout_ms: r.connect_timeout_ms || 0,
      })
    } else {
      setEe(blankEg())
    }
    setShowModal(true)
  }

  async function saveEgress() {
    setSaving(true)
    try {
      const body = {
        name: ee.name,
        type: ee.type,
        host: ee.host,
        port: ee.port,
        username: ee.username,
        password: ee.password,
        tls_enabled: ee.tls_enabled,
        sni: ee.sni,
        tls_cert_id: ee.tls_cert_id,
        tls_insecure: ee.tls_insecure,
        udp_mode: ee.udp_mode,
        connect_timeout_ms: ee.connect_timeout_ms || 0,
      }
      if (ee.id) await apiPut(`/api/admin/sb/egresses/${ee.id}`, body)
      else await apiPost('/api/admin/sb/egresses', body)
      appToast.success('保存成功')
      setShowModal(false)
      await onReload()
    } catch (e: any) {
      appToast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  async function runTest(id: number, concurrent = false) {
    setTestingId(id)
    try {
      const res = await apiPost<any>(`/api/admin/sb/egresses/${id}/test${concurrent ? '?n=16' : ''}`, {})
      setTestResults((prev) => ({ ...prev, [id]: res }))
    } catch (e: any) {
      setTestResults((prev) => ({ ...prev, [id]: { ok: false, via_server: '—', output: e?.message } }))
    } finally {
      setTestingId(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted">静态住宅 IP / 第三方 SOCKS5·HTTP 出网代理（供入站转发选用）</span>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="secondary"
            onPress={() => {
              setImportText('')
              setImportItems([])
              setImportErrors([])
              setShowImport(true)
            }}
          >
            <Upload className="h-3.5 w-3.5" />
            批量粘贴导入
          </Button>
          <Button size="sm" variant="primary" onPress={() => openEgress()}>
            <Plus className="h-3.5 w-3.5" />
            添加代理出口
          </Button>
        </div>
      </div>

      {egresses.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface py-12 text-center text-xs text-muted">
          暂无代理出口
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {egresses.map((r) => {
            const refCount = inbounds.filter((i) => i.egress_id === r.id).length
            const tr = testResults[r.id]
            return (
              <div key={r.id} className="flex flex-col gap-2.5 rounded-[20px] border border-border bg-surface p-4 text-xs shadow-surface">
                <div className="flex items-start justify-between gap-2">
                  <strong className="text-sm text-foreground break-all">{r.name}</strong>
                  <div className="flex shrink-0 gap-1">
                    <StatusPill status="info" label={String(r.type || '').toUpperCase()} />
                    {r.tls_enabled ? <StatusPill status="online" label="TLS" /> : null}
                  </div>
                </div>
                <div className="text-muted">
                  地址：<code className="font-mono text-foreground">{dispHost(r.host)}:{r.port}</code> · 引用 {refCount} 个入站
                </div>
                {tr ? (
                  <div className={`rounded-xl border p-2 text-[11px] ${tr.ok ? 'border-success/35 bg-success/10 text-success' : 'border-danger/35 bg-danger/10 text-danger'}`}>
                    <div>{tr.ok ? '探测通过' : '探测失败'} · via {tr.via_server || '—'}</div>
                    {tr.output ? <div className="mt-0.5 font-mono break-all">{tr.output}</div> : null}
                  </div>
                ) : null}
                <div className="mt-auto flex flex-wrap gap-1.5 border-t border-separator pt-2.5">
                  <Button size="sm" variant="outline" isPending={testingId === r.id} onPress={() => void runTest(r.id, false)}>
                    测试连通
                  </Button>
                  <Button size="sm" variant="outline" isPending={testingId === r.id} onPress={() => void runTest(r.id, true)}>
                    <Zap className="h-3.5 w-3.5" />
                    并发探测
                  </Button>
                  <Button size="sm" variant="outline" onPress={() => openEgress(r)}>
                    <Edit3 className="h-3.5 w-3.5" />
                    编辑
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onPress={async () => {
                      try {
                        const created = await apiPost<any>(`/api/admin/sb/egresses/${r.id}/clone`, {})
                        appToast.success(`已克隆为「${created.name}」`)
                        await onReload()
                      } catch (e: any) {
                        appToast.error(e?.message || '克隆失败')
                      }
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant="danger-soft"
                    onPress={async () => {
                      try {
                        await apiDelete(`/api/admin/sb/egresses/${r.id}`)
                        appToast.success('已删除')
                        await onReload()
                      } catch (e: any) {
                        appToast.error(e?.message || '删除失败')
                      }
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <Modal isOpen={showModal} onOpenChange={setShowModal}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="md" placement="center">
            <Modal.Dialog className="max-h-[90vh] overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-separator pb-3">
                <Modal.Heading className="text-base font-semibold">
                  {ee.id ? '编辑代理出口' : '添加代理出口'}
                </Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 overflow-y-auto py-4 text-xs">
                <div className="flex gap-2">
                  <Input
                    value={parseText}
                    onChange={(e) => setParseText(e.target.value)}
                    placeholder="粘贴 socks5://user:pass@ip:port 快速识别..."
                    className="flex-1"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    isPending={parsing}
                    onPress={async () => {
                      if (!parseText.trim()) return
                      setParsing(true)
                      try {
                        const res = await apiPost<any>('/api/admin/sb/egresses/parse', { text: parseText.trim() })
                        const it = res?.items?.[0]
                        if (!it) throw new Error(res?.errors?.[0]?.error || '无法解析')
                        setEe((prev) => ({
                          ...prev,
                          type: it.type,
                          host: it.host,
                          port: it.port,
                          username: it.username || '',
                          password: it.password || '',
                          tls_enabled: Boolean(it.tls_enabled),
                          sni: it.sni || '',
                          name: prev.name || it.name,
                        }))
                        appToast.success('已解析填入')
                      } catch (e: any) {
                        appToast.error(e?.message || '解析失败')
                      } finally {
                        setParsing(false)
                      }
                    }}
                  >
                    识别填入
                  </Button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block font-medium text-muted">名称 *</label>
                    <Input value={ee.name} onChange={(e) => setEe({ ...ee, name: e.target.value })} />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-muted">类型</label>
                    <select
                      value={ee.type}
                      onChange={(e) =>
                        setEe({
                          ...ee,
                          type: e.target.value,
                          tls_enabled: e.target.value === 'http' ? ee.tls_enabled : false,
                          udp_mode: e.target.value === 'http' && ee.udp_mode === 'passthrough' ? '' : ee.udp_mode,
                        })
                      }
                      className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                    >
                      <option value="socks">SOCKS5</option>
                      <option value="http">HTTP / HTTPS</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-muted">服务器地址 *</label>
                    <Input value={ee.host} onChange={(e) => setEe({ ...ee, host: e.target.value })} />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-muted">端口 *</label>
                    <Input type="number" value={String(ee.port)} onChange={(e) => setEe({ ...ee, port: Number(e.target.value) || 1080 })} />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-muted">用户名</label>
                    <Input value={ee.username} onChange={(e) => setEe({ ...ee, username: e.target.value })} />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-muted">密码</label>
                    <Input type="password" value={ee.password} onChange={(e) => setEe({ ...ee, password: e.target.value })} />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-muted">UDP 策略</label>
                    <select
                      value={ee.udp_mode}
                      onChange={(e) => setEe({ ...ee, udp_mode: e.target.value })}
                      className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                    >
                      <option value="">自动（SOCKS5 透传 / HTTP 阻断）</option>
                      {ee.type === 'socks' ? <option value="passthrough">透传</option> : null}
                      <option value="block">阻断 UDP</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-muted">握手超时 ms (0=5000)</label>
                    <Input
                      type="number"
                      value={String(ee.connect_timeout_ms)}
                      onChange={(e) => setEe({ ...ee, connect_timeout_ms: Number(e.target.value) || 0 })}
                    />
                  </div>
                </div>

                {ee.type === 'http' ? (
                  <div className="space-y-2 border-t border-separator pt-2">
                    <div className="flex items-center justify-between">
                      <span>启用 HTTPS 代理加密 (TLS)</span>
                      <Switch
                        isSelected={ee.tls_enabled}
                        onChange={(v) => setEe({ ...ee, tls_enabled: v })}
                        aria-label="HTTPS TLS"
                      />
                    </div>
                    {ee.tls_enabled ? (
                      <div className="grid grid-cols-2 gap-2">
                        <Input value={ee.sni} onChange={(e) => setEe({ ...ee, sni: e.target.value })} placeholder="SNI（可选）" />
                        <select
                          value={ee.tls_cert_id}
                          onChange={(e) => setEe({ ...ee, tls_cert_id: Number(e.target.value) })}
                          className="h-9 rounded-xl border border-field-border bg-field-background px-2 text-xs text-field-foreground"
                        >
                          <option value={0}>系统根证书</option>
                          {certList.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
                <Button size="sm" variant="secondary" onPress={() => setShowModal(false)}>
                  取消
                </Button>
                <Button size="sm" variant="primary" isPending={saving} onPress={() => void saveEgress()}>
                  保存
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      <Modal isOpen={showImport} onOpenChange={setShowImport}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="md" placement="center">
            <Modal.Dialog className="max-h-[85vh] overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-separator pb-3">
                <Modal.Heading className="text-base font-semibold">批量导入代理出口</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 overflow-y-auto py-4 text-xs">
                <TextArea
                  rows={7}
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder="一行一条：socks5://user:pass@1.2.3.4:1080 或 ip:port:user:pass"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={async () => {
                    if (!importText.trim()) return
                    try {
                      const res = await apiPost<any>('/api/admin/sb/egresses/parse', { text: importText })
                      setImportItems(res?.items || [])
                      setImportErrors(res?.errors || [])
                    } catch (e: any) {
                      appToast.error(e?.message || '解析失败')
                    }
                  }}
                >
                  解析预览
                </Button>
                {importErrors.length ? (
                  <div className="rounded-xl bg-warning/15 p-2 text-warning">
                    {importErrors.map((e, i) => (
                      <div key={i}>第 {e.line} 行：{e.error}</div>
                    ))}
                  </div>
                ) : null}
                {importItems.length ? (
                  <div className="space-y-1">
                    <div className="font-semibold text-foreground">共解析出 {importItems.length} 条：</div>
                    {importItems.slice(0, 20).map((it, i) => (
                      <div key={i} className="flex items-center justify-between rounded bg-surface-secondary/50 px-2 py-1">
                        <span>{it.name}</span>
                        <span className="font-mono text-muted">
                          {String(it.type).toUpperCase()} {it.host}:{it.port}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
                <Button size="sm" variant="secondary" onPress={() => setShowImport(false)}>
                  取消
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  isPending={importing}
                  isDisabled={!importItems.length}
                  onPress={async () => {
                    setImporting(true)
                    let ok = 0
                    for (const it of importItems) {
                      try {
                        await apiPost('/api/admin/sb/egresses', { ...it, tls_cert_id: 0, tls_insecure: false, udp_mode: '', connect_timeout_ms: 0 })
                        ok++
                      } catch {}
                    }
                    setImporting(false)
                    appToast.success(`已导入 ${ok} 条出口`)
                    setShowImport(false)
                    await onReload()
                  }}
                >
                  导入全部 ({importItems.length})
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </div>
  )
}
