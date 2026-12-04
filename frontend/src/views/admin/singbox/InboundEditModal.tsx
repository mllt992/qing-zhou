/**
 * [INPUT]: depends on react, @heroui/react Button/Input/Modal/Switch/TextArea, apiPost, appToast, sing-box shared options
 * [OUTPUT]: exports InboundEditModal full sing-box inbound creation & editing dialog including transport, Hysteria2/Realm, and relay bindings
 * [POS]: modular modal extracted from InboundsTab
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { Button, Input, Modal, Switch, TextArea } from '@heroui/react'
import { apiPost } from '@/api/client'
import { appToast } from '@/components/ui/ToastProvider'
import { LISTEN_OPTS, PROTO_OPTS, RELAY_LANDING_TYPES, SS_OPTS } from './shared'

function buildRandomPaddingScheme(): string {
  const randInt = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min
  return [
    `stop=${randInt(6, 10)}`,
    `0=${randInt(20, 40)}-${randInt(40, 80)}`,
    `1=${randInt(80, 150)}-${randInt(300, 500)}`,
    `2=${randInt(300, 450)}-${randInt(450, 650)},c,${randInt(450, 650)}-${randInt(900, 1200)},c,${randInt(450, 650)}-${randInt(900, 1200)}`,
    `3=${randInt(100, 300)}-${randInt(500, 800)}`,
  ].join('\n')
}

export interface InboundEditModalProps {
  open: boolean
  onOpenChange: (v: boolean) => void
  ie: any
  setIe: (next: any) => void
  machines: any[]
  tlsList: any[]
  inbounds: any[]
  egresses: any[]
  dispHost: (h: string) => string
  realmMinVersion: string
  realmSupported: boolean
  quickCertLoading: boolean
  setQuickCertLoading: (v: boolean) => void
  saving: boolean
  onSave: () => Promise<void>
  onReload: () => Promise<void>
}

export function InboundEditModal({
  open,
  onOpenChange,
  ie,
  setIe,
  machines,
  tlsList,
  inbounds,
  egresses,
  dispHost,
  realmMinVersion,
  realmSupported,
  quickCertLoading,
  setQuickCertLoading,
  saving,
  onSave,
  onReload,
}: InboundEditModalProps) {
  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="lg" placement="center">
          <Modal.Dialog className="max-h-[90vh] overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="border-b border-separator pb-3">
              <Modal.Heading className="text-base font-semibold">
                {ie.id ? `编辑入站 · ${ie.tag}` : '添加入站'}
              </Modal.Heading>
            </Modal.Header>
            <Modal.Body className="space-y-3 overflow-y-auto py-4 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block font-medium text-muted">协议</label>
                  <select
                    disabled={Boolean(ie.id)}
                    value={ie.type}
                    onChange={(e) => setIe({ ...ie, type: e.target.value })}
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                  >
                    {PROTO_OPTS.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">名称 / Tag *</label>
                  <Input value={ie.tag} onChange={(e) => setIe({ ...ie, tag: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">监听端口</label>
                  <Input
                    type="number"
                    min={1}
                    max={65535}
                    value={String(ie.listen_port)}
                    onChange={(e) => setIe({ ...ie, listen_port: Number(e.target.value) || 443 })}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">监听地址</label>
                  <select
                    value={ie.listen}
                    onChange={(e) => setIe({ ...ie, listen: e.target.value })}
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                  >
                    {LISTEN_OPTS.map((l) => (
                      <option key={l.value} value={l.value}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">所属服务器</label>
                  <select
                    value={ie.server_id}
                    onChange={(e) => setIe({ ...ie, server_id: Number(e.target.value) })}
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                  >
                    {machines.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
                {ie.type !== 'shadowsocks' ? (
                  <div>
                    <label className="mb-1 block font-medium text-muted">TLS / Reality</label>
                    <select
                      value={ie.tls_id}
                      onChange={(e) => setIe({ ...ie, tls_id: Number(e.target.value) })}
                      className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                    >
                      <option value={0}>无</option>
                      {tlsList.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.mode})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>

              {ie.type === 'mixed' && !ie.tls_id ? (
                <Button
                  size="sm"
                  variant="outline"
                  isPending={quickCertLoading}
                  onPress={async () => {
                    setQuickCertLoading(true)
                    try {
                      const tls = await apiPost<any>('/api/admin/sb/tls/quick-selfsigned', {
                        server_id: ie.server_id || 0,
                        name: `自签-${ie.tag || 'mixed'}`,
                      })
                      await onReload()
                      setIe({ ...ie, tls_id: tls.id })
                      appToast.success('已生成自签证书并绑定')
                    } catch (e: any) {
                      appToast.error(e?.message || '生成失败')
                    } finally {
                      setQuickCertLoading(false)
                    }
                  }}
                >
                  一键生成自签证书并绑定（→ HTTPS 代理）
                </Button>
              ) : null}

              <div className="grid grid-cols-1 gap-3 border-t border-separator pt-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-muted">落地 / 中转转发目标</label>
                  <select
                    value={ie.upstream_inbound_id}
                    onChange={(e) =>
                      setIe({
                        ...ie,
                        upstream_inbound_id: Number(e.target.value),
                        ...(Number(e.target.value) ? { egress_id: 0 } : {}),
                      })
                    }
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                  >
                    <option value={0}>直接出网（本入站即落地）</option>
                    {inbounds
                      .filter((n) => n.id !== ie.id && n.enabled && RELAY_LANDING_TYPES.includes(n.type))
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.tag} · {String(n.type).toUpperCase()}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">代理出口</label>
                  <select
                    value={ie.egress_id}
                    onChange={(e) =>
                      setIe({
                        ...ie,
                        egress_id: Number(e.target.value),
                        ...(Number(e.target.value) ? { upstream_inbound_id: 0 } : {}),
                      })
                    }
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                  >
                    <option value={0}>不使用（直接出网）</option>
                    {egresses.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.name} · {dispHost(e.host)}:{e.port}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {ie.type === 'vless' && ie.tls_id ? (
                <div>
                  <label className="mb-1 block font-medium text-muted">Flow</label>
                  <select
                    value={ie.flow}
                    onChange={(e) => setIe({ ...ie, flow: e.target.value })}
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                  >
                    <option value="xtls-rprx-vision">xtls-rprx-vision（推荐）</option>
                    <option value="none">关闭</option>
                  </select>
                </div>
              ) : null}

              {ie.type === 'shadowsocks' ? (
                <div>
                  <label className="mb-1 block font-medium text-muted">加密方式</label>
                  <select
                    value={ie.ss_method}
                    onChange={(e) => setIe({ ...ie, ss_method: e.target.value })}
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                  >
                    {SS_OPTS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              {ie.type === 'hysteria2' ? (
                <div className="space-y-3 rounded-xl border border-border bg-surface-secondary/40 p-3">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-muted">上行 Mbps</label>
                      <Input type="number" value={String(ie.up_mbps)} onChange={(e) => setIe({ ...ie, up_mbps: Number(e.target.value) || 0 })} />
                    </div>
                    <div>
                      <label className="mb-1 block text-muted">下行 Mbps</label>
                      <Input type="number" value={String(ie.down_mbps)} onChange={(e) => setIe({ ...ie, down_mbps: Number(e.target.value) || 0 })} />
                    </div>
                    <div>
                      <label className="mb-1 block text-muted">混淆类型</label>
                      <select
                        value={ie.obfs_type}
                        onChange={(e) => setIe({ ...ie, obfs_type: e.target.value })}
                        className="h-9 w-full rounded-xl border border-field-border bg-field-background px-2 text-xs text-field-foreground"
                      >
                        <option value="">关闭</option>
                        <option value="salamander">salamander</option>
                        <option value="gecko">gecko (1.14+)</option>
                      </select>
                    </div>
                  </div>
                  {ie.obfs_type ? (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <div className={ie.obfs_type === 'gecko' ? '' : 'sm:col-span-3'}>
                        <label className="mb-1 block text-muted">混淆密码 *</label>
                        <Input
                          value={ie.obfs_password}
                          onChange={(e) => setIe({ ...ie, obfs_password: e.target.value })}
                          placeholder="输入混淆密码"
                        />
                      </div>
                      {ie.obfs_type === 'gecko' ? (
                        <>
                          <div>
                            <label className="mb-1 block text-muted">最小包长（可选）</label>
                            <Input
                              type="number"
                              min={0}
                              value={String(ie.obfs_min_packet || 0)}
                              onChange={(e) => setIe({ ...ie, obfs_min_packet: Math.max(0, Number(e.target.value) || 0) })}
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-muted">最大包长（可选）</label>
                            <Input
                              type="number"
                              min={0}
                              value={String(ie.obfs_max_packet || 0)}
                              onChange={(e) => setIe({ ...ie, obfs_max_packet: Math.max(0, Number(e.target.value) || 0) })}
                            />
                          </div>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between">
                    <span>Hysteria Realm (NAT 穿透 · 需 sing-box ≥ {realmMinVersion})</span>
                    <Switch
                      isSelected={ie.realm_enabled}
                      isDisabled={!realmSupported && !ie.realm_enabled}
                      onChange={(v) => setIe({ ...ie, realm_enabled: v })}
                      aria-label="Hysteria Realm"
                    />
                  </div>
                  {ie.realm_enabled ? (
                    <div className="grid grid-cols-2 gap-2">
                      <Input
                        value={ie.realm_server_url}
                        onChange={(e) => setIe({ ...ie, realm_server_url: e.target.value })}
                        placeholder="Realm 服务地址"
                      />
                      <Input value={ie.realm_id} onChange={(e) => setIe({ ...ie, realm_id: e.target.value })} placeholder="Realm ID" />
                      <Input value={ie.realm_token} onChange={(e) => setIe({ ...ie, realm_token: e.target.value })} placeholder="Token（可选）" />
                      <TextArea
                        rows={2}
                        value={ie.realm_stun}
                        onChange={(e) => setIe({ ...ie, realm_stun: e.target.value })}
                        placeholder="STUN 服务器（每行一个）"
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}

              {ie.type === 'anytls' ? (
                <div className="space-y-3 rounded-xl border border-border bg-surface-secondary/40 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="font-medium text-muted">AnyTLS Padding Scheme</label>
                    <div className="flex items-center gap-2">
                      <select
                        value={ie.anytls_padding_mode || 'default'}
                        onChange={(e) => {
                          const mode = e.target.value as 'default' | 'random' | 'custom'
                          if (mode === 'random') {
                            setIe({ ...ie, anytls_padding_mode: mode, anytls_padding_scheme: buildRandomPaddingScheme() })
                          } else {
                            setIe({ ...ie, anytls_padding_mode: mode })
                          }
                        }}
                        className="h-8 rounded-lg border border-field-border bg-field-background px-2 text-xs text-field-foreground"
                        aria-label="AnyTLS Padding 模式"
                      >
                        <option value="default">内核默认（推荐）</option>
                        <option value="random">随机生成</option>
                        <option value="custom">自定义</option>
                      </select>
                      {ie.anytls_padding_mode === 'random' ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onPress={() => setIe({ ...ie, anytls_padding_scheme: buildRandomPaddingScheme() })}
                        >
                          重新生成
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  {ie.anytls_padding_mode === 'default' ? (
                    <p className="text-[11px] text-muted">省略 padding_scheme 字段，由 sing-box 内核使用默认填充策略。</p>
                  ) : (
                    <TextArea
                      rows={4}
                      value={ie.anytls_padding_scheme || ''}
                      onChange={(e) => setIe({ ...ie, anytls_padding_scheme: e.target.value })}
                      placeholder={'每行一条规则，例如：\nstop=8\n0=30-30\n1=100-400'}
                    />
                  )}
                </div>
              ) : null}

              {['vless', 'vmess', 'trojan'].includes(ie.type) ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block font-medium text-muted">传输协议</label>
                    <select
                      value={ie.net}
                      onChange={(e) => setIe({ ...ie, net: e.target.value })}
                      className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
                    >
                      <option value="tcp">TCP</option>
                      <option value="ws">WebSocket</option>
                      <option value="grpc">gRPC</option>
                      <option value="httpupgrade">HTTPUpgrade</option>
                    </select>
                  </div>
                  {ie.net === 'ws' || ie.net === 'httpupgrade' ? (
                    <>
                      <div>
                        <label className="mb-1 block font-medium text-muted">路径</label>
                        <Input value={ie.ws_path} onChange={(e) => setIe({ ...ie, ws_path: e.target.value })} />
                      </div>
                      <div>
                        <label className="mb-1 block font-medium text-muted">Host 头</label>
                        <Input value={ie.ws_host} onChange={(e) => setIe({ ...ie, ws_host: e.target.value })} />
                      </div>
                    </>
                  ) : ie.net === 'grpc' ? (
                    <div>
                      <label className="mb-1 block font-medium text-muted">gRPC Service</label>
                      <Input value={ie.grpc_service} onChange={(e) => setIe({ ...ie, grpc_service: e.target.value })} />
                      {ie.grpc_service.includes('/') ? (
                        <p className="mt-1 text-[11px] text-warning">
                          service_name 含「/」可能导致部分客户端路径拼接异常，建议使用纯名称
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="flex flex-wrap gap-6 border-t border-separator pt-2">
                <label className="flex items-center gap-2">
                  <Switch isSelected={ie.enabled} onChange={(v) => setIe({ ...ie, enabled: v })} aria-label="启用" />
                  <span>启用入站</span>
                </label>
                <label className="flex items-center gap-2">
                  <Switch isSelected={ie.tfo} onChange={(v) => setIe({ ...ie, tfo: v })} aria-label="TFO" />
                  <span>TCP Fast Open</span>
                </label>
                <label className="flex items-center gap-2">
                  <Switch isSelected={ie.mptcp} onChange={(v) => setIe({ ...ie, mptcp: v })} aria-label="MPTCP" />
                  <span>MPTCP</span>
                </label>
              </div>
            </Modal.Body>
            <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
              <Button size="sm" variant="secondary" onPress={() => onOpenChange(false)}>
                取消
              </Button>
              <Button size="sm" variant="primary" isPending={saving} onPress={() => void onSave()}>
                保存
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}
