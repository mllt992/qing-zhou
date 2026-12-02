/**
 * [INPUT]: depends on react, @heroui/react Button/Input/Spinner, lucide-react, ReuiBlocks, PaginationBar, ConfirmModal, apiGet/apiList/apiPost/apiDelete
 * [OUTPUT]: exports AdminAPITokensView API/MCP token issuer, scope matrix, one-time MCP config preview, and audit log viewer
 * [POS]: admin route /admin/api-tokens
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, Input, Spinner } from '@heroui/react'
import { Check, Copy, KeyRound, RefreshCw, ShieldAlert, Terminal, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { PaginationBar } from '@/components/PaginationBar'
import { BentoMetricCard, SectionCard, StatusPill } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { copyText } from '@/utils/clipboard'
import { fmtDateTime } from '@/utils/format'

const SCOPE_CATALOG = [
  { value: 'mcp:read', desc: 'MCP 只读：监控、流量与诊断', sensitive: false },
  { value: 'mcp:nodes', desc: 'MCP 节点：TLS、入站、节点与分组', sensitive: false },
  { value: 'mcp:servers', desc: 'MCP 服务器：SSH 探测、重装与同步', sensitive: false },
  { value: 'mcp:users', desc: 'MCP 用户：账号与套餐分配运维', sensitive: false },
  { value: 'mcp:settings', desc: 'MCP 设置：系统参数与 Telegram', sensitive: true },
  { value: 'stats:read', desc: 'REST 统计只读接口', sensitive: false },
  { value: 'users:read', desc: 'REST 用户列表只读', sensitive: false },
  { value: 'nodes:read', desc: 'REST 节点列表只读', sensitive: false },
  { value: 'servers:read', desc: 'REST 服务器列表只读', sensitive: false },
  { value: 'backup:write', desc: 'REST 数据库热备份导出', sensitive: true },
]

const TTL_OPTS = [
  { label: '永不过期', value: 0 },
  { label: '7 天', value: 7 * 86400 },
  { label: '30 天', value: 30 * 86400 },
  { label: '90 天', value: 90 * 86400 },
  { label: '365 天', value: 365 * 86400 },
]

export function AdminAPITokensView() {
  const [tokens, setTokens] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [auditLogs, setAuditLogs] = useState<any[]>([])
  const [auditLoading, setAuditLoading] = useState(false)
  const [auditPage, setAuditPage] = useState(1)
  const auditPageSize = 10

  const [name, setName] = useState('')
  const [ttl, setTtl] = useState(0)
  const [scopes, setScopes] = useState<string[]>([
    'mcp:read',
    'mcp:nodes',
    'mcp:servers',
    'mcp:users',
    'mcp:settings',
  ])
  const [creating, setCreating] = useState(false)
  const [createdPlain, setCreatedPlain] = useState('')
  const [createdMcpUrl, setCreatedMcpUrl] = useState('')
  const [createdMcpJson, setCreatedMcpJson] = useState('')

  const [revokeTarget, setRevokeTarget] = useState<any | null>(null)
  const [revoking, setRevoking] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setTokens(await apiList('/api/admin/tokens'))
    } catch (e: any) {
      appToast.error(e?.message || '读取 Token 失败')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadAuditLogs = useCallback(async () => {
    setAuditLoading(true)
    try {
      const res = await apiGet<any>('/api/admin/mcp/audit-logs?limit=50')
      setAuditLogs(res?.rows || [])
    } catch {} finally {
      setAuditLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    void loadAuditLogs()
  }, [load, loadAuditLogs])

  const activeCount = useMemo(
    () => tokens.filter((t) => !t.revoked_at && (!t.expires_at || t.expires_at * 1000 >= Date.now())).length,
    [tokens],
  )
  const mcpCount = useMemo(
    () => tokens.filter((t) => (t.scopes || []).some((s: string) => String(s).startsWith('mcp:'))).length,
    [tokens],
  )
  const pagedAuditLogs = useMemo(() => {
    const start = (auditPage - 1) * auditPageSize
    return auditLogs.slice(start, start + auditPageSize)
  }, [auditLogs, auditPage])

  const currentPreset = useMemo(() => {
    const s = new Set(scopes)
    if (s.size === 1 && s.has('mcp:read')) return 'mcp-readonly'
    if (s.size === 4 && ['mcp:read', 'mcp:nodes', 'mcp:servers', 'mcp:users'].every((k) => s.has(k))) return 'mcp-ops'
    if (s.size === 5 && ['mcp:read', 'mcp:nodes', 'mcp:servers', 'mcp:users', 'mcp:settings'].every((k) => s.has(k)))
      return 'mcp-admin'
    return ''
  }, [scopes])

  function applyPreset(preset: 'mcp-readonly' | 'mcp-ops' | 'mcp-admin') {
    if (preset === 'mcp-readonly') {
      setScopes(['mcp:read'])
      if (!name.trim() || ['ai-ops', 'ai-admin'].includes(name)) setName('ai-readonly')
    } else if (preset === 'mcp-ops') {
      setScopes(['mcp:read', 'mcp:nodes', 'mcp:servers', 'mcp:users'])
      if (!name.trim() || ['ai-readonly', 'ai-admin'].includes(name)) setName('ai-ops')
    } else {
      setScopes(['mcp:read', 'mcp:nodes', 'mcp:servers', 'mcp:users', 'mcp:settings'])
      if (!name.trim() || ['ai-readonly', 'ai-ops'].includes(name)) setName('ai-admin')
    }
  }

  function toggleScope(val: string) {
    setScopes((prev) => (prev.includes(val) ? prev.filter((x) => x !== val) : [...prev, val]))
  }

  async function createToken() {
    if (!name.trim()) {
      appToast.warning('请填写令牌名称')
      return
    }
    if (!scopes.length) {
      appToast.warning('请至少勾选一项权限 Scope')
      return
    }
    setCreating(true)
    setCreatedPlain('')
    setCreatedMcpUrl('')
    setCreatedMcpJson('')
    try {
      const data = await apiPost<any>('/api/admin/tokens', {
        name: name.trim(),
        scopes,
        expires_in: ttl || 0,
      })
      setCreatedPlain(data.token || '')
      if (data.mcp_config) {
        setCreatedMcpUrl(data.mcp_url || `${window.location.origin}/mcp`)
        setCreatedMcpJson(JSON.stringify(data.mcp_config, null, 2))
      }
      setName('')
      appToast.success('已签发，请立即保存明文 Token / MCP 配置')
      await load()
    } catch (e: any) {
      appToast.error(e?.message || '创建失败')
    } finally {
      setCreating(false)
    }
  }

  async function confirmRevoke() {
    if (!revokeTarget) return
    setRevoking(true)
    try {
      await apiDelete(`/api/admin/tokens/${revokeTarget.id}`)
      appToast.success('已吊销')
      setRevokeTarget(null)
      await load()
    } catch (e: any) {
      appToast.error(e?.message || '吊销失败')
    } finally {
      setRevoking(false)
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold tracking-tight text-foreground">API / MCP Token</h2>
        <p className="mt-0.5 text-xs text-muted">
          为 AI 客户端（Remote MCP /mcp）、自动化脚本或外部运维签发受控凭证，支持细分 Scope 与随时吊销。
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <BentoMetricCard label="全部已签发" value={String(tokens.length)} icon={<KeyRound className="h-3.5 w-3.5" />} />
        <BentoMetricCard label="当前有效" value={String(activeCount)} badge="有效" badgeTone="success" />
        <BentoMetricCard label="具备 MCP 权限" value={String(mcpCount)} badge="Remote MCP" badgeTone="accent" />
        <BentoMetricCard label="MCP 审计记录" value={String(auditLogs.length)} icon={<Terminal className="h-3.5 w-3.5" />} />
      </div>

      <SectionCard
        title="签发新令牌"
        subtitle="明文密钥仅创建时展示一次"
        extra={
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['mcp-readonly', 'AI 只读监控'],
                ['mcp-ops', 'AI 日常运维'],
                ['mcp-admin', 'AI 全量运维 (推荐)'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => applyPreset(k)}
                className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  currentPreset === k
                    ? 'border-accent/40 bg-accent-soft text-accent-soft-foreground'
                    : 'border-border bg-surface-secondary text-muted hover:text-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        }
      >
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-warning/35 bg-warning/10 px-3 py-2 text-xs text-warning">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>
            请勿将 <code className="font-mono font-semibold">backup:write</code> 或{' '}
            <code className="font-mono font-semibold">mcp:settings</code> 授予不可信环境。
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-[1.5fr_200px_auto] md:items-end">
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">令牌名称</label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void createToken()}
              placeholder="如 claude-code / nas / telegram-bot"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted">有效期</label>
            <select
              value={ttl}
              onChange={(e) => setTtl(Number(e.target.value))}
              className="h-10 w-full rounded-xl border border-field-border bg-field-background px-3 text-sm text-field-foreground outline-none focus:border-accent"
            >
              {TTL_OPTS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <Button variant="primary" isPending={creating} onPress={() => void createToken()}>
            签发 Token
          </Button>
        </div>

        <div className="mt-4 border-t border-separator pt-4">
          <div className="mb-2.5 flex items-center justify-between text-xs">
            <span className="text-muted">
              权限范围（已选 <strong className="text-accent">{scopes.length}</strong> 项）
            </span>
            <div className="flex items-center gap-2 text-accent">
              <button
                type="button"
                className="cursor-pointer hover:underline"
                onClick={() => setScopes(['mcp:read', 'mcp:nodes', 'mcp:servers', 'mcp:users', 'mcp:settings'])}
              >
                全选 MCP
              </button>
              <span className="text-muted">·</span>
              <button type="button" className="cursor-pointer hover:underline" onClick={() => setScopes(['mcp:read'])}>
                仅只读
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {SCOPE_CATALOG.map((s) => {
              const checked = scopes.includes(s.value)
              return (
                <button
                  key={s.value}
                  type="button"
                  onClick={() => toggleScope(s.value)}
                  className={`flex cursor-pointer flex-col gap-1 rounded-xl border p-2.5 text-left transition-all ${
                    checked
                      ? 'border-accent/50 bg-accent-soft/60'
                      : 'border-border bg-surface-secondary/40 hover:border-accent/30'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] ${
                        checked ? 'border-accent bg-accent text-accent-foreground' : 'border-border bg-background'
                      }`}
                    >
                      {checked ? <Check className="h-3 w-3" /> : null}
                    </span>
                    <code className="font-mono text-xs font-semibold text-foreground">{s.value}</code>
                    {s.sensitive ? (
                      <span className="ml-auto rounded bg-warning/18 px-1.5 py-0.5 text-[10px] font-semibold text-warning">
                        高权限
                      </span>
                    ) : null}
                  </div>
                  <span className="pl-5 text-[11px] leading-snug text-muted">{s.desc}</span>
                </button>
              )
            })}
          </div>
        </div>

        {createdPlain ? (
          <div className="mt-4 space-y-3 rounded-2xl border border-accent/35 bg-accent-soft/30 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-warning">请立即复制保存，离开页面后无法再次查看明文</span>
              <Button
                size="sm"
                variant="primary"
                onPress={async () => {
                  if (await copyText(createdPlain)) appToast.success('已复制 Token')
                }}
              >
                <Copy className="h-3.5 w-3.5" />
                复制 Token
              </Button>
            </div>
            <code className="block rounded-xl border border-border bg-background px-3 py-2 font-mono text-xs break-all text-foreground">
              {createdPlain}
            </code>

            {createdMcpJson ? (
              <div className="border-t border-separator pt-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs">
                    <div className="font-semibold text-foreground">Remote MCP 客户端配置（Claude Code / Cursor）</div>
                    <div className="text-muted">
                      端点地址：<code className="font-mono">{createdMcpUrl}</code>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={async () => {
                      if (await copyText(createdMcpJson)) appToast.success('已复制 MCP 配置 JSON')
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    复制 MCP JSON
                  </Button>
                </div>
                <pre className="overflow-auto rounded-xl bg-slate-950 p-3 font-mono text-[11.5px] text-slate-200">
                  {createdMcpJson}
                </pre>
              </div>
            ) : null}
          </div>
        ) : null}
      </SectionCard>

      <SectionCard title="已签发令牌" subtitle={`共 ${tokens.length} 个`}>
        {loading ? (
          <div className="flex justify-center py-10">
            <Spinner />
          </div>
        ) : tokens.length === 0 ? (
          <div className="py-10 text-center text-xs text-muted">暂无已签发的 API Token</div>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {tokens.map((t) => {
              const expired = Boolean(t.expires_at && t.expires_at * 1000 < Date.now())
              const status: 'online' | 'offline' | 'warning' = t.revoked_at
                ? 'offline'
                : expired
                  ? 'warning'
                  : 'online'
              const label = t.revoked_at ? '已吊销' : expired ? '已过期' : '有效'
              return (
                <div
                  key={t.id}
                  className={`flex flex-col gap-3 rounded-2xl border border-border bg-surface-secondary/40 p-4 ${
                    t.revoked_at ? 'opacity-65' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <KeyRound className="h-4 w-4 shrink-0 text-accent" />
                      <span className="truncate font-semibold text-foreground">{t.name}</span>
                      <code className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] text-muted">
                        {t.prefix}…
                      </code>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <StatusPill status={status} label={label} />
                      {!t.revoked_at ? (
                        <Button size="sm" variant="danger-soft" onPress={() => setRevokeTarget(t)}>
                          <Trash2 className="h-3.5 w-3.5" />
                          吊销
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {(t.scopes || []).map((sc: string) => (
                      <code
                        key={sc}
                        className={`rounded-md border px-2 py-0.5 font-mono text-[11px] ${
                          String(sc).startsWith('mcp:')
                            ? 'border-accent/25 bg-accent-soft text-accent-soft-foreground'
                            : 'border-border bg-surface text-muted'
                        }`}
                      >
                        {sc}
                      </code>
                    ))}
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-surface/70 px-3 py-2 text-xs">
                    <div>
                      <div className="text-[10.5px] text-muted">签发时间</div>
                      <div className="font-medium tabular-nums text-foreground">{fmtDateTime(t.created_at)}</div>
                    </div>
                    <div>
                      <div className="text-[10.5px] text-muted">过期时间</div>
                      <div className="font-medium tabular-nums text-foreground">
                        {t.expires_at ? fmtDateTime(t.expires_at) : '永不过期'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10.5px] text-muted">最近调用</div>
                      <div className="font-medium tabular-nums text-foreground">
                        {t.last_used_at ? fmtDateTime(t.last_used_at) : '从未调用'}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </SectionCard>

      <SectionCard
        title="最近 MCP 调用审计日志"
        extra={
          <Button size="sm" variant="outline" isPending={auditLoading} onPress={() => void loadAuditLogs()}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新日志
          </Button>
        }
      >
        {auditLoading && auditLogs.length === 0 ? (
          <div className="flex justify-center py-8">
            <Spinner />
          </div>
        ) : auditLogs.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted">暂无 MCP 调用记录</div>
        ) : (
          <div className="space-y-2">
            {pagedAuditLogs.map((log) => (
              <div key={log.id} className="rounded-xl border border-border bg-surface-secondary/40 px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill
                    status={log.status === 'ok' ? 'online' : log.status === 'denied' ? 'warning' : 'offline'}
                    label={log.status}
                  />
                  <code className="font-mono font-semibold text-foreground">{log.tool_name}</code>
                  <span className="text-muted">
                    令牌：<strong className="text-foreground">{log.token_name || `#${log.token_id}`}</strong>
                  </span>
                  <span className="text-muted tabular-nums">{log.duration_ms} ms</span>
                  <span className="ml-auto text-muted tabular-nums">{fmtDateTime(log.created_at)}</span>
                </div>
                {log.args_summary ? (
                  <div className="mt-1.5 font-mono text-[11px] break-all text-muted">{log.args_summary}</div>
                ) : null}
                {log.error_msg ? <div className="mt-1 text-[11px] break-all text-danger">{log.error_msg}</div> : null}
              </div>
            ))}
            {auditLogs.length > auditPageSize ? (
              <PaginationBar
                total={auditLogs.length}
                page={auditPage}
                pageSize={auditPageSize}
                onPageChange={setAuditPage}
              />
            ) : null}
          </div>
        )}
      </SectionCard>

      <ConfirmModal
        open={!!revokeTarget}
        onOpenChange={(v) => !v && setRevokeTarget(null)}
        title="吊销 Token"
        description={`确定吊销「${revokeTarget?.name || ''}」？使用该 Token 的外部集成将立即失效。`}
        confirmText="吊销"
        tone="danger"
        loading={revoking}
        onConfirm={confirmRevoke}
      />
    </div>
  )
}
