/**
 * [INPUT]: depends on react, Button/Chip/Modal from @heroui/react, lucide-react, apiPut, useAuthStore, fmtDate/toLocalDatetimeInput, copyText, proxyTls
 * [OUTPUT]: exports SubProxiesSection managing universal and per-plan HTTP/SOCKS5/HTTPS mixed proxies
 * [POS]: proxy credential display, one-click URL copy, TLS hints, and credential edit dialog inside UserSubView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useState } from 'react'
import { Button, Chip, Modal } from '@heroui/react'
import { Copy, Eye, EyeOff, KeyRound, Pencil } from 'lucide-react'
import { apiPut } from '@/api/client'
import { SectionCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { useAuthStore } from '@/stores/auth'
import { copyText } from '@/utils/clipboard'
import { fmtDate, toLocalDatetimeInput } from '@/utils/format'
import { formatFingerprint, httpsProxyHints } from '@/utils/proxyTls'

function proxyUrl(p: any, scheme: string): string {
  const host = p.host?.includes(':') && !p.host.startsWith('[') ? `[${p.host}]` : p.host
  const cred = p.username ? `${encodeURIComponent(p.username)}:${encodeURIComponent(p.password || '')}@` : ''
  return `${scheme}://${cred}${host}:${p.port}`
}

function CopyableSecretRow({
  label,
  value,
  secret = false,
  onCopy,
}: {
  label: string
  value: string
  secret?: boolean
  onCopy: (text: string) => void
}) {
  const [visible, setVisible] = useState(false)
  return (
    <div className="flex items-center gap-2">
      <span className="w-16 shrink-0 text-xs text-muted">{label}</span>
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <input
          type={secret && !visible ? 'password' : 'text'}
          readOnly
          value={value || ''}
          className="h-8 min-w-0 flex-1 rounded-lg border border-field-border bg-field-background px-2.5 font-mono text-xs text-field-foreground outline-none"
        />
        {secret ? (
          <Button
            isIconOnly
            size="sm"
            variant="outline"
            className="h-8 w-8 min-w-8"
            aria-label={visible ? '隐藏密码' : '显示密码'}
            onPress={() => setVisible((v) => !v)}
          >
            {visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
          </Button>
        ) : null}
        <Button size="sm" variant="secondary" className="h-8 shrink-0" onPress={() => onCopy(value)}>
          <Copy className="h-3 w-3" />
          复制
        </Button>
      </div>
    </div>
  )
}

export interface SubProxiesSectionProps {
  proxies: any[]
  acct: any | null
  onReload: () => Promise<void>
}

export function SubProxiesSection({ proxies, acct, onReload }: SubProxiesSectionProps) {
  const user = useAuthStore((s) => s.user)
  const [expanded, setExpanded] = useState<string[]>([])
  const [showChoose, setShowChoose] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editPwdVisible, setEditPwdVisible] = useState(false)
  const [editForm, setEditForm] = useState({
    account: false,
    bucket_id: 0,
    scope: '',
    username: '',
    password: '',
    permanent: true,
    expireLocal: '',
  })

  if (!proxies.length) return null

  async function handleCopy(text: string) {
    if (!text) {
      appToast.warning('暂无内容')
      return
    }
    if (await copyText(text)) appToast.success('已复制')
    else appToast.error('复制失败，请手动复制')
  }

  function toggleDetail(tag: string) {
    setExpanded((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]))
  }

  function openEdit(p: any) {
    setEditPwdVisible(false)
    setEditForm({
      account: Boolean(p.account),
      bucket_id: p.bucket_id || 0,
      scope: p.account ? '所有节点（通用账号）' : `「${p.name || '本份套餐'}」拥有的所有节点`,
      username: p.custom ? p.username : user?.username || '',
      password: p.password || '',
      permanent: !p.expires_at,
      expireLocal: p.expires_at ? toLocalDatetimeInput(p.expires_at) : '',
    })
    setEditOpen(true)
  }

  function genPassword() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
    const arr = new Uint32Array(32)
    crypto.getRandomValues(arr)
    setEditForm((prev) => ({
      ...prev,
      password: Array.from(arr, (n) => chars[n % chars.length]).join(''),
    }))
    setEditPwdVisible(true)
  }

  async function saveProxy() {
    if (!editForm.username.trim()) {
      appToast.warning('请填写用户名')
      return
    }
    if (!editForm.password || editForm.password.length < 6) {
      appToast.warning('密码至少 6 位')
      return
    }
    let expiresAt = 0
    if (!editForm.permanent) {
      if (!editForm.expireLocal) {
        appToast.warning('请选择有效期，或切换为永久')
        return
      }
      expiresAt = Math.floor(new Date(editForm.expireLocal).getTime() / 1000)
      if (!Number.isFinite(expiresAt) || expiresAt <= 0) {
        appToast.warning('有效期格式无效')
        return
      }
    }
    setSaving(true)
    try {
      const body = {
        username: editForm.username.trim(),
        password: editForm.password,
        expires_at: expiresAt,
      }
      await apiPut(
        editForm.account ? '/api/user/proxy-account' : `/api/user/proxies/${editForm.bucket_id}`,
        body,
      )
      appToast.success('已保存，代理账号已更新')
      setEditOpen(false)
      await onReload()
    } catch (err: any) {
      appToast.error(err?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <SectionCard
        title="HTTP / SOCKS5 代理"
        subtitle="可填入 1Panel、Docker、git 等只认 HTTP/SOCKS 代理的地方"
      >
        <div className="space-y-3">
          {acct ? (
            <div className="rounded-2xl border border-separator border-l-4 border-l-[var(--accent)] bg-surface-secondary/70 p-3.5">
              <div className="mb-2.5 flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-foreground">通用账号</span>
                {acct.expired ? (
                  <Chip size="sm" variant="soft" color="danger">
                    已过期
                  </Chip>
                ) : acct.idle ? (
                  <Chip size="sm" variant="soft" color="warning">
                    暂不通用
                  </Chip>
                ) : (
                  <Chip size="sm" variant="soft" color="accent">
                    所有节点通用
                  </Chip>
                )}
                <div className="ml-auto">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2.5 text-xs"
                    onPress={() => openEdit({ ...acct, account: true, custom: true })}
                  >
                    <Pencil className="h-3 w-3" />
                    编辑账号
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <CopyableSecretRow label="用户名" value={acct.username} onCopy={handleCopy} />
                <CopyableSecretRow label="密码" value={acct.password} secret onCopy={handleCopy} />
                <div className="flex items-center gap-2 text-xs">
                  <span className="w-16 shrink-0 text-muted">有效期</span>
                  <span className="text-foreground">{acct.expires_at ? fmtDate(acct.expires_at) : '永久'}</span>
                </div>
              </div>

              <p className="mt-2.5 text-[11px] leading-relaxed text-muted">
                {acct.expired
                  ? '已过期，下面的节点暂时改用各自套餐的账号。点「编辑账号」续期即可恢复通用。'
                  : acct.idle
                    ? '你名下暂时没有生效中的付费套餐，这个账号目前不会下发到任何节点，填哪儿都连不上。下面的节点请各自展开「详情」，用它自己的「套餐账号」。'
                    : `与登录账号无关，可随时改。${acct.meter_plan ? `这些节点的代理流量统一计入「${acct.meter_plan}」——多份套餐并存时记的是最早到期的那一份，用完或到期后自动换到下一份。` : ''}`}
              </p>
            </div>
          ) : null}

          {proxies.map((p) => {
            const isExpanded = expanded.includes(p.tag)
            const hints = httpsProxyHints(p)
            return (
              <div
                key={p.tag}
                className="rounded-2xl border border-separator bg-surface-secondary/50 p-3.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">{p.tag}</span>
                  {p.expired ? (
                    <Chip size="sm" variant="soft" color="danger">
                      已过期
                    </Chip>
                  ) : null}
                  <Chip size="sm" variant="soft" color={p.tls ? 'success' : 'warning'}>
                    {p.tls ? 'HTTPS' : 'HTTP / SOCKS5'}
                  </Chip>
                  <code className="rounded-lg bg-surface-tertiary px-2 py-0.5 font-mono text-xs text-foreground">
                    {p.host}:{p.port}
                  </code>

                  <div className="ml-auto flex flex-wrap items-center gap-1.5">
                    {p.tls ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="h-7 px-2.5 text-xs"
                        onPress={() => void handleCopy(proxyUrl(p, 'https'))}
                      >
                        复制 HTTPS
                      </Button>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="h-7 px-2.5 text-xs"
                          onPress={() => void handleCopy(proxyUrl(p, 'http'))}
                        >
                          复制 HTTP
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="h-7 px-2.5 text-xs"
                          onPress={() => void handleCopy(proxyUrl(p, 'socks5'))}
                        >
                          复制 SOCKS5
                        </Button>
                      </>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2.5 text-xs"
                      onPress={() => toggleDetail(p.tag)}
                    >
                      {isExpanded ? '收起' : '详情'}
                    </Button>
                  </div>
                </div>

                {!p.custom ? (
                  <p className="mt-1.5 text-[11px] text-muted">系统默认账号，建议点「详情 → 编辑账号」自设</p>
                ) : null}

                {hints.map((hint, idx) => (
                  <div
                    key={idx}
                    className={`mt-2 rounded-xl px-3 py-2 text-xs leading-relaxed ${
                      hint.level === 'warning'
                        ? 'border border-warning/30 bg-warning/10 text-warning'
                        : 'border border-border bg-surface-secondary text-muted'
                    }`}
                  >
                    {hint.text}
                  </div>
                ))}

                {isExpanded ? (
                  <div className="mt-3 space-y-2 border-t border-separator pt-3">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="w-16 shrink-0 text-muted">类型</span>
                      <span className="text-foreground">{p.tls ? 'HTTPS' : 'HTTP / SOCKS5'}</span>
                    </div>
                    <CopyableSecretRow label="地址" value={p.host} onCopy={handleCopy} />
                    <CopyableSecretRow label="端口" value={String(p.port)} onCopy={handleCopy} />
                    {p.tls ? (
                      <>
                        {p.sni ? <CopyableSecretRow label="TLS SNI" value={p.sni} onCopy={handleCopy} /> : null}
                        {p.cert_names?.length ? (
                          <div className="flex items-center gap-2 text-xs">
                            <span className="w-16 shrink-0 text-muted">签发给</span>
                            <span className="text-muted">{p.cert_names.join('、')}</span>
                          </div>
                        ) : null}
                        {p.sha256 ? (
                          <CopyableSecretRow
                            label="证书指纹"
                            value={formatFingerprint(p.sha256)}
                            onCopy={() => void handleCopy(p.sha256)}
                          />
                        ) : null}
                      </>
                    ) : null}

                    {p.account ? (
                      <div className="flex items-center gap-2 text-xs">
                        <span className="w-16 shrink-0 text-muted">通用账号</span>
                        <span className="text-muted">上方那一个，所有节点相同；「复制 HTTP / SOCKS5」拿到的就是它</span>
                      </div>
                    ) : null}

                    {p.plan ? (
                      <div className="mt-2 rounded-xl border border-dashed border-border bg-surface/60 p-3">
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-foreground">
                            套餐账号{p.plan.name ? ` · ${p.plan.name}` : ''}
                          </span>
                          {p.plan.expired ? (
                            <Chip size="sm" variant="soft" color="danger">
                              已过期
                            </Chip>
                          ) : null}
                          <Button
                            size="sm"
                            variant="outline"
                            className="ml-auto h-7 px-2.5 text-xs"
                            onPress={() => openEdit(p.plan)}
                          >
                            编辑账号
                          </Button>
                        </div>
                        <div className="space-y-2">
                          <CopyableSecretRow label="用户名" value={p.plan.username} onCopy={handleCopy} />
                          <CopyableSecretRow label="密码" value={p.plan.password} secret onCopy={handleCopy} />
                          <div className="flex items-center gap-2 text-xs">
                            <span className="w-16 shrink-0 text-muted">有效期</span>
                            <span className="text-muted">
                              {p.plan.expires_at ? fmtDate(p.plan.expires_at) : '永久'}
                            </span>
                          </div>
                          {p.account ? (
                            <div className="flex items-center gap-2 text-xs">
                              <span className="w-16 shrink-0 text-muted">整串</span>
                              <div className="flex flex-wrap gap-1.5">
                                {p.tls ? (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    className="h-7 px-2.5 text-xs"
                                    onPress={() => void handleCopy(proxyUrl({ ...p, ...p.plan }, 'https'))}
                                  >
                                    复制 HTTPS
                                  </Button>
                                ) : (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      className="h-7 px-2.5 text-xs"
                                      onPress={() => void handleCopy(proxyUrl({ ...p, ...p.plan }, 'http'))}
                                    >
                                      复制 HTTP
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      className="h-7 px-2.5 text-xs"
                                      onPress={() => void handleCopy(proxyUrl({ ...p, ...p.plan }, 'socks5'))}
                                    >
                                      复制 SOCKS5
                                    </Button>
                                  </>
                                )}
                              </div>
                            </div>
                          ) : null}
                        </div>
                        <p className="mt-2 text-[11px] leading-relaxed text-muted">
                          {!p.plan.custom ? '系统默认账号，点「编辑账号」可自设。' : ''}
                          只在这个节点所属的「{p.plan.name || '本份套餐'}」上有效，流量也记在它名下。
                          {p.account && p.meter_plan && p.meter_plan !== p.plan.name
                            ? ` 想把这个节点的代理流量记在「${p.plan.name}」而不是「${p.meter_plan}」，就用这一套。`
                            : ''}
                        </p>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )
          })}

          <div>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted" onPress={() => setShowChoose((v) => !v)}>
              {showChoose ? '收起说明' : '两套账号怎么选？'}
            </Button>
            {showChoose ? (
              <div className="mt-2 space-y-1.5 rounded-2xl border border-separator bg-surface-secondary/60 p-3 text-xs leading-relaxed text-muted">
                <div>
                  <strong className="text-foreground">通用账号：</strong>
                  所有节点同一套，节点换分组、套餐续费都不会变它。多份套餐并存时记最早到期的那份
                  {acct?.meter_plan ? `（目前是「${acct.meter_plan}」）` : ''}。图省事、一处填遍所有节点就用它。
                </div>
                <div>
                  <strong className="text-foreground">套餐账号：</strong>
                  每份套餐各一套，只在这份套餐拥有的节点上有效，流量精确记在它自己名下。
                </div>
                <p className="text-[11px]">两套都有效，可以混着用：同一个节点上你填哪套，流量就按哪套的规则记。</p>
              </div>
            ) : null}
          </div>

          <p className="text-[11px] leading-relaxed text-muted">
            命令行 / Docker / git 等直接点「复制 HTTP」「复制 SOCKS5」，拿到的是{' '}
            <code className="rounded bg-surface-secondary px-1 py-0.5 font-mono">scheme://用户名:密码@地址:端口</code>{' '}
            整串。1Panel 这类分字段的表单展开「详情」逐项复制。
          </p>
        </div>
      </SectionCard>

      <Modal isOpen={editOpen} onOpenChange={(v) => !saving && setEditOpen(v)}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="sm" placement="center">
            <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="pb-2">
                <Modal.Heading className="text-base font-semibold text-foreground">编辑代理账号</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 py-2 text-xs">
                <div>
                  <label className="mb-1 block font-medium text-muted">适用范围</label>
                  <input
                    type="text"
                    readOnly
                    value={editForm.scope}
                    className="h-9 w-full rounded-xl border border-field-border bg-surface-secondary px-3 text-xs text-muted outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">用户名</label>
                  <input
                    type="text"
                    value={editForm.username}
                    onChange={(e) => setEditForm((f) => ({ ...f, username: e.target.value }))}
                    placeholder="仅字母/数字/ _.@- ，不能以 qz_ 开头"
                    className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">密码</label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <input
                        type={editPwdVisible ? 'text' : 'password'}
                        value={editForm.password}
                        onChange={(e) => setEditForm((f) => ({ ...f, password: e.target.value }))}
                        placeholder="6-128 位"
                        className="h-9 w-full rounded-xl border border-field-border bg-field-background pr-9 pl-3 font-mono text-xs text-field-foreground outline-none focus:border-accent"
                      />
                      <button
                        type="button"
                        onClick={() => setEditPwdVisible((v) => !v)}
                        className="absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer text-muted hover:text-foreground"
                        aria-label={editPwdVisible ? '隐藏' : '显示'}
                      >
                        {editPwdVisible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    <Button size="sm" variant="secondary" className="h-9 shrink-0" onPress={genPassword}>
                      <KeyRound className="h-3.5 w-3.5" />
                      生成32位
                    </Button>
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block font-medium text-muted">有效期</label>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                      <input
                        type="checkbox"
                        checked={editForm.permanent}
                        onChange={(e) => setEditForm((f) => ({ ...f, permanent: e.target.checked }))}
                        className="h-4 w-4 rounded border-field-border accent-[var(--accent)]"
                      />
                      永久有效
                    </label>
                    {!editForm.permanent ? (
                      <input
                        type="datetime-local"
                        value={editForm.expireLocal}
                        onChange={(e) => setEditForm((f) => ({ ...f, expireLocal: e.target.value }))}
                        className="h-9 flex-1 rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground outline-none focus:border-accent"
                      />
                    ) : null}
                  </div>
                </div>
                <p className="text-[11px] leading-relaxed text-muted">
                  这是仅用于该协议的独立账号，与登录账号无关。密码泄露可随时更改；
                  {editForm.account
                    ? '改的是所有节点通用的那一个，保存后旧密码立即失效。'
                    : '改的是这一份套餐自己的那一个，通用账号不受影响。'}
                </p>
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2 pt-3">
                <Button size="sm" variant="secondary" isDisabled={saving} onPress={() => setEditOpen(false)}>
                  取消
                </Button>
                <Button size="sm" variant="primary" isPending={saving} onPress={() => void saveProxy()}>
                  {saving ? '保存中...' : '保存'}
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </>
  )
}
