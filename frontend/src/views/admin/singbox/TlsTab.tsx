/**
 * [INPUT]: depends on react, @heroui/react Button/Input/Modal/SearchField/Switch/TextArea, sniForCert, apiGet/apiPost/apiPut/apiDelete
 * [OUTPUT]: exports TlsTab component managing machine-grouped TLS/Reality/ECH configurations
 * [POS]: TLS tab inside AdminSingboxView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useMemo, useState } from 'react'
import { Button, Input, Modal, SearchField, Switch, TextArea } from '@heroui/react'
import { ArrowDown, ArrowUp, Copy, Edit3, KeyRound, Plus, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiPost, apiPut } from '@/api/client'
import { SectionCard, StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { sniForCert } from '@/utils/certSni'
import { FP_OPTS, SNI_PRESETS, VER_OPTS, jp } from './shared'

export function TlsTab({
  machines,
  tlsList,
  certList,
  inbounds,
  showIp,
  onReload,
}: {
  machines: any[]
  tlsList: any[]
  certList: any[]
  inbounds: any[]
  showIp: boolean
  onReload: () => Promise<void>
}) {
  const [search, setSearch] = useState('')
  const [showModal, setShowModal] = useState(false)
  const [saving, setSaving] = useState(false)
  const [genLoading, setGenLoading] = useState(false)
  const [genCertLoading, setGenCertLoading] = useState(false)
  const [genEchLoading, setGenEchLoading] = useState(false)
  const [acmeLoading, setAcmeLoading] = useState(false)
  const [sniResult, setSniResult] = useState<any>(null)
  const [hsResult, setHsResult] = useState<any>(null)

  const [te, setTe] = useState({
    id: 0,
    mode: 'reality',
    name: '',
    server_id: 0,
    server_name: 'www.microsoft.com',
    handshake_server: '',
    handshake_port: 443,
    fingerprint: 'chrome',
    private_key: '',
    public_key: '',
    short_ids: [''],
    certificate: '',
    key: '',
    alpn: ['h3', 'h2', 'http/1.1'] as string[],
    min_version: '',
    max_version: '',
    insecure: false,
    cert_id: 0,
    ech_enabled: false,
    ech_has_key: false,
    ech_public_name: '',
    ech_config: '',
    ech_key_token: '',
  })

  const [acme, setAcme] = useState({ method: 'dns-cf', cf_token: '', webroot: '', email: '' })

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase()
    return machines
      .map((m) => {
        const items = tlsList.filter((t) => {
          if ((t.server_id || 0) !== m.id) return false
          if (!q) return true
          return (
            String(t.name || '').toLowerCase().includes(q) ||
            String(jp(t.server_json).server_name || '').toLowerCase().includes(q)
          )
        })
        return { machine: m, items }
      })
      .filter((g) => !q || g.items.length > 0)
  }, [machines, tlsList, search])

  function openTls(t?: any, clone = false, presetServerId = 0) {
    setSniResult(null)
    setHsResult(null)
    setAcme({ method: 'dns-cf', cf_token: '', webroot: '', email: '' })
    if (t) {
      const s = jp(t.server_json)
      const c = jp(t.client_json)
      const r = s.reality || {}
      const hs = r.handshake || {}
      let sids: string[] = Array.isArray(r.short_id) ? r.short_id.filter(Boolean) : r.short_id ? [r.short_id] : []
      if (c.short_id && !sids.includes(c.short_id)) sids.unshift(c.short_id)
      setTe({
        id: clone ? 0 : t.id,
        mode: t.mode || 'reality',
        name: clone ? `${t.name} (副本)` : t.name,
        server_id: t.server_id || 0,
        server_name: s.server_name || '',
        handshake_server: hs.server || '',
        handshake_port: hs.server_port || 443,
        fingerprint: c.utls?.fingerprint || 'chrome',
        private_key: r.private_key || '',
        public_key: c.reality?.public_key || '',
        short_ids: sids.length ? sids : [''],
        certificate: Array.isArray(s.certificate) ? s.certificate.join('\n') : s.certificate || '',
        key: Array.isArray(s.key) ? s.key.join('\n') : s.key || '',
        alpn: s.alpn || [],
        min_version: s.min_version || '',
        max_version: s.max_version || '',
        insecure: Boolean(c.insecure),
        cert_id: t.cert_id || 0,
        ech_enabled: Boolean(t.ech_enabled),
        ech_has_key: clone ? false : Boolean(t.ech_has_key),
        ech_public_name: t.ech_public_name || '',
        ech_config: clone ? '' : t.ech_config || '',
        ech_key_token: '',
      })
    } else {
      setTe({
        id: 0,
        mode: 'reality',
        name: '',
        server_id: presetServerId,
        server_name: 'www.microsoft.com',
        handshake_server: '',
        handshake_port: 443,
        fingerprint: 'chrome',
        private_key: '',
        public_key: '',
        short_ids: [''],
        certificate: '',
        key: '',
        alpn: ['h3', 'h2', 'http/1.1'],
        min_version: '',
        max_version: '',
        insecure: false,
        cert_id: 0,
        ech_enabled: false,
        ech_has_key: false,
        ech_public_name: '',
        ech_config: '',
        ech_key_token: '',
      })
    }
    setShowModal(true)
  }

  async function moveTls(items: any[], idx: number, dir: -1 | 1) {
    const target = idx + dir
    if (target < 0 || target >= items.length) return
    const arr = [...tlsList]
    const i = arr.findIndex((x) => x.id === items[idx].id)
    const j = arr.findIndex((x) => x.id === items[target].id)
    if (i < 0 || j < 0) return
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
    try {
      await apiPost('/api/admin/sb/tls/reorder', { ids: arr.map((x) => x.id) })
      await onReload()
    } catch (e: any) {
      appToast.error(e?.message || '排序失败')
    }
  }

  async function saveTls() {
    if (!te.name.trim() || !te.server_name.trim()) {
      appToast.error('名称与 SNI 必填')
      return
    }
    if (te.mode !== 'reality' && te.ech_enabled) {
      if (te.max_version === '1.2') {
        appToast.error('启用 ECH 需要 TLS 1.3，最高版本不能为 1.2')
        return
      }
      if (!te.ech_has_key && !te.ech_key_token && !te.ech_public_name.trim()) {
        appToast.error('启用 ECH 请先填写公开名称并生成 ECH 密钥')
        return
      }
    }
    setSaving(true)
    try {
      const ep = te.mode === 'reality' ? '/api/admin/sb/tls/reality' : '/api/admin/sb/tls/cert'
      const url = te.id ? `${ep}/${te.id}` : ep
      const body =
        te.mode === 'reality'
          ? {
              name: te.name,
              server_id: te.server_id,
              server_name: te.server_name,
              handshake_server: te.handshake_server,
              handshake_port: te.handshake_port,
              fingerprint: te.fingerprint,
              private_key: te.private_key,
              public_key: te.public_key,
              short_ids: te.short_ids.filter((s) => s.trim()),
            }
          : {
              name: te.name,
              server_id: te.server_id,
              server_name: te.server_name,
              cert_id: te.cert_id || 0,
              certificate: te.certificate,
              key: te.key,
              insecure: te.insecure,
              alpn: te.alpn,
              fingerprint: te.fingerprint,
              min_version: te.min_version,
              max_version: te.max_version,
              ech_enabled: te.ech_enabled,
              ech_key_token: te.ech_key_token,
              ech_public_name: te.ech_public_name.trim(),
            }
      if (te.id) await apiPut(url, body)
      else await apiPost(url, body)
      appToast.success('保存成功')
      setShowModal(false)
      await onReload()
    } catch (e: any) {
      appToast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SearchField aria-label="搜索 TLS" value={search} onChange={setSearch} className="w-64">
          <Input placeholder="搜索 TLS 名称或 SNI..." />
        </SearchField>
        <Button size="sm" variant="primary" onPress={() => openTls()}>
          <Plus className="h-3.5 w-3.5" />
          添加 TLS / Reality
        </Button>
      </div>

      {groups.map((g) => (
        <SectionCard
          key={g.machine.id}
          title={g.machine.name}
          subtitle={`${g.items.length} 项配置${showIp && !g.machine.isLocal ? ` · ${g.machine.host}` : ''}`}
          extra={
            <Button size="sm" variant="outline" onPress={() => openTls(undefined, false, g.machine.id)}>
              + 新增
            </Button>
          }
        >
          {g.items.length === 0 ? (
            <div className="py-5 text-center text-xs text-muted">该机器暂无 TLS 配置</div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {g.items.map((t: any, idx: number) => {
                const sni = jp(t.server_json).server_name || '—'
                const refCount = inbounds.filter((n) => n.tls_id === t.id).length
                return (
                  <div key={t.id} className="flex flex-col gap-2 rounded-2xl border border-border bg-surface-secondary/40 p-3.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-foreground break-all">{t.name}</span>
                      <div className="flex shrink-0 gap-1">
                        <StatusPill status={t.mode === 'reality' ? 'info' : 'online'} label={t.mode === 'reality' ? 'Reality' : 'Cert'} />
                        {t.ech_enabled ? <StatusPill status="warning" label="ECH" /> : null}
                      </div>
                    </div>
                    <div className="text-muted">
                      SNI：<code className="font-mono text-foreground">{sni}</code> · 引用 {refCount} 个入站
                    </div>
                    <div className="mt-auto flex items-center gap-1 border-t border-separator pt-2">
                      <Button size="sm" variant="outline" onPress={() => openTls(t)}>
                        <Edit3 className="h-3.5 w-3.5" />
                        编辑
                      </Button>
                      <Button size="sm" variant="outline" onPress={() => openTls(t, true)}>
                        <Copy className="h-3.5 w-3.5" />
                        复制
                      </Button>
                      <Button
                        size="sm"
                        variant="danger-soft"
                        onPress={async () => {
                          try {
                            await apiDelete(`/api/admin/sb/tls/${t.id}`)
                            appToast.success('已删除')
                            await onReload()
                          } catch (e: any) {
                            appToast.error(e?.message || '删除失败')
                          }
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
                          onPress={() => void moveTls(g.items, idx, -1)}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          isIconOnly
                          size="sm"
                          variant="outline"
                          isDisabled={idx === g.items.length - 1}
                          aria-label="下移"
                          onPress={() => void moveTls(g.items, idx, 1)}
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

      <Modal isOpen={showModal} onOpenChange={setShowModal}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="lg" placement="center">
            <Modal.Dialog className="max-h-[90vh] overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-separator pb-3">
                <Modal.Heading className="text-base font-semibold">
                  {te.id ? '编辑 TLS / Reality' : '添加 TLS / Reality'}
                </Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 overflow-y-auto py-4 text-xs">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block font-medium text-muted">模式</label>
                    <select
                      disabled={Boolean(te.id)}
                      value={te.mode}
                      onChange={(e) => setTe({ ...te, mode: e.target.value })}
                      className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                    >
                      <option value="reality">Reality</option>
                      <option value="cert">普通证书 TLS</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-muted">名称 *</label>
                    <Input value={te.name} onChange={(e) => setTe({ ...te, name: e.target.value })} />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-muted">所属服务器</label>
                    <select
                      value={te.server_id}
                      onChange={(e) => setTe({ ...te, server_id: Number(e.target.value) })}
                      className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                    >
                      {machines.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block font-medium text-muted">SNI / server_name *</label>
                  <div className="flex flex-wrap gap-2">
                    <Input
                      value={te.server_name}
                      onChange={(e) => setTe({ ...te, server_name: e.target.value })}
                      className="flex-1"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      onPress={async () => {
                        if (!te.server_name.trim()) return
                        try {
                          setSniResult(
                            await apiGet(`/api/admin/sb/sni-test?host=${encodeURIComponent(te.server_name.trim())}`),
                          )
                        } catch (e: any) {
                          appToast.error(e?.message || '测试失败')
                        }
                      }}
                    >
                      检测 SNI
                    </Button>
                  </div>
                  {te.mode === 'reality' ? (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {SNI_PRESETS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setTe({ ...te, server_name: p })}
                          className="cursor-pointer rounded border border-border px-2 py-0.5 text-[11px] text-muted hover:text-foreground"
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {sniResult ? (
                    <div className="mt-1 text-[11px] text-accent">
                      {sniResult.ok ? `TLS 1.3 正常 · ${sniResult.ms}ms` : sniResult.error || '不可用'}
                    </div>
                  ) : null}
                </div>

                {te.mode === 'reality' ? (
                  <>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block font-medium text-muted">Handshake Server（可选）</label>
                        <Input
                          value={te.handshake_server}
                          onChange={(e) => setTe({ ...te, handshake_server: e.target.value })}
                          placeholder="留空同 SNI"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-medium text-muted">Handshake 端口</label>
                        <div className="flex gap-1.5">
                          <Input
                            type="number"
                            value={String(te.handshake_port)}
                            onChange={(e) => setTe({ ...te, handshake_port: Number(e.target.value) || 443 })}
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            onPress={async () => {
                              const host = (te.handshake_server || te.server_name).trim()
                              if (!host) return
                              try {
                                setHsResult(
                                  await apiGet(`/api/admin/sb/sni-test?host=${encodeURIComponent(host)}&port=${te.handshake_port || 443}`),
                                )
                              } catch (e: any) {
                                appToast.error(e?.message || '测试失败')
                              }
                            }}
                          >
                            测试
                          </Button>
                        </div>
                        {hsResult ? (
                          <div className="mt-1 text-[11px] text-accent">
                            {hsResult.ok ? `${hsResult.ms}ms` : hsResult.error}
                          </div>
                        ) : null}
                      </div>
                      <div>
                        <label className="mb-1 block font-medium text-muted">uTLS 指纹</label>
                        <select
                          value={te.fingerprint}
                          onChange={(e) => setTe({ ...te, fingerprint: e.target.value })}
                          className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                        >
                          {FP_OPTS.map((f) => (
                            <option key={f} value={f}>
                              {f}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="space-y-2 rounded-xl border border-border bg-surface-secondary/40 p-3">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground">Reality 密钥对与 Short ID</span>
                        <Button
                          size="sm"
                          variant="primary"
                          isPending={genLoading}
                          onPress={async () => {
                            setGenLoading(true)
                            try {
                              const r = await apiPost<any>('/api/admin/sb/reality-keypair')
                              const sids = [...te.short_ids]
                              sids[0] = r?.short_id || ''
                              setTe({ ...te, private_key: r?.private_key || '', public_key: r?.public_key || '', short_ids: sids })
                              appToast.success('密钥对已生成')
                            } catch (e: any) {
                              appToast.error(e?.message || '生成失败')
                            } finally {
                              setGenLoading(false)
                            }
                          }}
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          生成密钥对
                        </Button>
                      </div>
                      <div>
                        <label className="mb-1 block text-muted">Private Key</label>
                        <Input value={te.private_key} onChange={(e) => setTe({ ...te, private_key: e.target.value })} />
                      </div>
                      <div>
                        <label className="mb-1 block text-muted">Public Key</label>
                        <Input value={te.public_key} onChange={(e) => setTe({ ...te, public_key: e.target.value })} />
                      </div>
                      <div>
                        <label className="mb-1 block text-muted">Short ID（逗号分隔多个）</label>
                        <Input
                          value={te.short_ids.join(',')}
                          onChange={(e) => setTe({ ...te, short_ids: e.target.value.split(',').map((x) => x.trim()) })}
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="mb-1 block font-medium text-muted">引用托管证书（推荐，自动同步续期）</label>
                      <select
                        value={te.cert_id}
                        onChange={(e) => {
                          const cid = Number(e.target.value)
                          const cert = certList.find((c) => c.id === cid)
                          setTe({
                            ...te,
                            cert_id: cid,
                            server_name: cert?.domain ? sniForCert(te.server_name, cert.domain) : te.server_name,
                            insecure: cert ? Boolean(cert.self_signed) : te.insecure,
                          })
                        }}
                        className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                      >
                        <option value={0}>不引用（手动粘贴 PEM 或一键自签）</option>
                        {certList.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}（{c.domain || '无域名'}）
                          </option>
                        ))}
                      </select>
                    </div>

                    {!te.cert_id ? (
                      <div className="space-y-2 rounded-xl border border-border bg-surface-secondary/40 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">手动 PEM / 一键自签</span>
                          <Button
                            size="sm"
                            variant="outline"
                            isPending={genCertLoading}
                            onPress={async () => {
                              if (!te.server_name.trim()) return
                              setGenCertLoading(true)
                              try {
                                const r = await apiPost<any>('/api/admin/sb/tls/self-signed', { server_name: te.server_name.trim() })
                                setTe({ ...te, certificate: r?.certificate || '', key: r?.key || '', insecure: true })
                                appToast.success('自签证书已填入')
                              } catch (e: any) {
                                appToast.error(e?.message || '生成失败')
                              } finally {
                                setGenCertLoading(false)
                              }
                            }}
                          >
                            一键自签证书
                          </Button>
                        </div>
                        <TextArea
                          rows={3}
                          value={te.certificate}
                          onChange={(e) => setTe({ ...te, certificate: e.target.value })}
                          placeholder="证书 PEM..."
                        />
                        <TextArea
                          rows={3}
                          value={te.key}
                          onChange={(e) => setTe({ ...te, key: e.target.value })}
                          placeholder="私钥 PEM..."
                        />
                        <div className="grid grid-cols-1 gap-2 border-t border-separator pt-2 sm:grid-cols-3">
                          <Input
                            value={acme.cf_token}
                            onChange={(e) => setAcme({ ...acme, cf_token: e.target.value })}
                            placeholder="CF API Token（可选直接申请 ACME）"
                          />
                          <Input
                            value={acme.email}
                            onChange={(e) => setAcme({ ...acme, email: e.target.value })}
                            placeholder="ACME 邮箱"
                          />
                          <Button
                            size="sm"
                            variant="secondary"
                            isPending={acmeLoading}
                            onPress={async () => {
                              setAcmeLoading(true)
                              try {
                                await apiPost('/api/admin/sb/tls/acme', {
                                  name: te.name,
                                  server_id: te.server_id || 0,
                                  server_name: te.server_name.trim(),
                                  ...acme,
                                })
                                appToast.success('ACME 证书已申请保存')
                                setShowModal(false)
                                await onReload()
                              } catch (e: any) {
                                appToast.error(e?.message || 'ACME 申请失败')
                              } finally {
                                setAcmeLoading(false)
                              }
                            }}
                          >
                            直接申请 ACME
                          </Button>
                        </div>
                      </div>
                    ) : null}

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block font-medium text-muted">最小 TLS</label>
                        <select
                          value={te.min_version}
                          onChange={(e) => setTe({ ...te, min_version: e.target.value })}
                          className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                        >
                          <option value="">默认</option>
                          {VER_OPTS.map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block font-medium text-muted">最大 TLS</label>
                        <select
                          value={te.max_version}
                          onChange={(e) => setTe({ ...te, max_version: e.target.value })}
                          className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                        >
                          <option value="">默认</option>
                          {VER_OPTS.map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="flex items-end pb-1">
                        <label className="flex items-center gap-2">
                          <Switch
                            isSelected={te.insecure}
                            onChange={(v) => setTe({ ...te, insecure: v })}
                            aria-label="允许不安全"
                          />
                          <span>允许不校验证书</span>
                        </label>
                      </div>
                    </div>

                    <div className="space-y-2 rounded-xl border border-border bg-surface-secondary/40 p-3">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground">ECH (Encrypted Client Hello)</span>
                        <Switch
                          isSelected={te.ech_enabled}
                          onChange={(v) => setTe({ ...te, ech_enabled: v })}
                          aria-label="启用 ECH"
                        />
                      </div>
                      {te.ech_enabled ? (
                        <div className="space-y-2">
                          <div className="flex flex-wrap gap-2">
                            <Input
                              value={te.ech_public_name}
                              onChange={(e) =>
                                setTe({ ...te, ech_public_name: e.target.value, ech_key_token: '', ech_config: '' })
                              }
                              placeholder="ECH 公开名称（外层 SNI）"
                              className="flex-1"
                            />
                            <Button
                              size="sm"
                              variant="outline"
                              isPending={genEchLoading}
                              onPress={async () => {
                                if (!te.ech_public_name.trim()) return
                                setGenEchLoading(true)
                                try {
                                  const r = await apiPost<any>('/api/admin/sb/tls/ech-keygen', {
                                    public_name: te.ech_public_name.trim(),
                                  })
                                  setTe({
                                    ...te,
                                    ech_public_name: r?.public_name || te.ech_public_name,
                                    ech_config: r?.config_base64 || '',
                                    ech_key_token: r?.key_token || '',
                                    ech_has_key: Boolean(r?.key_token),
                                  })
                                  appToast.success('ECH 密钥已生成')
                                } catch (e: any) {
                                  appToast.error(e?.message || '生成失败')
                                } finally {
                                  setGenEchLoading(false)
                                }
                              }}
                            >
                              生成 ECH 密钥
                            </Button>
                          </div>
                          <p className="text-[11px] text-warning">
                            提示：本地生成的 ECH 密钥仅适用于直连节点；若域名套用 CDN 代理，外层 TLS 由 CDN 终结，本地 ECH 密钥不会生效。
                          </p>
                        </div>
                      ) : null}
                    </div>
                  </>
                )}
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
                <Button size="sm" variant="secondary" onPress={() => setShowModal(false)}>
                  取消
                </Button>
                <Button size="sm" variant="primary" isPending={saving} onPress={() => void saveTls()}>
                  保存
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </div>
  )
}
