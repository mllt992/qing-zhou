/**
 * [INPUT]: depends on react, react-router-dom, @heroui/react Button/Input/Modal/Spinner/Switch/TextArea, ReuiBlocks, ConfirmModal, apiGet/apiList/apiPost/apiPut/apiDelete
 * [OUTPUT]: exports AdminCertsView TLS certificate inventory, ACME issuance/reissue, PEM paste, self-signed generator, and export modal
 * [POS]: admin route /admin/certs
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Input, Modal, Spinner, Switch, TextArea } from '@heroui/react'
import { Copy, FileKey, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost, apiPut } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { BentoMetricCard, StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { copyText } from '@/utils/clipboard'
import { fmtDateTime } from '@/utils/format'

function statusMeta(c: any): { status: 'online' | 'warning' | 'offline' | 'info'; label: string } {
  switch (c.status) {
    case 'valid':
      return { status: 'online', label: '有效' }
    case 'expiring':
      return { status: 'warning', label: '即将到期' }
    case 'expired':
      return { status: 'offline', label: '已过期' }
    case 'decrypt_failed':
      return { status: 'offline', label: '无法解密' }
    default:
      return { status: 'info', label: '未知' }
  }
}

function sourceLabel(s: string) {
  return ({ acme: 'ACME 真实证书', paste: '粘贴导入', selfsigned: '自签证书' } as Record<string, string>)[s] || s
}

function methodLabel(m: string) {
  return ({ 'dns-cf': 'Cloudflare DNS', webroot: 'Webroot', 'http-01': 'HTTP-01' } as Record<string, string>)[m] || 'Cloudflare DNS'
}

function profileLabel(p: string) {
  return ({ auto: '自动兼容', compatible: '最大兼容', modern: '现代优先' } as Record<string, string>)[p] || '旧版沿用'
}

export function AdminCertsView() {
  const [certs, setCerts] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [renewingId, setRenewingId] = useState(0)

  const [showAcme, setShowAcme] = useState(false)
  const [reissueId, setReissueId] = useState(0)
  const [acme, setAcme] = useState({
    name: '',
    domain: '',
    method: 'dns-cf',
    webroot: '',
    acme_profile: 'auto',
  })

  const [showPaste, setShowPaste] = useState(false)
  const [paste, setPaste] = useState({ name: '', domain: '', certificate: '', key: '' })

  const [showSelf, setShowSelf] = useState(false)
  const [selfForm, setSelfForm] = useState({ name: '', server_name: '', sans: '', days: 3650 })

  const [showExport, setShowExport] = useState(false)
  const [exp, setExp] = useState({ name: '', certificate: '', key: '' })

  const [delTarget, setDelTarget] = useState<any | null>(null)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setCerts(await apiList('/api/admin/certs'))
    } catch {} finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  function openAcme(c?: any) {
    if (c?.id) {
      setReissueId(c.id)
      setAcme({
        name: c.name || '',
        domain: c.domain || '',
        method: c.acme_method || 'dns-cf',
        webroot: '',
        acme_profile: c.acme_profile || (String(c.actual_key_type || '').startsWith('ECDSA') ? 'modern' : 'auto'),
      })
    } else {
      setReissueId(0)
      setAcme({ name: '', domain: '', method: 'dns-cf', webroot: '', acme_profile: 'auto' })
    }
    setShowAcme(true)
  }

  async function submitAcme() {
    if (!acme.name.trim() || !acme.domain.trim()) {
      appToast.error('名称和域名必填')
      return
    }
    setSubmitting(true)
    try {
      if (reissueId) {
        await apiPost(`/api/admin/certs/${reissueId}/reissue`, acme, { timeoutMs: 300_000 })
        appToast.success('证书已重新申请并同步更新')
      } else {
        await apiPost('/api/admin/certs/acme', acme, { timeoutMs: 300_000 })
        appToast.success('证书申请成功')
      }
      setShowAcme(false)
      await load()
    } catch (e: any) {
      appToast.error(e?.message || '申请失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function submitPaste() {
    if (!paste.name.trim() || !paste.certificate.trim() || !paste.key.trim()) {
      appToast.error('名称、证书与私钥必填')
      return
    }
    setSubmitting(true)
    try {
      await apiPost('/api/admin/certs/paste', paste)
      appToast.success('已保存')
      setShowPaste(false)
      await load()
    } catch (e: any) {
      appToast.error(e?.message || '导入失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function submitSelf() {
    if (!selfForm.name.trim() || !selfForm.server_name.trim()) {
      appToast.error('名称和 SNI 必填')
      return
    }
    setSubmitting(true)
    try {
      const sans = selfForm.sans
        .split(/[\s,，、]+/)
        .map((x) => x.trim())
        .filter(Boolean)
      await apiPost('/api/admin/certs/self-signed', {
        name: selfForm.name,
        server_name: selfForm.server_name,
        days: selfForm.days,
        sans,
      })
      appToast.success('已生成')
      setShowSelf(false)
      await load()
    } catch (e: any) {
      appToast.error(e?.message || '生成失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function renew(c: any) {
    setRenewingId(c.id)
    try {
      await apiPost(`/api/admin/certs/${c.id}/renew`, undefined, { timeoutMs: 300_000 })
      appToast.success('续期成功')
      await load()
    } catch (e: any) {
      appToast.error(e?.message || '续期失败')
      await load()
    } finally {
      setRenewingId(0)
    }
  }

  async function toggleAuto(c: any, v: boolean) {
    try {
      await apiPut(`/api/admin/certs/${c.id}`, { auto_renew: v })
      setCerts((prev) => prev.map((x) => (x.id === c.id ? { ...x, auto_renew: v } : x)))
      appToast.success(v ? '已开启自动续期' : '已关闭自动续期')
    } catch (e: any) {
      appToast.error(e?.message || '更新失败')
    }
  }

  async function exportCert(c: any) {
    try {
      const data = await apiGet<any>(`/api/admin/certs/${c.id}/export`)
      setExp({ name: c.name || '', certificate: data?.certificate || '', key: data?.key || '' })
      setShowExport(true)
    } catch (e: any) {
      appToast.error(e?.message || '导出失败')
    }
  }

  async function confirmDelete() {
    if (!delTarget) return
    setDeleting(true)
    try {
      await apiDelete(`/api/admin/certs/${delTarget.id}`)
      appToast.success('已删除')
      setDelTarget(null)
      await load()
    } catch (e: any) {
      appToast.error(e?.message || '删除失败')
    } finally {
      setDeleting(false)
    }
  }

  const expiringCount = certs.filter((c) => c.days_left >= 0 && c.days_left <= 30).length

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">证书管理</h2>
          <p className="mt-0.5 text-xs text-muted">证书签发、导入、自动续期、SHA-256 指纹固定与节点 TLS 引用。</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            onPress={() => {
              setSelfForm({ name: '', server_name: '', sans: '', days: 3650 })
              setShowSelf(true)
            }}
          >
            生成自签证书
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onPress={() => {
              setPaste({ name: '', domain: '', certificate: '', key: '' })
              setShowPaste(true)
            }}
          >
            粘贴已有证书
          </Button>
          <Button size="sm" variant="primary" onPress={() => openAcme()}>
            <Plus className="h-3.5 w-3.5" />
            申请真实证书（ACME）
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <BentoMetricCard label="全部托管证书" value={String(certs.length)} icon={<ShieldCheck className="h-3.5 w-3.5" />} />
        <BentoMetricCard
          label="ACME 真实证书"
          value={String(certs.filter((c) => c.source === 'acme').length)}
          badge="可自动续期"
          badgeTone="success"
        />
        <BentoMetricCard label="自签证书" value={String(certs.filter((c) => c.self_signed).length)} />
        <BentoMetricCard
          label="30 天内到期"
          value={String(expiringCount)}
          badge={expiringCount > 0 ? '需关注' : '健康'}
          badgeTone={expiringCount > 0 ? 'warning' : 'neutral'}
        />
      </div>

      <div className="rounded-2xl border border-accent/25 bg-accent-soft/35 px-4 py-3 text-xs leading-relaxed text-muted">
        真实证书由面板本机签发并同步到节点。ACME DNS 验证需先在{' '}
        <Link to="/admin/settings" className="font-semibold text-accent underline">
          系统设置
        </Link>{' '}
        填写 Cloudflare API Token；引导式配置可使用{' '}
        <Link to="/admin/setup" className="font-semibold text-accent underline">
          配置向导
        </Link>
        。
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : certs.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface py-12 text-center text-xs text-muted">
          暂无证书，点击右上角申请或导入
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {certs.map((c) => {
            const sm = statusMeta(c)
            const totalDays = c.source === 'acme' ? 90 : 365
            const pctLeft = Math.max(4, Math.min(100, Math.round(((Math.max(0, Number(c.days_left) || 0)) / totalDays) * 100)))
            return (
              <div
                key={c.id}
                className="flex flex-col gap-3 rounded-[20px] border border-border bg-surface p-5 shadow-surface"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-base font-bold text-foreground">{c.name}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <code className="rounded-md bg-accent-soft px-2 py-0.5 font-mono text-xs font-semibold text-accent-soft-foreground">
                        {c.domain || '—'}
                      </code>
                      {c.domain ? (
                        <button
                          type="button"
                          onClick={async () => {
                            if (await copyText(c.domain)) appToast.success('已复制域名')
                          }}
                          className="cursor-pointer text-[11px] text-accent hover:underline"
                        >
                          复制
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <StatusPill status="info" label={sourceLabel(c.source)} />
                    <StatusPill status={sm.status} label={sm.label} />
                  </div>
                </div>

                <div className="rounded-xl border border-separator bg-surface-secondary/50 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">
                      有效期至 <strong className="text-foreground">{c.not_after ? fmtDateTime(c.not_after) : '—'}</strong>
                    </span>
                    {c.not_after ? (
                      <span
                        className={`font-semibold tabular-nums ${
                          c.days_left <= 7 ? 'text-danger' : c.days_left <= 30 ? 'text-warning' : 'text-success'
                        }`}
                      >
                        {c.days_left < 0 ? '已过期' : `剩余 ${c.days_left} 天`}
                      </span>
                    ) : null}
                  </div>
                  {c.not_after ? (
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface">
                      <div
                        className={`h-full rounded-full ${
                          c.days_left <= 7 ? 'bg-danger' : c.days_left <= 30 ? 'bg-warning' : 'bg-success'
                        }`}
                        style={{ width: `${pctLeft}%` }}
                      />
                    </div>
                  ) : null}
                </div>

                {c.source === 'acme' || c.actual_chain ? (
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {c.source === 'acme' ? (
                      <>
                        <div>
                          <div className="text-[11px] text-muted">验证方式</div>
                          <div className="font-semibold text-foreground">{methodLabel(c.acme_method)}</div>
                        </div>
                        <div>
                          <div className="text-[11px] text-muted">兼容策略</div>
                          <div className="font-semibold text-foreground">{profileLabel(c.acme_profile)}</div>
                        </div>
                        <div>
                          <div className="text-[11px] text-muted">实际密钥</div>
                          <div className="font-mono font-semibold text-foreground">{c.actual_key_type || '历史未记录'}</div>
                        </div>
                        <div>
                          <div className="text-[11px] text-muted">上次签发</div>
                          <div className="font-semibold tabular-nums text-foreground">
                            {c.last_renew_at ? fmtDateTime(c.last_renew_at) : '—'}
                          </div>
                        </div>
                      </>
                    ) : null}
                    {c.actual_chain ? (
                      <div className="col-span-2 border-t border-dashed border-separator pt-2">
                        <div className="text-[11px] text-muted">已核验信任链</div>
                        <div className="font-mono text-[11px] break-all text-foreground">{c.actual_chain}</div>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {c.self_signed && c.sha256 ? (
                  <div className="rounded-xl border border-border bg-surface-secondary/50 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-foreground">证书指纹 SHA-256</span>
                      <button
                        type="button"
                        onClick={async () => {
                          if (await copyText(c.sha256)) appToast.success('已复制指纹')
                        }}
                        className="cursor-pointer text-accent hover:underline"
                      >
                        复制指纹
                      </button>
                    </div>
                    <code className="mt-1 block font-mono text-[11px] break-all text-muted">{c.sha256}</code>
                  </div>
                ) : null}

                {c.source === 'acme' ? (
                  <div className="flex items-center justify-between rounded-xl bg-surface-secondary/40 px-3 py-2 text-xs">
                    <span className="font-medium text-foreground">到期前 30 天自动续期</span>
                    <Switch isSelected={Boolean(c.auto_renew)} onChange={(v) => void toggleAuto(c, v)} aria-label="自动续期" />
                  </div>
                ) : null}

                {c.last_error || c.verify_error ? (
                  <div className="rounded-xl border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger">
                    <div className="font-semibold">{c.last_error ? '上次续期未成功' : '最近核验未通过'}</div>
                    <div className="mt-1 font-mono text-[11px] break-all">{c.last_error || c.verify_error}</div>
                  </div>
                ) : null}

                <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-separator pt-3">
                  {c.source === 'acme' ? (
                    <>
                      <Button size="sm" variant="primary" isPending={renewingId === c.id} onPress={() => void renew(c)}>
                        <RefreshCw className="h-3.5 w-3.5" />
                        立即续期
                      </Button>
                      <Button size="sm" variant="secondary" onPress={() => openAcme(c)}>
                        重新申请
                      </Button>
                    </>
                  ) : null}
                  <Button size="sm" variant="outline" onPress={() => void exportCert(c)}>
                    <FileKey className="h-3.5 w-3.5" />
                    查看 / 导出
                  </Button>
                  <span className="flex-1" />
                  <Button size="sm" variant="danger-soft" onPress={() => setDelTarget(c)}>
                    <Trash2 className="h-3.5 w-3.5" />
                    删除
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* ACME Modal */}
      <Modal isOpen={showAcme} onOpenChange={setShowAcme}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="md" placement="center">
            <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-separator pb-3">
                <Modal.Heading className="text-base font-semibold">
                  {reissueId ? `重新申请证书 · ${acme.name}` : "申请真实证书（Let's Encrypt）"}
                </Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 py-4 text-xs">
                <div>
                  <label className="mb-1 block font-medium text-muted">名称 *</label>
                  <Input value={acme.name} onChange={(e) => setAcme({ ...acme, name: e.target.value })} placeholder="如 SSL通用证书" />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">域名 *</label>
                  <Input
                    value={acme.domain}
                    onChange={(e) => setAcme({ ...acme, domain: e.target.value })}
                    placeholder="如 ssl.example.com 或 *.example.com"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">验证方式</label>
                  <select
                    value={acme.method}
                    onChange={(e) => setAcme({ ...acme, method: e.target.value })}
                    className="h-10 w-full rounded-xl border border-field-border bg-field-background px-3 text-sm text-field-foreground outline-none focus:border-accent"
                  >
                    <option value="dns-cf">Cloudflare DNS（推荐，支持泛域名）</option>
                    <option value="webroot">Webroot（网站根目录）</option>
                    <option value="http-01">HTTP-01 standalone（需 80 端口空闲）</option>
                  </select>
                </div>
                {acme.method === 'webroot' ? (
                  <div>
                    <label className="mb-1 block font-medium text-muted">网站根目录</label>
                    <Input value={acme.webroot} onChange={(e) => setAcme({ ...acme, webroot: e.target.value })} placeholder="/var/www/html" />
                  </div>
                ) : null}
                <div>
                  <label className="mb-1 block font-medium text-muted">兼容策略</label>
                  <select
                    value={acme.acme_profile}
                    onChange={(e) => setAcme({ ...acme, acme_profile: e.target.value })}
                    className="h-10 w-full rounded-xl border border-field-border bg-field-background px-3 text-sm text-field-foreground outline-none focus:border-accent"
                  >
                    <option value="auto">自动兼容（推荐，RSA 2048 + ISRG Root X1）</option>
                    <option value="compatible">最大兼容（RSA 2048 + ISRG Root X1）</option>
                    <option value="modern">现代优先（ECDSA P-256 + 默认链）</option>
                  </select>
                </div>
                <p className="text-muted">DNS 验证通常需要 1–2 分钟，提交后请耐心等待勿关闭弹窗。</p>
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
                <Button size="sm" variant="secondary" onPress={() => setShowAcme(false)}>
                  取消
                </Button>
                <Button size="sm" variant="primary" isPending={submitting} onPress={() => void submitAcme()}>
                  {reissueId ? '开始重新申请' : '立即申请'}
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* Paste PEM Modal */}
      <Modal isOpen={showPaste} onOpenChange={setShowPaste}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="md" placement="center">
            <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-separator pb-3">
                <Modal.Heading className="text-base font-semibold">粘贴已有证书</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 py-4 text-xs">
                <div>
                  <label className="mb-1 block font-medium text-muted">名称 *</label>
                  <Input value={paste.name} onChange={(e) => setPaste({ ...paste, name: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">域名</label>
                  <Input
                    value={paste.domain}
                    onChange={(e) => setPaste({ ...paste, domain: e.target.value })}
                    placeholder="留空则自动读取 SAN"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">证书 PEM（fullchain）*</label>
                  <TextArea
                    rows={4}
                    value={paste.certificate}
                    onChange={(e) => setPaste({ ...paste, certificate: e.target.value })}
                    placeholder="-----BEGIN CERTIFICATE-----"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">私钥 PEM *</label>
                  <TextArea
                    rows={4}
                    value={paste.key}
                    onChange={(e) => setPaste({ ...paste, key: e.target.value })}
                    placeholder="-----BEGIN PRIVATE KEY-----"
                  />
                </div>
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
                <Button size="sm" variant="secondary" onPress={() => setShowPaste(false)}>
                  取消
                </Button>
                <Button size="sm" variant="primary" isPending={submitting} onPress={() => void submitPaste()}>
                  保存
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* Self-signed Modal */}
      <Modal isOpen={showSelf} onOpenChange={setShowSelf}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="md" placement="center">
            <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-separator pb-3">
                <Modal.Heading className="text-base font-semibold">生成自签证书</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 py-4 text-xs">
                <div>
                  <label className="mb-1 block font-medium text-muted">名称 *</label>
                  <Input value={selfForm.name} onChange={(e) => setSelfForm({ ...selfForm, name: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">SNI / 域名 *</label>
                  <Input
                    value={selfForm.server_name}
                    onChange={(e) => setSelfForm({ ...selfForm, server_name: e.target.value })}
                    placeholder="如 www.icloud.com 或节点 IP"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">附加 SAN</label>
                  <Input
                    value={selfForm.sans}
                    onChange={(e) => setSelfForm({ ...selfForm, sans: e.target.value })}
                    placeholder="逗号或空格分隔：节点 IPv4、IPv6、其它域名"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">有效天数</label>
                  <Input
                    type="number"
                    min={1}
                    max={3650}
                    value={String(selfForm.days)}
                    onChange={(e) => setSelfForm({ ...selfForm, days: Math.max(1, Number(e.target.value) || 365) })}
                  />
                </div>
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
                <Button size="sm" variant="secondary" onPress={() => setShowSelf(false)}>
                  取消
                </Button>
                <Button size="sm" variant="primary" isPending={submitting} onPress={() => void submitSelf()}>
                  生成
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {/* Export Modal */}
      <Modal isOpen={showExport} onOpenChange={setShowExport}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="lg" placement="center">
            <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-separator pb-3">
                <Modal.Heading className="text-base font-semibold">证书 · {exp.name}</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-4 py-4 text-xs">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="font-medium text-muted">证书 PEM（fullchain）</span>
                    <Button
                      size="sm"
                      variant="outline"
                      onPress={async () => {
                        if (await copyText(exp.certificate)) appToast.success('已复制证书')
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      复制证书
                    </Button>
                  </div>
                  <TextArea rows={6} readOnly value={exp.certificate} className="font-mono text-[11px]" />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="font-medium text-muted">私钥 PEM</span>
                    <Button
                      size="sm"
                      variant="outline"
                      onPress={async () => {
                        if (await copyText(exp.key)) appToast.success('已复制私钥')
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      复制私钥
                    </Button>
                  </div>
                  <TextArea rows={6} readOnly value={exp.key} className="font-mono text-[11px]" />
                </div>
              </Modal.Body>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      <ConfirmModal
        open={!!delTarget}
        onOpenChange={(v) => !v && setDelTarget(null)}
        title="删除证书"
        description={`确定删除「${delTarget?.name || ''}」？若仍被 TLS 配置引用将拒绝删除。`}
        confirmText="删除"
        tone="danger"
        loading={deleting}
        onConfirm={confirmDelete}
      />
    </div>
  )
}
