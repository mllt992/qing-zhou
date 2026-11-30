/**
 * [INPUT]: depends on react, @heroui/react Button/Input/Spinner/Switch, setupWizard helpers, StatusPill
 * [OUTPUT]: exports SetupStepPanels rendering goal, server, domain, cert, tls, selfsigned, reality, inbound, and verify steps
 * [POS]: modular step panels extracted from AdminSetupView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { Button, Input, Spinner, Switch } from '@heroui/react'
import { RefreshCw } from 'lucide-react'
import { StatusPill } from '@/components/ui/ReuiBlocks'
import {
  SCENARIOS,
  canChooseCertMode,
  defaultUseRealCert,
  joinDomain,
  verifyVerdict,
  type Scenario,
  type StepKey,
} from '@/utils/setupWizard'

function needText(s: Scenario) {
  return ({
    required: '需要域名 + 证书',
    recommended: '建议域名 + 证书',
    optional: '证书可选',
    none: '无需证书',
  } as Record<string, string>)[s.cert]
}

function tlsStatusText(s: string) {
  return ({ ok: '正常', warning: '提醒', error: '异常', skipped: '已跳过' } as Record<string, string>)[s] || s
}

function toPillStatus(t: 'success' | 'warning' | 'error' | 'default'): 'online' | 'warning' | 'offline' | 'info' {
  if (t === 'success') return 'online'
  if (t === 'warning') return 'warning'
  if (t === 'error') return 'offline'
  return 'info'
}

export interface SetupStepPanelsProps {
  cur: StepKey
  scenario: Scenario
  scenarioKey: string
  setScenarioKey: (k: string) => void
  useRealCert: boolean
  setUseRealCert: (v: boolean) => void
  servers: any[]
  serverId: number | null
  selectServer: (sid: number | null) => void
  server: any
  effDomain: string
  domain: string
  setDomain: (v: string) => void
  prefix: string
  setPrefix: (v: string) => void
  zone: string
  setZone: (v: string) => void
  zones: any[]
  cfConfigured: boolean
  syncV6: boolean
  setSyncV6: (v: boolean) => void
  dnsRes: any
  saveDomain: (mode: 'cf' | 'manual') => Promise<void>
  checkDns: () => Promise<void>
  candidates: any[]
  certId: number
  setCertId: (id: number) => void
  acmeInstalled: boolean
  acmeEmail: string
  setAcmeEmail: (v: string) => void
  installAcme: () => Promise<void>
  acmeMethod: string
  setAcmeMethod: (v: string) => void
  issueCert: () => Promise<void>
  tlsId: number
  setTlsId: (id: number) => void
  tlsName: string
  ensureTls: () => Promise<void>
  selfMode: 'new' | 'reuse'
  setSelfMode: (v: 'new' | 'reuse') => void
  reusableTls: any[]
  quickSelfSigned: () => Promise<void>
  realitySni: string
  setRealitySni: (v: string) => void
  createReality: () => Promise<void>
  editingId: number
  tag: string
  setTag: (v: string) => void
  port: number
  setPort: (v: number) => void
  isQuic: boolean
  savedId: number
  busy: Record<string, boolean>
  verify: any
  verifyHint: string
  runVerify: (id: number, manual?: boolean) => Promise<void>
  restart: () => void
  connectHost: string
  onNavigate: (path: string) => void
}

export function SetupStepPanels({
  cur,
  scenario,
  scenarioKey,
  setScenarioKey,
  useRealCert,
  setUseRealCert,
  servers,
  serverId,
  selectServer,
  server,
  effDomain,
  domain,
  setDomain,
  prefix,
  setPrefix,
  zone,
  setZone,
  zones,
  cfConfigured,
  syncV6,
  setSyncV6,
  dnsRes,
  saveDomain,
  checkDns,
  candidates,
  certId,
  setCertId,
  acmeInstalled,
  acmeEmail,
  setAcmeEmail,
  installAcme,
  acmeMethod,
  setAcmeMethod,
  issueCert,
  tlsId,
  setTlsId,
  tlsName,
  ensureTls,
  selfMode,
  setSelfMode,
  reusableTls,
  quickSelfSigned,
  realitySni,
  setRealitySni,
  createReality,
  editingId,
  tag,
  setTag,
  port,
  setPort,
  isQuic,
  savedId,
  busy,
  verify,
  verifyHint,
  runVerify,
  restart,
  connectHost,
  onNavigate,
}: SetupStepPanelsProps) {
  const verdict = verifyVerdict(verify?.status || 'skipped')

  return (
    <>
      {cur === 'goal' ? (
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-foreground">你想配置哪种服务？</h4>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {SCENARIOS.map((s) => (
              <button
                key={s.key}
                type="button"
                disabled={Boolean(editingId) && s.key !== scenarioKey}
                onClick={() => {
                  setScenarioKey(s.key)
                  setTag(s.tag)
                  setPort(s.port)
                  setUseRealCert(defaultUseRealCert(s))
                  setTlsId(0)
                }}
                className={`flex cursor-pointer flex-col gap-1 rounded-2xl border p-3.5 text-left transition-all disabled:opacity-45 ${
                  s.key === scenarioKey
                    ? 'border-accent bg-accent-soft/45 shadow-xs'
                    : 'border-border bg-surface-secondary/40 hover:border-accent/40'
                }`}
              >
                <div className="text-sm font-semibold text-foreground">{s.title}</div>
                <div className="text-[11px] font-medium text-accent">{needText(s)}</div>
                <div className="text-[11.5px] leading-relaxed text-muted">{s.desc}</div>
              </button>
            ))}
          </div>
          {canChooseCertMode(scenario) ? (
            <label className="flex cursor-pointer items-center gap-2 pt-1 text-foreground">
              <Switch
                isSelected={useRealCert}
                onChange={(v) => {
                  setUseRealCert(v)
                  setTlsId(0)
                }}
                aria-label="使用真实证书"
              />
              <span>使用域名 + 真实证书（不开启则使用一键自签）</span>
            </label>
          ) : null}
        </div>
      ) : null}

      {cur === 'server' ? (
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-foreground">在哪台服务器上配置？</h4>
          <select
            value={serverId ?? ''}
            onChange={(e) => selectServer(e.target.value ? Number(e.target.value) : null)}
            className="h-10 w-full max-w-md rounded-xl border border-field-border bg-field-background px-3 text-sm text-field-foreground"
          >
            <option value="">选择服务器…</option>
            {servers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}（{s.domain || s.host}）
              </option>
            ))}
          </select>
          {!servers.length ? (
            <div className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-warning">
              还没有服务器，请先前往{' '}
              <button type="button" onClick={() => onNavigate('/admin/servers')} className="font-semibold underline">
                服务器管理
              </button>{' '}
              添加。
            </div>
          ) : null}
          {server ? (
            <p className="text-muted">
              SSH 地址：<code className="font-mono text-foreground">{server.host}</code>
              {server.host_v6 ? (
                <>
                  {' '}
                  · IPv6：<code className="font-mono text-foreground">{server.host_v6}</code>
                </>
              ) : null}
              {server.domain ? (
                <>
                  {' '}
                  · 已绑域名：<code className="font-mono text-foreground">{server.domain}</code>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
      ) : null}

      {cur === 'domain' ? (
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-foreground">给 {server?.name} 设置域名</h4>
          {server?.domain ? (
            <div className="rounded-xl border border-success/35 bg-success/10 px-3 py-2 text-success">
              当前已绑定域名 <strong>{server.domain}</strong>，不更换可直接点下一步。
            </div>
          ) : null}
          {cfConfigured && zones.length ? (
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={prefix}
                onChange={(e) => {
                  setPrefix(e.target.value)
                  const d = joinDomain(e.target.value, zone)
                  if (d) setDomain(d)
                }}
                placeholder="子域名前缀，如 hk-01"
                className="max-w-[200px]"
              />
              <span className="text-muted">.</span>
              <select
                value={zone}
                onChange={(e) => {
                  setZone(e.target.value)
                  const d = joinDomain(prefix, e.target.value)
                  if (d) setDomain(d)
                }}
                className="h-10 rounded-xl border border-field-border bg-field-background px-3 text-sm text-field-foreground"
              >
                {zones.map((z: any) => (
                  <option key={z.name} value={z.name}>
                    {z.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <Input
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="完整域名，如 hk01.example.com"
              className="max-w-md"
            />
          )}
          {cfConfigured && server?.host_v6 ? (
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" checked={syncV6} onChange={(e) => setSyncV6(e.target.checked)} />
              <span>同时写入 AAAA 记录（{server.host_v6}）</span>
            </label>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {cfConfigured ? (
              <Button
                size="sm"
                variant="primary"
                isPending={busy.dns}
                isDisabled={!domain.trim()}
                onPress={() => void saveDomain('cf')}
              >
                写入 Cloudflare 解析并保存
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              isPending={busy.dns}
              isDisabled={!domain.trim()}
              onPress={() => void saveDomain('manual')}
            >
              我已自行解析，仅保存域名
            </Button>
            <Button size="sm" variant="outline" isPending={busy.check} isDisabled={!effDomain} onPress={() => void checkDns()}>
              检测解析
            </Button>
          </div>
          {dnsRes ? (
            <div
              className={`rounded-xl border px-3 py-2 ${
                dnsRes.status === 'ok'
                  ? 'border-success/35 bg-success/10 text-success'
                  : 'border-warning/35 bg-warning/10 text-warning'
              }`}
            >
              {dnsRes.status === 'ok'
                ? `解析正常：${dnsRes.domain} → ${(dnsRes.resolved || []).join('、')}`
                : dnsRes.status === 'mismatch'
                  ? `解析到了 ${(dnsRes.resolved || []).join('、')}，与预期 ${dnsRes.expected_v4} 不一致`
                  : '暂时未解析到记录，请稍后再检测'}
            </div>
          ) : null}
        </div>
      ) : null}

      {cur === 'cert' ? (
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-foreground">{effDomain || '未保存域名'} 的证书</h4>
          {!effDomain ? (
            <div className="text-warning">请先返回上一步保存域名。</div>
          ) : (
            <>
              {candidates.length ? (
                <div className="space-y-1.5">
                  <div className="text-muted">已有可复用证书：</div>
                  {candidates.map((c) => (
                    <label
                      key={c.id}
                      className="flex cursor-pointer items-center gap-2 rounded-xl border border-border bg-surface-secondary/40 px-3 py-2"
                    >
                      <input
                        type="radio"
                        checked={certId === c.id}
                        onChange={() => {
                          setCertId(c.id)
                          setTlsId(0)
                        }}
                      />
                      <span className="font-medium text-foreground">
                        {c.name}（{c.domain}，{c.days_left >= 0 ? `剩余 ${c.days_left} 天` : '未知'}）
                      </span>
                    </label>
                  ))}
                </div>
              ) : null}
              <div className="space-y-3 rounded-2xl border border-border bg-surface-secondary/40 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill status={acmeInstalled ? 'online' : 'warning'} label={acmeInstalled ? 'acme.sh 已安装' : 'acme.sh 未安装'} />
                  <StatusPill status={cfConfigured ? 'online' : 'info'} label={cfConfigured ? 'CF Token 已配置' : '未配置 CF Token'} />
                </div>
                {!acmeInstalled ? (
                  <div className="flex flex-wrap gap-2">
                    <Input
                      value={acmeEmail}
                      onChange={(e) => setAcmeEmail(e.target.value)}
                      placeholder="ACME 邮箱（可选）"
                      className="max-w-xs"
                    />
                    <Button size="sm" variant="secondary" isPending={busy.install} onPress={() => void installAcme()}>
                      一键安装 acme.sh
                    </Button>
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-3">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="radio"
                      checked={acmeMethod === 'dns-cf'}
                      disabled={!cfConfigured}
                      onChange={() => setAcmeMethod('dns-cf')}
                    />
                    <span>DNS 验证（Cloudflare）</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input type="radio" checked={acmeMethod === 'http-01'} onChange={() => setAcmeMethod('http-01')} />
                    <span>HTTP-01 验证</span>
                  </label>
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  isPending={busy.issue}
                  isDisabled={!acmeInstalled || (acmeMethod === 'dns-cf' && !cfConfigured)}
                  onPress={() => void issueCert()}
                >
                  {busy.issue ? '申请中，请勿关闭页面…' : `申请 ${effDomain} 证书`}
                </Button>
              </div>
            </>
          )}
        </div>
      ) : null}

      {cur === 'tls' ? (
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-foreground">TLS 配置</h4>
          <p className="text-muted">
            SNI 已自动填入 <code className="font-mono text-foreground">{effDomain}</code>。
          </p>
          {tlsId ? (
            <div className="rounded-xl border border-success/35 bg-success/10 px-3 py-2 text-success">
              已就绪：TLS 配置「{tlsName}」
            </div>
          ) : null}
          <Button size="sm" variant="primary" isPending={busy.tls} isDisabled={!certId} onPress={() => void ensureTls()}>
            {tlsId ? '重新匹配 / 创建 TLS 配置' : '创建 TLS 配置'}
          </Button>
        </div>
      ) : null}

      {cur === 'selfsigned' ? (
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-foreground">自签证书</h4>
          <div className="rounded-xl border border-warning/35 bg-warning/10 px-3 py-2 text-warning">
            自签证书不受系统默认信任；HTTPS 代理若用于 1Panel / Docker，建议改用域名 + 真实证书。
          </div>
          <div className="flex flex-wrap gap-3">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input type="radio" checked={selfMode === 'new'} onChange={() => setSelfMode('new')} />
              <span>一键新签一张</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="radio"
                checked={selfMode === 'reuse'}
                disabled={!reusableTls.length}
                onChange={() => setSelfMode('reuse')}
              />
              <span>复用已有 TLS 配置</span>
            </label>
          </div>
          {selfMode === 'reuse' ? (
            <select
              value={tlsId || ''}
              onChange={(e) => setTlsId(Number(e.target.value) || 0)}
              className="h-10 w-full max-w-md rounded-xl border border-field-border bg-field-background px-3 text-sm text-field-foreground"
            >
              <option value="">选择 TLS 配置…</option>
              {reusableTls.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          ) : (
            <Button size="sm" variant="primary" isPending={busy.tls} onPress={() => void quickSelfSigned()}>
              {tlsId ? '重新生成自签证书' : '生成自签证书'}
            </Button>
          )}
          {tlsId ? (
            <div className="rounded-xl border border-success/35 bg-success/10 px-3 py-2 text-success">
              已就绪：TLS 配置「{tlsName}」
            </div>
          ) : null}
        </div>
      ) : null}

      {cur === 'reality' ? (
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-foreground">Reality 参数</h4>
          <p className="text-muted">填写支持 TLS 1.3 的真实伪装目标域名，服务端自动生成 X25519 密钥对与 Short ID。</p>
          <Input
            value={realitySni}
            onChange={(e) => setRealitySni(e.target.value)}
            placeholder="如 www.microsoft.com"
            className="max-w-sm"
          />
          <Button
            size="sm"
            variant="primary"
            isPending={busy.tls}
            isDisabled={!realitySni.trim()}
            onPress={() => void createReality()}
          >
            {tlsId ? '重新生成 Reality 配置' : '生成 Reality 配置'}
          </Button>
          {tlsId ? (
            <div className="rounded-xl border border-success/35 bg-success/10 px-3 py-2 text-success">
              已就绪：TLS 配置「{tlsName}」
            </div>
          ) : null}
        </div>
      ) : null}

      {cur === 'inbound' ? (
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-foreground">{editingId ? '保存入站' : '创建入站'}</h4>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium text-muted">名称（tag）</label>
              <Input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="如 https-proxy" />
            </div>
            <div>
              <label className="mb-1 block font-medium text-muted">监听端口</label>
              <Input
                type="number"
                min={1}
                max={65535}
                value={String(port)}
                onChange={(e) => setPort(Math.max(1, Number(e.target.value) || 443))}
              />
            </div>
          </div>
          <p className="text-muted">
            协议 <strong className="text-foreground">{scenario.title}</strong> · 服务器{' '}
            <strong className="text-foreground">{server?.name}</strong>
            {tlsId ? (
              <>
                {' '}
                · TLS「<strong className="text-foreground">{tlsName}</strong>」
              </>
            ) : null}
          </p>
          <div className="rounded-xl bg-surface-secondary/70 px-3 py-2 text-muted">
            请在防火墙与云安全组放行 {isQuic ? `UDP ${port}` : `TCP ${port}`}。
          </div>
        </div>
      ) : null}

      {cur === 'verify' ? (
        <div className="space-y-3">
          <h4 className="text-sm font-semibold text-foreground">验证结果</h4>
          {!savedId ? (
            <div className="text-warning">入站尚未保存，请返回上一步。</div>
          ) : busy.verify ? (
            <div className="flex items-center gap-2 py-6">
              <Spinner size="sm" />
              <span>正在等待节点同步并执行 TLS 握手校验…</span>
            </div>
          ) : (
            <>
              {verify ? (
                <div className="space-y-2 rounded-2xl border border-border bg-surface-secondary/40 p-4">
                  <StatusPill status={toPillStatus(verdict.type)} label={`TLS ${verdict.text}`} />
                  {(verify.results || []).map((r: any, i: number) => (
                    <div key={i} className="space-y-1 border-t border-separator pt-2">
                      <div className="flex items-center gap-2">
                        <strong className="font-mono text-foreground">{r.addr}</strong>
                        <StatusPill status={toPillStatus(verifyVerdict(r.status).type)} label={tlsStatusText(r.status)} />
                      </div>
                      {(r.problems || []).map((m: string, j: number) => (
                        <div key={`p${j}`} className="text-danger">
                          • {m}
                        </div>
                      ))}
                      {(r.warnings || []).map((m: string, j: number) => (
                        <div key={`w${j}`} className="text-warning">
                          • {m}
                        </div>
                      ))}
                      {(r.notes || []).map((m: string, j: number) => (
                        <div key={`n${j}`} className="text-muted">
                          • {m}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-muted">{verifyHint}</p>
              )}

              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" isPending={busy.verify} onPress={() => void runVerify(savedId, true)}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  重新检测
                </Button>
                <Button size="sm" variant="secondary" onPress={() => onNavigate('/admin/nodes')}>
                  去节点管理绑定
                </Button>
                <Button size="sm" variant="secondary" onPress={() => onNavigate('/admin/singbox')}>
                  去 sing-box 查看
                </Button>
                <Button size="sm" variant="primary" onPress={restart}>
                  再配一个
                </Button>
              </div>
              <p className="text-muted">
                连接地址：<code className="font-mono text-foreground">{connectHost}:{port}</code>
              </p>
            </>
          )}
        </div>
      ) : null}
    </>
  )
}
