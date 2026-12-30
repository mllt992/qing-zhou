import { StaffAccess } from './StaffAccess'
import { ArrowUpRight } from 'lucide-react'
import { normalizeTelegramCommands, TELEGRAM_COMMANDS, TelegramSettingsForms, type TelegramTemplate } from './TelegramSettingsForms'
import React, { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  Copy,
  Download,
  KeyRound,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Upload,
} from 'lucide-react'
import { apiDelete, apiDownload, apiGet, apiList, apiPost, apiPut } from '@/api'
import { copyText } from '@/utils/clipboard'
import { fmtBytes, fmtDateTime } from '@/utils/format'
import { useConfig } from '@/contexts/ConfigContext'
import { useToast } from '@/contexts/ToastContext'
import { BrandMark } from '@/components/shared/BrandMark'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { OpsRoutingSettings } from './OpsRoutingSettings'
import { Input, SecretInput } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { EmptyState, LoadingState } from '@/components/shared/EmptyState'
import { AdminSiteLayout055 } from './AdminSiteLayout055'
import { AdminThemePackages055 } from './AdminThemePackages055'
import { cn } from '@/lib/utils'

type SectionKey =
  | 'site'
  | 'access'
  | 'help'
  | 'refund'
  | 'alerts'
  | 'homepage'
  | 'appearance'
  | 'subscription'
  | 'oauth'
  | 'smtp'
  | 'telegram'
  | 'intervals'
  | 'acme'
  | 'updates'
  | 'backup'
  | 'tokens'

const SETTING_GROUPS: { title: string; items: { key: SectionKey; label: string }[] }[] = [
  {
    title: '通用设置',
    items: [
      { key: 'site', label: '站点与注册' },
      { key: 'access', label: '访问地址' },
      { key: 'homepage', label: '首页设置' },
      { key: 'help', label: '帮助中心' },
      { key: 'appearance', label: '外观主题' },
      { key: 'subscription', label: '订阅模板' },
    ],
  },
  { title: '用户与计费', items: [{ key: 'refund', label: '退款策略' }] },
  {
    title: '认证与通知',
    items: [
      { key: 'oauth', label: 'OAuth2 登录' },
      { key: 'smtp', label: 'SMTP 邮件' },
      { key: 'telegram', label: 'Telegram 机器人' },
    ],
  },
  {
    title: '运维与安全',
    items: [
      { key: 'intervals', label: '采集与同步' },
      { key: 'alerts', label: '监控告警' },
      { key: 'acme', label: 'ACME 与 DNS' },
      { key: 'backup', label: '备份与恢复' },
      { key: 'updates', label: '版本来源' },
      { key: 'tokens', label: 'API / MCP Token' },
    ],
  },
]

const TOKEN_SCOPES = ['mcp:read', 'mcp:nodes', 'mcp:servers', 'mcp:users', 'mcp:settings', 'mcp:routing:read', 'stats:read', 'users:read', 'nodes:read', 'servers:read', 'backup:write']
const TOKEN_PRESETS = [
  { label: '只读监控', scopes: TOKEN_SCOPES.slice(0, 1) },
  { label: '日常运维', scopes: TOKEN_SCOPES.slice(0, 4) },
  { label: '全量运维', scopes: TOKEN_SCOPES.slice(0, 5) },
]
const auditPageSize = 20
interface McpAuditRow {
  auth_kind?: string
  actor_id?: number
  actor_role?: string
  target_id?: number
  http_status?: number
  id: number
  tool_name: string
  status?: string
  created_at: number
  token_id?: number
  token_name?: string
  duration_ms?: number
  args_summary?: string
  error_msg?: string
}

interface BackupRecoveryInfo {
  enabled: boolean
  format: string
  encrypted: boolean
  sources?: { path: string; optional?: boolean }[]
  error?: string
}

function isOn(v: any): boolean {
  return v === true || v === 'true' || v === '1' || v === 1
}

export function AdminSettings() {
  const location = useLocation()
  const toast = useToast()
  const { fetchConfig } = useConfig()
  const [section, setSection] = useState<SectionKey>(
    location.pathname.includes('api-tokens') ? 'tokens' : 'site',
  )
  const [search, setSearch] = useState('')
  const [hostCandidates, setHostCandidates] = useState<{ value: string; label?: string; note?: string; recommended?: boolean }[]>([])
  const [detectingHosts, setDetectingHosts] = useState(false)
  const [settings, setSettings] = useState<Record<string, any>>({})
  const [original, setOriginal] = useState<Record<string, any>>({})
  const [settingsLoadError, setSettingsLoadError] = useState(false)
  const [accessFailures, setAccessFailures] = useState<string[]>([])
  const [oauth, setOauth] = useState<Record<string, any>>({})
  const [defaultTpls, setDefaultTpls] = useState<{ clash?: string; singbox?: string; telegram?: TelegramTemplate[] }>({})
  const [backupCfg, setBackupCfg] = useState<Record<string, any>>({})
  const [backupRecovery, setBackupRecovery] = useState<BackupRecoveryInfo | null>(null)
  const [backupSchedule, setBackupSchedule] = useState<Record<string, any>>({})
  const [remoteBackups, setRemoteBackups] = useState<any[]>([])
  const [opsRecipients, setOpsRecipients] = useState<any[]>([])
  const [nodeGroups, setNodeGroups] = useState<{ id: number; name: string }[]>([])
  const [nodeGroupsError, setNodeGroupsError] = useState(false)
  const [trafficDraft, setTrafficDraft] = useState<string | null>(null)
  const [tokens, setTokens] = useState<any[]>([])
  const [newTokenName, setNewTokenName] = useState('')
  const [createdToken, setCreatedToken] = useState('')
  const [mcpConfig, setMcpConfig] = useState('')
  const [tokenScopes, setTokenScopes] = useState<string[]>(['mcp:read'])
  const [tokenDays, setTokenDays] = useState('30')
  const [tokenBusy, setTokenBusy] = useState(false)
  const [editMcp, setEditMcp] = useState<{ id: number; name: string; scopes: string[]; expected: string[] } | null>(null)
  const [revokeToken, setRevokeToken] = useState<{ id: number; name: string } | null>(null)
  const [auditItems, setAuditItems] = useState<McpAuditRow[]>([])
  const [auditTotal, setAuditTotal] = useState(0)
  const [auditPage, setAuditPage] = useState(0)
  const [auditRefresh, setAuditRefresh] = useState(0)
  const [auditLoading, setAuditLoading] = useState(false)
  const [auditError, setAuditError] = useState(false)
  const [auditClearing, setAuditClearing] = useState(false)
  const [clearAuditOpen, setClearAuditOpen] = useState(false)
  const auditRequest = useRef<AbortController | null>(null)
  useEffect(() => {
    if (section !== 'tokens' || auditClearing) return
    const ctrl = new AbortController()
    auditRequest.current = ctrl
    setAuditLoading(true)
    setAuditError(false)
    setAuditItems([])
    apiGet<{ rows?: McpAuditRow[]; total: number }>(`/api/admin/mcp/audit-logs?limit=${auditPageSize}&offset=${auditPage * auditPageSize}`, { signal: ctrl.signal })
      .then(result => {
        if (ctrl.signal.aborted) return
        const total = Math.max(0, result?.total || 0)
        setAuditTotal(total)
        const lastPage = Math.max(0, Math.ceil(total / auditPageSize) - 1)
        if (auditPage > lastPage) setAuditPage(lastPage)
        else setAuditItems(result?.rows || [])
      })
      .catch(() => { if (!ctrl.signal.aborted) setAuditError(true) })
      .finally(() => { if (!ctrl.signal.aborted) setAuditLoading(false) })
    return () => {
      ctrl.abort()
      if (auditRequest.current === ctrl) auditRequest.current = null
    }
  }, [section, auditPage, auditRefresh, auditClearing])
  const [smtpRecipient, setSmtpRecipient] = useState('')
  const [deleteBackup, setDeleteBackup] = useState<{ id: string; file_name?: string } | null>(null)
  const [testingIntegration, setTestingIntegration] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const iconFileRef = useRef<HTMLInputElement>(null)

  const load = async () => {
    setLoading(true)
    const [sRes, tRes, oRes, dRes, bcRes, bsRes, blRes, opsRes, ngRes] = await Promise.allSettled([
      apiGet<Record<string, any>>('/api/admin/settings'),
      apiList<any>('/api/admin/tokens'),
      apiGet<Record<string, any>>('/api/admin/oauth2'),
      apiGet<{ clash?: string; singbox?: string; telegram?: TelegramTemplate[] }>('/api/admin/settings/default-templates'),
      apiGet<{ config: Record<string, any>; recovery?: BackupRecoveryInfo }>('/api/admin/backups/config'),
      apiGet<Record<string, any>>('/api/admin/backups/schedule'),
      apiGet<{ items?: any[] }>('/api/admin/backups'),
      apiGet<{ candidates?: any[] }>('/api/admin/ops-recipients'),
      apiList<{ id: number; name: string }>('/api/admin/node-groups'),
    ])
    if (sRes.status === 'fulfilled' && sRes.value) { setSettings(sRes.value); setOriginal(sRes.value); setSettingsLoadError(false) }
    else setSettingsLoadError(true)
    setAccessFailures([
      ...(oRes.status === 'rejected' ? ['oauth'] : []),
      ...(bcRes.status === 'rejected' || bsRes.status === 'rejected' ? ['backup'] : []),
      ...(blRes.status === 'rejected' ? ['backup-list'] : []),
      ...(opsRes.status === 'rejected' ? ['intervals'] : []),
      ...(tRes.status === 'rejected' ? ['tokens'] : []),
    ])
    if (tRes.status === 'fulfilled') setTokens(tRes.value)
    if (oRes.status === 'fulfilled' && oRes.value) setOauth(oRes.value)
    if (dRes.status === 'fulfilled' && dRes.value) setDefaultTpls(dRes.value)
    if (bcRes.status === 'fulfilled' && bcRes.value) {
      setBackupCfg(bcRes.value.config || {})
      setBackupRecovery(bcRes.value.recovery || null)
    } else setBackupRecovery(null)
    if (bsRes.status === 'fulfilled' && bsRes.value) setBackupSchedule(bsRes.value)
    if (blRes.status === 'fulfilled') setRemoteBackups(blRes.value?.items || [])
    setNodeGroupsError(ngRes.status === 'rejected')
    if (ngRes.status === 'fulfilled') setNodeGroups(ngRes.value)
    if (opsRes.status === 'fulfilled') setOpsRecipients(opsRes.value?.candidates || [])
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [])

  const lockedKeys = new Set(String(original._env_keys || '').split(',').filter(Boolean))
  // 伪装暗门保存后的实际访问地址，管理员据此记下自己的登录入口。
  const stealthDoorPreview = (() => {
    const raw = String(settings.stealth_login_path || '').trim().replace(/\/+$/, '')
    const path = raw ? (raw.startsWith('/') ? raw : '/' + raw) : ''
    const origin = typeof window !== 'undefined' ? window.location.origin + window.location.pathname : ''
    return path ? `${origin}#${path}` : `${origin}#/<你设置的路径>`
  })()
  const changed = Object.entries(settings).filter(([key, value]) => !key.startsWith('_') && !lockedKeys.has(key) && value !== original[key] && value != null)
  const setField = (key: string, val: any) => {
    if (!lockedKeys.has(key)) setSettings((prev) => ({ ...prev, [key]: val }))
  }
  const numberField = (key: string, label: string, fallback: string, min: number, max?: number, step = 1) => <div className="sys87-field" key={key}>
    <Label htmlFor={'st-' + key}>{label}</Label>
    <Input id={'st-' + key} type="number" min={min} max={max} step={step} value={settings[key] ?? fallback} disabled={lockedKeys.has(key)} onChange={(e) => setField(key, e.target.value)} />
  </div>
  const invalidField = (key: string, min: number, max?: number, whole = true) => {
    if (!changed.some(([k]) => k === key)) return false
    const raw = String(settings[key]).trim(), n = Number(raw)
    return !raw || !Number.isFinite(n) || n < min || (max != null && n > max) || (whole && !Number.isInteger(n))
  }

  const saveSettings = async () => {
    if (settingsLoadError || !changed.length) return
    for (const [key, label, min, max, whole] of [
      ['refund_fee_percent', '退款手续费', 0, 100, false],
      ['alert_cpu_threshold', 'CPU 告警', 1, 100, true],
      ['alert_mem_threshold', '内存告警', 1, 100, true],
      ['alert_disk_threshold', '磁盘告警', 1, 100, true],
      ['alert_consecutive', '连续触发次数', 1, 10, true],
      ['default_traffic', '新用户默认流量', 0, Number.MAX_SAFE_INTEGER, true],
      ['notify_expiry_days', '到期提前提醒', 1, 30, true],
      ['notify_traffic_percent', '流量不足阈值', 1, 50, true],
      ['alert_restart_window_min', '重启统计窗口', 5, 360, true],
      ['alert_restart_count', '重启告警次数', 2, 50, true],
      ['monitor_probe_interval_seconds', '探针采集间隔', 30, 3600, true],
      ['singbox_stats_interval_minutes', '流量统计间隔', 1, 60, true],
      ['singbox_reconcile_interval_minutes', '完整健康检查间隔', 10, 1440, true],
      ['points_per_cny', '积分汇率', 1, undefined, true],
      ['signup_bonus_points', '注册赠送积分', 0, undefined, true],
      ['default_expiry_days', '新用户默认天数', 0, undefined, true],
    ] as const) {
      if (invalidField(key, min, max, whole)) { toast.error(label + '超出允许范围'); return }
    }
    setSaving(true)
    try {
      const payload: Record<string, string> = {}
      for (const [k, v] of changed) {
        if (k.startsWith('_') || v === undefined || v === null) continue
        payload[k] = k === TELEGRAM_COMMANDS ? normalizeTelegramCommands(String(v)) : typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v)
      }
      if (original._settings_version != null && String(original._settings_version) !== '') {
        payload._settings_version = String(original._settings_version)
      }
      const result = await apiPut<Record<string, any>>('/api/admin/settings', payload)
      if (result && typeof result === 'object' && !Array.isArray(result)) { setSettings(result); setOriginal(result) }
      else { setOriginal(settings) }
      setTrafficDraft(null)
      await fetchConfig()
      toast.success('系统设置已保存')
    } catch (e: any) {
      toast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const saveOAuth = async () => {
    setSaving(true)
    try {
      const saved = await apiPut<Record<string, any>>('/api/admin/oauth2', oauth)
      setOauth(saved)
      await fetchConfig()
      toast.success('OAuth2 配置已保存')
    } catch (e: any) {
      toast.error(e?.message || '保存 OAuth2 失败')
    } finally {
      setSaving(false)
    }
  }

  const saveBackupConfig = async () => {
    setSaving(true)
    try {
      const savedConfig = await apiPut<Record<string, any>>('/api/admin/backups/config', backupCfg)
      setBackupCfg(savedConfig)
      try {
        const savedSchedule = await apiPut<Record<string, any>>('/api/admin/backups/schedule', backupSchedule)
        setBackupSchedule(savedSchedule)
      } catch (e: any) {
        toast.error('远程存储已保存，但自动备份计划保存失败：' + (e?.message || '请检查计划'))
        return
      }
      toast.success('远程备份配置与计划已保存')
    } catch (e: any) {
      toast.error(e?.message || '保存备份配置失败')
    } finally {
      setSaving(false)
    }
  }

  const testIntegration = async (kind: string, run: () => Promise<void>) => {
    if (testingIntegration) return
    setTestingIntegration(kind)
    try { await run() }
    catch (e: any) { toast.error(e?.message || '测试失败') }
    finally { setTestingIntegration('') }
  }

  const handleIconUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      toast.error('请选择 PNG、JPEG 或 WebP 图片')
      return
    }
    if (file.size > 256 * 1024) {
      toast.error('图标文件不能超过 256 KB')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') setField('brand_icon_data_uri', reader.result)
    }
    reader.readAsDataURL(file)
  }

  if (loading && Object.keys(settings).length === 0) return <LoadingState text="加载系统设置…" />
  const q = search.trim().toLowerCase()

  return (
    <div className="sys87">
      <div className="sys87-top">
        <div>
          <h1>系统管理</h1>
          <p>管理站点资料、首页开关、外观主题、订阅模板、外部集成、备份与 API / MCP 凭据</p>
        </div>
        <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" asChild><Link to="/admin/upstreams">上游管理</Link></Button><Button variant="outline" size="sm" disabled={loading || saving || changed.length > 0} title={changed.length ? '请先保存或放弃改动' : undefined} onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button></div>
      </div>

      <div className="sys87-layout">
        <div className="sys881-directory">
          <form onSubmit={(e) => e.preventDefault()}>
            <div className="sys87-search">
              <Search size={14} className="text-muted-foreground" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="筛选设置项…"
                aria-label="筛选设置分类"
                className="w-full text-xs outline-none"
              />
            </div>
          </form>

          <nav className="sys87-nav sys881-always-open" aria-label="系统设置分类">
            <div className="sys88-categories">
              {SETTING_GROUPS.map((group) => {
                const items = q
                  ? group.items.filter(
                      (i) => i.label.toLowerCase().includes(q) || group.title.toLowerCase().includes(q),
                    )
                  : group.items
                if (!items.length) return null
                return (
                  <div key={group.title} className="sys88-category">
                    <h3 className="sys88-group-title">{group.title}</h3>
                    <div className="sys88-group-items">
                      {items.map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          aria-current={section === item.key ? 'page' : undefined}
                          onClick={() => setSection(item.key)}
                          className="px-2.5 py-1.5 text-xs"
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )
              })}
              <div className="sys88-category"><h3 className="sys88-group-title">部署与版本</h3><div className="sys88-group-items">
                <Link className="px-2.5 py-1.5 text-xs inline-flex items-center gap-1" to="/admin/setup">部署检查与向导 <ArrowUpRight aria-hidden className="size-3" /></Link>
                <Link className="px-2.5 py-1.5 text-xs inline-flex items-center gap-1" to="/admin/update">版本更新与回滚 <ArrowUpRight aria-hidden className="size-3" /></Link>
              </div></div>
            </div>
          </nav>
        </div>

        <div className="sys87-body">
          <div className="sys87-stack">
            {settingsLoadError && <p role="alert">读取系统设置失败。请重试；当前禁止保存站点设置。</p>}
            {lockedKeys.size > 0 && <p className="text-xs text-muted-foreground">由运行环境控制的配置为只读：{[...lockedKeys].join('、')}</p>}
            {accessFailures.includes(section) && <p role="alert">无法读取此分类的当前配置。请刷新后再保存。</p>}
            {section === 'site' && (
              <section className="sys87-panel">
                <div className="sys87-head">
                  <div>
                    <h2>站点与注册</h2>
                    <p>先图标，再名称、描述，最后注册规则</p>
                  </div>
                </div>

                <div className="sys87-brand">
                  <div className="sys87-brand-icon">
                    <BrandMark iconUri={settings.brand_icon_data_uri} name={settings.site_name} size={46} />
                  </div>
                  <div className="sys881-brand-title">
                    <div className="text-sm font-medium">站点图标</div>
                    <small>显示于导航栏与浏览器标签页</small>
                  </div>
                  <input
                    ref={iconFileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={handleIconUpload}
                  />
                  <div className="sys881-brand-actions flex items-center">
                    <Button variant="outline" size="sm" onClick={() => iconFileRef.current?.click()}>
                      <Upload className="h-3.5 w-3.5" /> 上传
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setField('brand_icon_data_uri', '')}>
                      恢复默认
                    </Button>
                  </div>
                </div>

                <div className="sys87-fields">
                  <div className="sys87-field">
                    <Label htmlFor="st-name">站点名称</Label>
                    <Input id="st-name" value={settings.site_name || ''} onChange={(e) => setField('site_name', e.target.value)} />
                  </div>
                  <div className="sys87-field sys87-full">
                    <Label htmlFor="st-desc">站点描述</Label>
                    <Textarea id="st-desc" rows={2} value={settings.site_description || ''} onChange={(e) => setField('site_description', e.target.value)} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-reg">注册模式</Label>
                    <Select id="st-reg" value={settings.register_mode || 'open'} onChange={(e) => setField('register_mode', e.target.value)}>
                      <option value="open">开放注册</option>
                      <option value="code">仅邀请码注册</option>
                      <option value="closed">关闭注册</option>
                    </Select>
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-bonus">注册赠送积分</Label>
                    <Input id="st-bonus" type="number" value={settings.signup_bonus_points ?? '0'} onChange={(e) => setField('signup_bonus_points', e.target.value)} />
                  </div>
                  <div className="sys87-field sys87-switch">
                    <span>注册需邮箱验证</span>
                    <Switch checked={isOn(settings.email_verify_required)} onCheckedChange={(v) => setField('email_verify_required', v ? 'true' : 'false')} />
                  </div>
                  <div className="sys87-field sys87-switch">
                    <Label htmlFor="st-node-reset">允许用户重置节点凭据</Label>
                    <Switch id="st-node-reset" disabled={lockedKeys.has('node_creds_reset_enabled')} checked={isOn(settings.node_creds_reset_enabled)} onCheckedChange={(v) => setField('node_creds_reset_enabled', v ? 'true' : 'false')} />
                  </div>
                  {numberField('points_per_cny', '积分汇率（积分 / 元）', '10', 1)}
                  {numberField('default_expiry_days', '新用户默认天数', '30', 0)}
                  <div className="sys87-field">
                    <Label htmlFor="st-default-traffic">新用户默认流量（GB）</Label>
                    <Input id="st-default-traffic" type="number" min={0} step="any" disabled={lockedKeys.has('default_traffic')} value={trafficDraft ?? String(Number(settings.default_traffic || 0) / (1024 ** 3))} onChange={e => {
                      const value = e.target.value
                      setTrafficDraft(value)
                      setField('default_traffic', value === '' ? '' : String(Math.round(Number(value) * 1024 ** 3)))
                    }} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-free-group">免费节点分组</Label>
                    <Select id="st-free-group" disabled={nodeGroupsError || lockedKeys.has('free_group_id')} value={settings.free_group_id || ''} onChange={e => setField('free_group_id', e.target.value)}><option value="">不设置</option>
                      {settings.free_group_id && !nodeGroups.some(g => String(g.id) === String(settings.free_group_id)) && <option value={settings.free_group_id}>现有分组 #{settings.free_group_id}</option>}
                      {nodeGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </Select>
                    {nodeGroupsError && <small>无法读取节点分组，暂不可修改。</small>}
                  </div>
                </div>
              </section>
            )}

            {section === 'access' && <section className="sys87-panel">
              <div className="sys87-head"><h2>访问地址</h2></div>
              <div className="sys87-fields">
                <div className="sys87-field"><Label htmlFor="st-url">面板外部访问地址</Label><Input id="st-url" type="url" value={settings.public_base || ''} disabled={lockedKeys.has('public_base')} onChange={(e) => setField('public_base', e.target.value)} placeholder="https://example.com" /></div>
                <div className="sys87-field"><Label htmlFor="st-node-host">节点对外地址</Label><Input id="st-node-host" disabled={lockedKeys.has('node_host_override')} value={settings.node_host_override || ''} onChange={(e) => setField('node_host_override', e.target.value)} /><small>只填写域名或 IP，不填写协议与端口。</small></div>
                <div className="sys87-field sys87-full">
                  <Label htmlFor="st-trusted-proxies">可信代理（Trusted Proxies）</Label>
                  <Input id="st-trusted-proxies" disabled={lockedKeys.has('trusted_proxies')} value={settings.trusted_proxies || ''} onChange={(e) => setField('trusted_proxies', e.target.value)} placeholder="如 10.0.0.2, 172.18.0.0/16（留空则仅信任本机回环）" />
                  <small>默认始终信任回环地址（127.0.0.1 / ::1）；反向代理在其他主机或容器网段时填写其 IP 或 CIDR，逗号分隔。非可信来源携带的 X-Forwarded-* 请求头将被忽略。</small>
                </div>
                <div className="sys87-field sys87-full">
                  <Button variant="outline" size="sm" className="justify-self-start" disabled={detectingHosts || lockedKeys.has('node_host_override')} onClick={async () => {
                    setDetectingHosts(true)
                    setHostCandidates([])
                    try {
                      const result = await apiGet<{ candidates?: typeof hostCandidates }>('/api/admin/settings/detect-node-host')
                      const items = result?.candidates || []
                      setHostCandidates(items)
                      if (!items.length) toast.error('未找到候选地址，请手动填写。')
                    } catch (e: any) { toast.error(e?.message || '检测地址失败') }
                    finally { setDetectingHosts(false) }
                  }}>{detectingHosts ? '检测中…' : '检测候选地址'}</Button>
                  {hostCandidates.map(candidate => <div key={candidate.value} className="flex flex-wrap items-center gap-2 text-xs">
                    <Button variant="outline" size="sm" onClick={() => setField('node_host_override', candidate.value)}>采用 {candidate.value}</Button>
                    <span>{candidate.recommended ? '推荐 · ' : ''}{candidate.label}{candidate.note ? ' · ' + candidate.note : ''}</span>
                  </div>)}
                  {hostCandidates.length > 0 && <small>选择候选只填入表单，保存设置后才生效。</small>}
                </div>
              </div>
            </section>}
            {section === 'help' && <section className="sys87-panel">
              <div className="sys87-head"><h2>帮助中心</h2></div>
              <div className="sys87-fields">
                  <div className="sys87-field">
                    <Label htmlFor="st-help-mode">帮助文档模式</Label>
                    <Select id="st-help-mode" value={settings.help_docs_mode || 'builtin'} onChange={(e) => setField('help_docs_mode', e.target.value)}>
                      <option value="builtin">内置文档中心</option>
                      <option value="external">外部帮助链接</option>
                    </Select>
                  </div>
                  {settings.help_docs_mode === 'external' && (
                    <div className="sys87-field">
                      <Label htmlFor="st-help-url">外部帮助 URL</Label>
                      <Input id="st-help-url" value={settings.help_docs_url || ''} onChange={(e) => setField('help_docs_url', e.target.value)} />
                    </div>
                  )}
              </div>
            </section>}
            {section === 'refund' && <section className="sys87-panel">
              <div className="sys87-head"><h2>退款策略</h2><p>影响之后提交的退款预览；历史退款记录不会重算。</p></div>
              <div className="sys87-fields">
                <div className="sys87-field"><Label htmlFor="st-refund-mode">退款方式</Label><Select id="st-refund-mode" value={settings.refund_mode || 'prorated'} onChange={(e) => setField('refund_mode', e.target.value)}><option value="prorated">按剩余比例退款</option><option value="full">全额退款</option></Select></div>
                {settings.refund_mode !== 'full' && <>
                  <div className="sys87-field"><Label htmlFor="st-refund-basis">套餐计算基准</Label><Select id="st-refund-basis" value={settings.refund_basis || 'min'} onChange={(e) => setField('refund_basis', e.target.value)}><option value="min">剩余流量与时间取较小值</option><option value="traffic">仅按剩余流量</option><option value="time">仅按剩余时间</option></Select><small>流量包始终按剩余流量计算。</small></div>
                  {numberField('refund_fee_percent', '手续费 (%)', '0', 0, 100, 0.01)}
                </>}
              </div>
            </section>}
            {section === 'homepage' && (
              <section className="sys87-panel">
                <div className="sys87-head">
                  <div>
                    <h2>首页设置</h2>
                    <p>两个独立开关互不影响；服务状态摘要始终保留</p>
                  </div>
                </div>
                <div className="sys87-rows">
                  <div>
                    <div>
                      <strong className="text-sm">首页显示网络监控</strong>
                      <small>在服务状态摘要下方展示公开节点网络时间轴</small>
                    </div>
                    <Switch
                      checked={isOn(settings.homepage_network_monitor)}
                      onCheckedChange={(v) => setField('homepage_network_monitor', v ? 'true' : 'false')}
                    />
                  </div>
                  <div>
                    <div>
                      <strong className="text-sm">首页显示服务器卡片</strong>
                      <small>仅展示允许公开的机器，不透出主机地址或 SSH</small>
                    </div>
                    <Switch
                      checked={isOn(settings.homepage_server_cards)}
                      onCheckedChange={(v) => setField('homepage_server_cards', v ? 'true' : 'false')}
                    />
                  </div>
                  <div>
                    <div>
                      <strong className="text-sm">登录后首页机器健康条</strong>
                      <small>允许已登录用户在工作台顶部看到机器健康状态</small>
                    </div>
                    <Switch
                      checked={isOn(settings.homepage_machine_health)}
                      onCheckedChange={(v) => setField('homepage_machine_health', v ? 'true' : 'false')}
                    />
                  </div>
                </div>
                <fieldset className="sys87-switch-list space-y-2">
                  <legend className="text-sm font-semibold">访客首页伪装</legend>
                  <p className="text-xs text-muted-foreground">
                    开启后，未登录访客在首页看不到订阅、节点与线路信息，只看到你在这里写的一段普通文字；登录入口只出现在下面指定的隐藏路径上。已登录用户与接口鉴权不受影响，这不是访问控制，敏感接口仍需各自鉴权。
                  </p>
                  <p className="text-xs text-muted-foreground">
                    注意：开启后未登录访客访问工作台地址也会回到伪装页，登录态过期后同样如此。请把下面的隐藏登录入口地址记下来，或记住可以手输 <code>/?login=1</code> 登录，否则会被自己挡在门外。
                  </p>
                  <div className="flex items-center gap-2">
                    <Switch
                      id="st-stealth-enabled"
                      checked={isOn(settings.stealth_homepage_enabled)}
                      onCheckedChange={(v) => setField('stealth_homepage_enabled', v ? 'true' : 'false')}
                    />
                    <Label htmlFor="st-stealth-enabled">对未登录访客隐藏代理面板属性</Label>
                  </div>
                  {isOn(settings.stealth_homepage_enabled) && (
                    <div className="sys87-fields">
                      <div className="sys87-field">
                        <Label htmlFor="st-stealth-title">伪装页标题</Label>
                        <Input
                          id="st-stealth-title"
                          disabled={lockedKeys.has('stealth_homepage_title')}
                          maxLength={80}
                          placeholder="站点维护中"
                          value={settings.stealth_homepage_title ?? ''}
                          onChange={(e) => setField('stealth_homepage_title', e.target.value)}
                        />
                      </div>
                      <div className="sys87-field sys87-full">
                        <Label htmlFor="st-stealth-message">伪装页正文</Label>
                        <Textarea
                          id="st-stealth-message"
                          rows={4}
                          disabled={lockedKeys.has('stealth_homepage_message')}
                          maxLength={2000}
                          placeholder="网站正在维护，请稍后再访问。"
                          value={settings.stealth_homepage_message ?? ''}
                          onChange={(e) => setField('stealth_homepage_message', e.target.value)}
                        />
                        <small>按纯文本展示，换行会保留，HTML 不会被执行。</small>
                      </div>
                      <div className="sys87-field sys87-full">
                        <Label htmlFor="st-stealth-footer">伪装页页脚</Label>
                        <Input
                          id="st-stealth-footer"
                          disabled={lockedKeys.has('stealth_homepage_footer')}
                          maxLength={200}
                          placeholder="留空则不显示"
                          value={settings.stealth_homepage_footer ?? ''}
                          onChange={(e) => setField('stealth_homepage_footer', e.target.value)}
                        />
                      </div>
                      <div className="sys87-field sys87-full">
                        <Label htmlFor="st-stealth-login-path">隐藏登录入口路径</Label>
                        <Input
                          id="st-stealth-login-path"
                          disabled={lockedKeys.has('stealth_login_path')}
                          maxLength={64}
                          placeholder="/portal-8f3a"
                          value={settings.stealth_login_path ?? ''}
                          onChange={(e) => setField('stealth_login_path', e.target.value)}
                        />
                        <small>
                          保存后用 <code>{stealthDoorPreview}</code> 打开登录框。不能与面板已有页面冲突，也不能用 /login；忘记地址时仍可用 <code>/?login=1</code> 登录。
                        </small>
                      </div>
                      <div className="sys87-field sys87-full">
                        <div className="flex items-center gap-2">
                          <Switch
                            id="st-stealth-show-login"
                            checked={isOn(settings.stealth_homepage_show_login)}
                            onCheckedChange={(v) => setField('stealth_homepage_show_login', v ? 'true' : 'false')}
                          />
                          <Label htmlFor="st-stealth-show-login">在伪装页显示「登录」按钮</Label>
                        </div>
                        <small>关闭时伪装页上没有任何登录入口，只能通过上面的隐藏路径进入。</small>
                      </div>
                    </div>
                  )}
                </fieldset>
                <fieldset className="sys87-switch-list space-y-2">
                  <legend className="text-sm font-semibold">侧栏提醒</legend>
                  <p className="text-xs text-muted-foreground">只控制角标显示，不改变消息投递、工单状态或更新权限。</p>
                  {([['sidebar_show_unread','用户未读通知和公告'],['sidebar_show_tickets','工单提醒（用户新回复／管理员待回复）'],['sidebar_show_updates','管理员面板新版本']] as const).map(([key,label])=><div key={key} className="flex items-center gap-2">
                    <Switch id={key} checked={settings[key]==null||settings[key]===''||isOn(settings[key])} onCheckedChange={v=>setField(key,v?'true':'false')} />
                    <Label htmlFor={key}>{label}</Label>
                  </div>)}
                </fieldset>
                <div className="sys87-fields">
                  <div className="sys87-field">
                    <Label htmlFor="st-homepage-mode">首页模式</Label>
                    <Select id="st-homepage-mode" disabled={lockedKeys.has('homepage_mode')} value={settings.homepage_mode || 'monitor'} onChange={(e) => setField('homepage_mode', e.target.value)}>
                      <option value="monitor">内置访客首页</option>
                      <option value="custom">自定义页面（内嵌）</option>
                      <option value="url">外部首页链接</option>
                    </Select>
                  </div>
                  {['custom', 'url'].includes(settings.homepage_mode) && (
                    <div className="sys87-field">
                      <Label htmlFor="st-homepage-url">自定义首页 URL</Label>
                      <Input id="st-homepage-url" type="url" disabled={lockedKeys.has('homepage_url')} value={settings.homepage_url || ''} onChange={(e) => setField('homepage_url', e.target.value)} />
                    </div>
                  )}
                </div>
              </section>
            )}

            {section === 'subscription' && (
              <section className="sys87-panel">
                <div className="sys87-head">
                  <div>
                    <h2>订阅模板与响应头</h2>
                    <p>留空则使用内置默认模板；加载默认可在此基础上定制</p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => defaultTpls.clash && setField('sub_clash_template', defaultTpls.clash)}
                    >
                      载入默认 Clash
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => defaultTpls.singbox && setField('sub_singbox_template', defaultTpls.singbox)}
                    >
                      载入默认 sing-box
                    </Button>
                  </div>
                </div>
                <div className="rounded-md border p-3 text-xs">
                  私网目标保护：{settingsLoadError ? '无法读取配置' : settings.sb_block_private === '0' ? '已关闭' : '已开启'}（只读）
                </div>
                <div className="sys87-fields">
                  <div className="sys87-field sys87-switch sys87-full">
                    <span>Clash 输出启用 UDP</span>
                    <Switch
                      checked={settings.sub_clash_udp === undefined || settings.sub_clash_udp === '' ? true : isOn(settings.sub_clash_udp)}
                      onCheckedChange={(v) => setField('sub_clash_udp', v ? 'true' : 'false')}
                    />
                  </div>
                  <div className="sys87-field sys87-full">
                    <Label htmlFor="tpl-clash">Clash / Mihomo 模板 (YAML)</Label>
                    <Textarea
                      id="tpl-clash"
                      rows={8}
                      className="font-mono text-xs"
                      value={settings.sub_clash_template || ''}
                      onChange={(e) => setField('sub_clash_template', e.target.value)}
                      placeholder="留空使用内置模板"
                    />
                  </div>
                  <div className="sys87-field sys87-full">
                    <Label htmlFor="tpl-sb">sing-box 模板 (JSON)</Label>
                    <Textarea
                      id="tpl-sb"
                      rows={8}
                      className="font-mono text-xs"
                      value={settings.sub_singbox_template || ''}
                      onChange={(e) => setField('sub_singbox_template', e.target.value)}
                      placeholder="留空使用内置模板"
                    />
                  </div>
                  <div className="sys87-field sys87-full">
                    <Label htmlFor="sub-hdrs">自定义订阅响应头（每行 Key: Value）</Label>
                    <Textarea
                      id="sub-hdrs"
                      rows={3}
                      className="font-mono text-xs"
                      value={settings.sub_custom_headers || ''}
                      onChange={(e) => setField('sub_custom_headers', e.target.value)}
                      placeholder="profile-update-interval: 24"
                    />
                  </div>
                </div>
              </section>
            )}

            {section === 'appearance' && <div className="sys87-stack"><AdminSiteLayout055 /><AdminThemePackages055 /></div>}

            {section === 'oauth' && (
              <section className="sys87-panel">
                <div className="sys87-head">
                  <h2>OAuth2 / OIDC 登录</h2>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        apiPost<{ message?: string }>('/api/admin/oauth2/test', oauth)
                          .then(result => toast.success(result?.message || 'OIDC 端点验证通过；客户端密钥仍需实际登录验证'))
                          .catch((e) => toast.error(e?.message || '测试失败'))
                      }
                    >
                      测试连通
                    </Button>
                    <Button size="sm" disabled={saving || accessFailures.includes('oauth')} onClick={saveOAuth}>
                      <Save className="h-3.5 w-3.5" /> 保存 OAuth2
                    </Button>
                  </div>
                </div>
                <div className="sys87-fields">
                  <div className="sys87-field sys87-switch sys87-full">
                    <Label htmlFor="st-oauth-enabled">启用 OAuth2 / OIDC 单点登录</Label>
                    <Switch id="st-oauth-enabled" checked={Boolean(oauth.enabled)} onCheckedChange={(v) => setOauth((p) => ({ ...p, enabled: v }))} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-oauth-name">显示名称</Label>
                    <Input id="st-oauth-name" value={oauth.name || ''} onChange={(e) => setOauth((p) => ({ ...p, name: e.target.value }))} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-oauth-issuer">Issuer URL</Label>
                    <Input id="st-oauth-issuer" value={oauth.issuer || ''} onChange={(e) => setOauth((p) => ({ ...p, issuer: e.target.value }))} placeholder="https://auth.example.com" />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-oauth-client-id">Client ID</Label>
                    <Input id="st-oauth-client-id" value={oauth.client_id || ''} onChange={(e) => setOauth((p) => ({ ...p, client_id: e.target.value }))} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-oauth-redirect">OAuth2 回调地址</Label>
                    <Input id="st-oauth-redirect" type="url" value={oauth.redirect_url || ''} onChange={e => setOauth(p => ({ ...p, redirect_url: e.target.value }))} placeholder="https://example.com/api/auth/oauth2/callback" />
                  </div>
                  <div className="sys87-field sys87-switch">
                    <Label htmlFor="st-oauth-register">允许 OAuth2 自动注册</Label>
                    <Switch id="st-oauth-register" checked={Boolean(oauth.auto_register)} onCheckedChange={v => setOauth(p => ({ ...p, auto_register: v }))} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-oauth-secret">Client Secret</Label>
                    <SecretInput id="st-oauth-secret" autoComplete="new-password" placeholder="公共客户端可留空；*** 表示保留已保存密钥" value={oauth.client_secret || ''} onChange={(e) => setOauth((p) => ({ ...p, client_secret: e.target.value }))} />
                  </div>
                </div>
              </section>
            )}

            {section === 'smtp' && (
              <section className="sys87-panel">
                <div className="sys87-head">
                  <h2>SMTP 邮件服务</h2>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={Boolean(testingIntegration) || !smtpRecipient.trim() || changed.some(([key]) => key.startsWith('smtp_'))}
                    onClick={() => void testIntegration('smtp', async () => {
                      await apiPost('/api/admin/settings/test-smtp', { to: smtpRecipient.trim() })
                      toast.success('测试邮件已发送')
                    })}
                  >
                    测试发信
                  </Button>
                </div>
                <div className="sys87-fields">
                  <div className="sys87-field sys87-full">
                    <Label htmlFor="st-smtp-to">测试收件邮箱</Label>
                    <Input id="st-smtp-to" type="email" value={smtpRecipient} onChange={e => setSmtpRecipient(e.target.value)} placeholder="name@example.com" />
                    <small>测试使用已保存的 SMTP 配置；已修改时请先保存。</small>
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-smtp-host">服务器</Label>
                    <Input id="st-smtp-host" value={settings.smtp_host || ''} disabled={lockedKeys.has('smtp_host')} onChange={(e) => setField('smtp_host', e.target.value)} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-smtp-port">端口</Label>
                    <Input id="st-smtp-port" value={settings.smtp_port || ''} disabled={lockedKeys.has('smtp_port')} onChange={(e) => setField('smtp_port', e.target.value)} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-smtp-user">发信账号</Label>
                    <Input id="st-smtp-user" value={settings.smtp_user || ''} disabled={lockedKeys.has('smtp_user')} onChange={(e) => setField('smtp_user', e.target.value)} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-smtp-pass">密码 / 授权码</Label>
                    <SecretInput id="st-smtp-pass" value={settings.smtp_pass || ''} disabled={lockedKeys.has('smtp_pass')} onChange={(e) => setField('smtp_pass', e.target.value)} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-smtp-from">发件人地址</Label>
                    <Input id="st-smtp-from" value={settings.smtp_from || ''} disabled={lockedKeys.has('smtp_from')} onChange={(e) => setField('smtp_from', e.target.value)} />
                  </div>
                  <div className="sys87-field"><Label htmlFor="st-smtp-from-name">发件人名称</Label><Input id="st-smtp-from-name" value={settings.smtp_from_name || ''} disabled={lockedKeys.has('smtp_from_name')} onChange={(e) => setField('smtp_from_name', e.target.value)} /></div>
                  <div className="sys87-field">
                    <Label htmlFor="st-smtp-security">加密方式</Label>
                    <Select id="st-smtp-security" value={settings.smtp_security || 'starttls'} disabled={lockedKeys.has('smtp_security')} onChange={(e) => setField('smtp_security', e.target.value)}>
                      <option value="starttls">STARTTLS</option>
                      <option value="tls">SSL / TLS</option>
                      <option value="none">无加密</option>
                    </Select>
                  </div>
                  <div className="sys87-field sys87-switch sys87-full">
                    <span>开启业务提醒邮件（到期/流量不足）</span>
                    <Switch checked={isOn(settings.business_email_enabled)} onCheckedChange={(v) => setField('business_email_enabled', v ? 'true' : 'false')} />
                  </div>
                </div>
              </section>
            )}

            {section === 'telegram' && (
              <>
              <section className="sys87-panel">
                <div className="sys87-head">
                  <h2>Telegram 机器人</h2>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={Boolean(testingIntegration)}
                    onClick={() => void testIntegration('telegram', async () => {
                      const result = await apiPost<{ username?: string; sent?: boolean }>('/api/admin/settings/test-telegram', { token: settings.telegram_bot_token || '' })
                      toast.success(`${result.username ? '@' + result.username + ' ' : ''}连接正常${result.sent ? '，已发送测试消息' : '；账号未绑定，未发送消息'}`)
                    })}
                  >
                    测试连通
                  </Button>
                </div>
                <div className="sys87-fields">
                  <div className="sys87-field sys87-full">
                    <Label htmlFor="st-tg-token">Bot Token</Label>
                    <SecretInput id="st-tg-token" value={settings.telegram_bot_token || ''} disabled={lockedKeys.has('telegram_bot_token')} onChange={(e) => setField('telegram_bot_token', e.target.value)} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-tg-user">Bot Username（自动获取）</Label>
                    <Input id="st-tg-user" value={settings.telegram_bot_username || ''} disabled />
                  </div>
                  {numberField('notify_expiry_days', '到期提前提醒（天）', '3', 1, 30)}
                  {numberField('notify_traffic_percent', '流量不足阈值（%）', '20', 1, 50)}
                </div>
              </section>
              <TelegramSettingsForms settings={settings} templates={defaultTpls.telegram || []} locked={lockedKeys} onChange={setField} />
              </>
            )}

            {section === 'intervals' && (
              <section className="sys87-panel">
                <div className="sys87-head">
                  <div>
                    <h2>采集间隔与运维告警</h2>
                    <p>调整探针上报、流量统计与健康检查周期；管理告警接收人</p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={Boolean(testingIntegration) || accessFailures.includes('intervals')}
                    onClick={() => void testIntegration('ops', async () => {
                      const result = await apiPost<{ sent?: number; failed?: string[] }>('/api/admin/ops-recipients/test', {})
                      const summary = `测试告警：成功 ${result.sent ?? 0} 个`
                      if (result.failed?.length) toast.error(`${summary}，失败或未测试：${result.failed.join('；')}`)
                      else toast.success(summary)
                    })}
                  >
                    测试 Telegram 告警
                  </Button>
                </div>
                <div className="sys87-fields">
                  {numberField('monitor_probe_interval_seconds', '探针采集间隔（秒）', '60', 30, 3600)}
                  {numberField('singbox_stats_interval_minutes', '流量统计间隔（分钟）', '10', 1, 60)}
                  {numberField('singbox_reconcile_interval_minutes', '完整健康检查间隔（分钟）', '60', 10, 1440)}
                </div>
                {opsRecipients.length > 0 && (
                  <div className="sys87-rows pt-2">
                    {opsRecipients.map((rec: any) => (
                      <div key={rec.user_id}>
                        <div>
                          <strong className="text-sm">{rec.username || `账号 #${rec.user_id}`}</strong>
                          <small>{rec.tg_name ? '@' + rec.tg_name : '已绑定 Telegram'}</small>
                        </div>
                        <Switch
                          aria-label={`接收告警：${rec.username}`}
                          checked={Boolean(rec.on)}
                          disabled={Boolean(testingIntegration)}
                          onCheckedChange={(v) => void testIntegration('ops-recipient', async () => {
                            const result = await apiPut<{ on: boolean }>(`/api/admin/ops-recipients/${rec.user_id}`, { on: v })
                            setOpsRecipients(items => items.map(item => item.user_id === rec.user_id ? { ...item, on: result.on } : item))
                            toast.success('已更新告警接收人')
                          })}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {section === 'alerts' && <section className="sys87-panel">
              <div className="sys87-head"><h2>监控告警</h2><p>设置超过阈值和重复重启的预警条件。</p></div>
              <div className="sys87-fields">
                {numberField('alert_cpu_threshold', 'CPU 告警 (%)', '90', 1, 100)}
                {numberField('alert_mem_threshold', '内存告警 (%)', '90', 1, 100)}
                {numberField('alert_disk_threshold', '磁盘告警 (%)', '85', 1, 100)}
                {numberField('alert_consecutive', '连续触发次数', '2', 1, 10)}
                <div className="sys87-field sys87-switch"><Label htmlFor="st-restart">反复重启保护</Label><Switch id="st-restart" checked={isOn(settings.alert_restart_enabled ?? 'true')} onCheckedChange={(v) => setField('alert_restart_enabled', v ? 'true' : 'false')} /></div>
                {isOn(settings.alert_restart_enabled ?? 'true') && <>{numberField('alert_restart_window_min', '重启统计窗口（分钟）', '30', 5, 360)}{numberField('alert_restart_count', '重启告警次数', '5', 2, 50)}</>}
                <OpsRoutingSettings settings={settings} onChange={setField} />
                <div className="sys87-field sys87-full"><Label htmlFor="st-extra-chats">额外告警接收 Chat ID</Label><Textarea id="st-extra-chats" rows={2} value={settings.alert_ops_extra_chats || ''} onChange={(e) => setField('alert_ops_extra_chats', e.target.value)} /><small>逗号或换行分隔；机器人需在目标会话中。</small></div>
              </div>
            </section>}
            {section === 'acme' && (
              <section className="sys87-panel">
                <div className="sys87-head">
                  <h2>ACME 与 Cloudflare DNS</h2>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      apiPost('/api/admin/settings/test-cf-token', { cf_api_token: settings.cf_api_token || '' })
                        .then(() => toast.success('Cloudflare Token 验证通过'))
                        .catch((e) => toast.error(e?.message || '验证失败'))
                    }
                  >
                    校验 CF Token
                  </Button>
                </div>
                <div className="sys87-fields">
                  <div className="sys87-field">
                    <Label htmlFor="st-acme-email">ACME 注册邮箱</Label>
                    <Input id="st-acme-email" value={settings.acme_email || ''} onChange={(e) => setField('acme_email', e.target.value)} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-acme-cf">Cloudflare API Token</Label>
                    <SecretInput id="st-acme-cf" value={settings.cf_api_token || ''} onChange={(e) => setField('cf_api_token', e.target.value)} />
                  </div>
                </div>
              </section>
            )}

            {section === 'updates' && <section className="sys87-panel">
              <div className="sys87-head"><h2>版本来源</h2></div>
              <div className="sys87-fields">
                <div className="sys87-field">
                  <Label htmlFor="st-update-github-token">GitHub 更新 Token</Label>
                  <SecretInput autoComplete="new-password" id="st-update-github-token" disabled={lockedKeys.has('update_github_token')} value={settings.update_github_token || ''} onChange={e => setField('update_github_token', e.target.value)} />
                  <small>用于检查和下载版本；*** 表示已保存，清空并保存会移除令牌。</small>
                </div>
              </div>
            </section>}
            {section === 'backup' && (
              <section className="sys87-panel space-y-4">
                <div className="sys87-head">
                  <div>
                    <h2>备份与恢复</h2>
                    <p>本地快照下载与 S3 / Cloudflare R2 自动备份</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        apiDownload('/api/admin/backup', 'qingzhou-backup.db').catch((e) =>
                          toast.error(e?.message || '下载备份失败'),
                        )
                      }
                    >
                      <Download className="h-3.5 w-3.5" /> 下载本地备份
                    </Button>
                    <Button
                      size="sm"
                      onClick={() =>
                        apiPost('/api/admin/backups', {})
                          .then(() => {
                            toast.success('已发起远程备份')
                            load()
                          })
                          .catch((e) => toast.error(e?.message || '远程备份失败'))
                      }
                    >
                      立即远程备份
                    </Button>
                  </div>
                </div>
                <aside className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-xs leading-relaxed" aria-label="备份恢复指引">
                  <h3 className="text-sm font-semibold">备份恢复指引</h3>
                  <p>使用面板下载的 SQLite 一致性快照。数据库使用 WAL，不要直接拷贝正在写入的 qingzhou.db。</p>
                  {backupRecovery?.error ? <p role="alert">灾备清单不可用：{backupRecovery.error}。请检查成功归档的文件，不能按完整灾备包处理。</p>
                    : backupRecovery?.enabled ? <>
                      <p><strong>远端备份：灾备恢复包（{backupRecovery.format || 'tar.gz'}）</strong>。恢复包{backupRecovery.encrypted ? '已标记为加密' : '未额外加密'}，可能含服务配置和密钥；只存私有桶，不分享下载链接。</p>
                      {backupRecovery.sources?.length ? <ul className="list-disc space-y-1 pl-4">{backupRecovery.sources.map(source => <li key={source.path}><code className="break-all">{source.path}</code>{source.optional ? '（可选，缺失会记入清单）' : '（必需）'}</li>)}</ul> : null}
                      <p>实际范围以成功归档的 manifest.json 为准；对象存储恢复凭据应在服务器之外独立保管。</p>
                    </> : backupRecovery ? <p><strong>远端备份：仅数据库</strong>。不含环境文件、证书或节点配置；使用原 QZ_SECRET_KEY 才能读取原有加密字段。灾备包需由服务器运维配置 QZ_BACKUP_MANIFEST。</p>
                    : <p role="status">暂无法确认远端备份覆盖范围，请刷新或核对归档清单。</p>}
                  <p><strong>恢复前保护生产数据：</strong>先保留生产当前的一致性快照，在独立环境核验归档校验值、版本和回滚方案。此页只提供指引，不会执行恢复或覆盖数据库。</p>
                </aside>
                <div className="sys87-fields">
                  <div className="sys87-field">
                    <Label htmlFor="st-backup-endpoint">S3 / R2 Endpoint</Label>
                    <Input id="st-backup-endpoint" value={backupCfg.endpoint || ''} onChange={(e) => setBackupCfg((p) => ({ ...p, endpoint: e.target.value }))} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-backup-bucket">Bucket 名称</Label>
                    <Input id="st-backup-bucket" value={backupCfg.bucket || ''} onChange={(e) => setBackupCfg((p) => ({ ...p, bucket: e.target.value }))} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-backup-access">Access Key ID</Label>
                    <Input id="st-backup-access" value={backupCfg.access_key_id || ''} onChange={(e) => setBackupCfg((p) => ({ ...p, access_key_id: e.target.value }))} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-backup-secret">Secret Access Key</Label>
                    <SecretInput id="st-backup-secret" placeholder="留空保留已保存的密钥" value={backupCfg.secret_access_key || ''} onChange={(e) => setBackupCfg((p) => ({ ...p, secret_access_key: e.target.value }))} />
                  </div>
                  <div className="sys87-field sys87-switch">
                    <span>启用定时自动备份</span>
                    <Switch checked={Boolean(backupSchedule.enabled)} onCheckedChange={(v) => setBackupSchedule((p) => ({ ...p, enabled: v }))} />
                  </div>
                  <div className="sys87-field"><Label htmlFor="st-backup-region">Region</Label><Input id="st-backup-region" value={backupCfg.region || ''} placeholder="auto" onChange={e => setBackupCfg(p => ({ ...p, region: e.target.value }))} /></div>
                  <div className="sys87-field"><Label htmlFor="st-backup-prefix">对象前缀</Label><Input id="st-backup-prefix" value={backupCfg.prefix || ''} onChange={e => setBackupCfg(p => ({ ...p, prefix: e.target.value }))} /></div>
                  <div className="sys87-field sys87-switch"><Label htmlFor="st-backup-path-style">路径风格</Label><Switch id="st-backup-path-style" checked={Boolean(backupCfg.force_path_style)} onCheckedChange={v => setBackupCfg(p => ({ ...p, force_path_style: v }))} /></div>
                  <div className="sys87-field"><Label htmlFor="st-backup-cron">Cron 表达式（UTC）</Label><Input id="st-backup-cron" value={backupSchedule.cron_expr ?? '0 3 * * *'} onChange={e => setBackupSchedule(p => ({ ...p, cron_expr: e.target.value }))} /></div>
                  <div className="sys87-field"><Label htmlFor="st-backup-days">保留天数</Label><Input id="st-backup-days" type="number" min={0} max={3650} value={backupSchedule.retain_days ?? 14} onChange={e => setBackupSchedule(p => ({ ...p, retain_days: Number(e.target.value) }))} /></div>
                  <div className="sys87-field"><Label htmlFor="st-backup-count">保留份数</Label><Input id="st-backup-count" type="number" min={0} max={100} value={backupSchedule.retain_count ?? 10} onChange={e => setBackupSchedule(p => ({ ...p, retain_count: Number(e.target.value) }))} /></div>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={Boolean(testingIntegration) || accessFailures.includes('backup')}
                    onClick={() => void testIntegration('backup', async () => {
                      const result = await apiPost<{ ok: boolean; message?: string }>('/api/admin/backups/config/test', backupCfg)
                      if (!result?.ok) throw new Error(result?.message || '连接测试失败')
                      toast.success('远程存储连接正常')
                    })}
                  >
                    测试连接
                  </Button>
                  <Button size="sm" disabled={saving || accessFailures.includes('backup')} onClick={saveBackupConfig}>
                    <Save className="h-3.5 w-3.5" /> 保存备份设置
                  </Button>
                </div>
                {accessFailures.includes('backup-list') && <p role="alert">无法读取远程备份记录。</p>}
                {remoteBackups.length > 0 && (
                  <div className="sys87-rows">
                    {remoteBackups.map((bk: any) => (
                      <div key={bk.id}>
                        <div>
                          <strong className="text-sm">{bk.file_name || bk.object_key || `备份 #${bk.id}`}</strong>
                          <small>{bk.size_bytes ? fmtBytes(bk.size_bytes) : ''} · {fmtDateTime(bk.finished_at || bk.started_at)} · {bk.status}{bk.error ? ' · ' + bk.error : ''}</small>
                        </div>
                        <div className="flex gap-1">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              apiGet<{ url?: string }>(`/api/admin/backups/${encodeURIComponent(bk.id)}/download-url`)
                                .then((r) => r?.url && window.open(r.url, '_blank', 'noopener,noreferrer'))
                                .catch((e) => toast.error(e?.message || '获取下载链接失败'))
                            }
                          >
                            下载
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="删除备份"
                            onClick={() => setDeleteBackup(bk)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {section === 'tokens' && (
              <section className="sys87-panel">
                <div className="sys87-head">
                  <div>
                    <h2 className="flex items-center gap-1.5">
                      <KeyRound size={15} /> API / Remote MCP Token
                    </h2>
                    <p>用于自动化脚本或 AI 运维客户端连接管理端 API 与 /mcp</p>
                  </div>
                </div>
                <div className="sys87-input-line">
                  <Input
                    value={newTokenName}
                    onChange={(e) => setNewTokenName(e.target.value)}
                    aria-label="令牌名称" placeholder="输入 Token 名称…"
                  />
                  <label className="grid gap-1 text-xs">有效期<Select value={tokenDays} onChange={e => setTokenDays(e.target.value)}>{[7, 30, 90, 365, 0].map(days => <option key={days} value={days}>{days ? days + ' 天' : '永不过期'}</option>)}</Select></label>
                  <Button
                    size="sm"
                    disabled={!newTokenName.trim() || !tokenScopes.length || tokenBusy || accessFailures.includes('tokens')}
                    onClick={async () => {
                      if (!newTokenName.trim() || !tokenScopes.length || tokenBusy) return
                      setTokenBusy(true)
                      setCreatedToken('')
                      setMcpConfig('')
                      try {
                        const res = await apiPost<{ token?: string; mcp_config?: object }>('/api/admin/tokens', {
                          name: newTokenName.trim(), scopes: tokenScopes, expires_in: Number(tokenDays) * 86400,
                        })
                        setCreatedToken(res?.token || '')
                        setMcpConfig(res?.mcp_config ? JSON.stringify(res.mcp_config, null, 2) : '')
                        setNewTokenName('')
                        toast.success('已创建 Token，明文仅展示一次')
                        try {
                          setTokens(await apiList('/api/admin/tokens'))
                        } catch {
                          toast.error('令牌已签发，但列表刷新失败。请先保存令牌，再手动刷新列表，不要重复签发。')
                        }
                      } catch (e: any) {
                        toast.error(e?.message || '创建失败')
                      } finally { setTokenBusy(false) }
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" /> 创建
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">{TOKEN_PRESETS.map(preset => <Button key={preset.label} size="sm" variant="outline" onClick={() => setTokenScopes(preset.scopes)}>{preset.label}</Button>)}</div>
                <fieldset className="grid gap-2 sm:grid-cols-2">
                  <legend className="text-sm">权限范围</legend>
                  {TOKEN_SCOPES.map(scope => <label key={scope} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={tokenScopes.includes(scope)} onChange={e => setTokenScopes(current => e.target.checked ? [...current, scope] : current.filter(item => item !== scope))} /><code>{scope}</code>{['backup:write', 'mcp:settings'].includes(scope) && <small>高权限</small>}</label>)}
                </fieldset>
                {createdToken && (
                  <div className="sys87-code flex items-center justify-between gap-2">
                    <code className="break-all font-mono">{createdToken}</code>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        await copyText(createdToken)
                        toast.success('已复制新 Token（仅显示一次）')
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" /> 复制
                    </Button>
                  </div>
                )}
                {mcpConfig && <div className="sys87-code space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-xs">MCP 客户端配置（含令牌）</strong><Button size="sm" variant="outline" onClick={() => void copyText(mcpConfig).then(() => toast.success('已复制 MCP 配置')).catch(() => toast.error('复制失败'))}>复制配置</Button></div><pre className="overflow-auto text-xs">{mcpConfig}</pre></div>}
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm text-muted-foreground">已签发的令牌无法重新复制；遗失时请签发新令牌，更新客户端后再吊销旧令牌。</p>
                  {tokens.some(tk => (tk.scopes || []).some((scope: string) => scope.startsWith('mcp:'))) && <Button size="sm" variant="outline" onClick={() => {
                    const template = { mcpServers: { qingzhou: { type: 'http', url: window.location.origin + '/mcp', headers: { Authorization: 'Bearer <填入你已保存的令牌>' } } } }
                    void copyText(JSON.stringify(template, null, 2)).then(() => toast.success('已复制配置模板，不含令牌')).catch(() => toast.error('复制失败'))
                  }}>复制配置模板（不含令牌）</Button>}
                </div>
                {editMcp && <section aria-label="编辑 MCP 权限" className="space-y-3 rounded-md border p-3">
                  <h3 className="font-semibold">编辑 {editMcp.name} 的 MCP 权限</h3>
                  <p className="text-sm text-muted-foreground">保存后会影响所有使用此令牌的客户端，不会更换令牌，也不影响已有非 MCP 权限。</p>
                  <div className="flex flex-wrap gap-3">{TOKEN_SCOPES.filter(scope => scope.startsWith('mcp:')).map(scope => <label key={scope} className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={tokenBusy} checked={editMcp.scopes.includes(scope)} onChange={e => { const checked = e.target.checked; setEditMcp(current => current && ({ ...current, scopes: checked ? [...current.scopes, scope] : current.scopes.filter(item => item !== scope) })) }} /><code>{scope}</code>{scope === 'mcp:settings' && <small>高权限</small>}</label>)}</div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" disabled={tokenBusy} onClick={() => setEditMcp(null)}>取消编辑</Button>
                    <Button size="sm" disabled={tokenBusy || !editMcp.scopes.length} onClick={async () => {
                      setTokenBusy(true)
                      try {
                        const result = await apiPut<{ id: number; scopes: string[] }>(`/api/admin/tokens/${editMcp.id}/mcp-scopes`, { scopes: editMcp.scopes, expected_mcp_scopes: editMcp.expected })
                        setTokens(items => items.map(item => item.id === result.id ? { ...item, scopes: result.scopes } : item))
                        setEditMcp(null)
                        toast.success('MCP 权限已更新')
                      } catch (error) {
                        toast.error(error instanceof Error ? error.message : '更新 MCP 权限失败')
                      } finally {
                        setTokenBusy(false)
                      }
                    }}>保存权限</Button>
                  </div>
                </section>}
                {tokens.length === 0 && !accessFailures.includes('tokens') ? (
                  <EmptyState title="暂无已签发的 API Token" />
                ) : (
                  <div className="sys87-rows">
                    {tokens.map((tk) => {
                      const mcpScopes: string[] = (tk.scopes || []).filter((scope: string) => scope.startsWith('mcp:'))
                      const canEditMcp = !tk.revoked_at && (!tk.expires_at || tk.expires_at * 1000 > Date.now()) && mcpScopes.length > 0
                      return (
                        <div key={tk.id}>
                          <div>
                            <strong className="text-sm">{tk.name}</strong>
                            <small>
                              {tk.prefix ? `${tk.prefix}•••• · ` : ''}创建于 {fmtDateTime(tk.created_at)} · {tk.revoked_at ? '已吊销' : tk.expires_at ? '到期 ' + fmtDateTime(tk.expires_at) : '长期有效'}
                              <br />{(tk.scopes || []).join('、')}
                            </small>
                          </div>
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            {canEditMcp && <Button size="sm" variant="outline" disabled={tokenBusy} onClick={() => setEditMcp({ id: tk.id, name: tk.name, scopes: mcpScopes, expected: mcpScopes })}>编辑 MCP 权限</Button>}
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`吊销 ${tk.name}`}
                              disabled={tokenBusy || Boolean(tk.revoked_at)}
                              onClick={() => setRevokeToken({ id: tk.id, name: tk.name })}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                            </Button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
                <StaffAccess />
                <section className="space-y-2" aria-label="管理与 MCP 操作审计">
                  <p className="text-xs text-muted-foreground">管理写入与 MCP 调用共用记录开关和保留期限。启用后，清空操作本身会保留一条记录。</p>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold">近期管理与 MCP 操作</h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 text-xs">
                        <Switch
                          checked={settings.mcp_audit_enabled == null || settings.mcp_audit_enabled === '' || isOn(settings.mcp_audit_enabled)}
                          onCheckedChange={async (v) => {
                            try {
                              const payload: Record<string, string> = { mcp_audit_enabled: v ? 'true' : 'false' }
                              if (original._settings_version != null && String(original._settings_version) !== '') {
                                payload._settings_version = String(original._settings_version)
                              }
                              const saved = await apiPut<Record<string, any>>('/api/admin/settings', payload)
                              if (saved && typeof saved === 'object') { setSettings(saved); setOriginal(saved) }
                              toast.success(v ? '已开启管理与 MCP 审计日志' : '已关闭管理与 MCP 审计日志')
                            } catch (e: any) { toast.error(e?.message || '更新日志开关失败') }
                          }}
                          aria-label="记录管理与 MCP 审计日志"
                        />
                        <span>记录日志</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-xs">
                        <span>保留天数</span>
                        <Input
                          type="number"
                          min={0}
                          max={3650}
                          className="h-7 w-20 text-xs"
                          value={settings.mcp_audit_retention_days ?? '30'}
                          onChange={(e) => setField('mcp_audit_retention_days', e.target.value)}
                          onBlur={async (e) => {
                            const raw = e.target.value.trim()
                            if (raw === String(original.mcp_audit_retention_days ?? '30')) return
                            try {
                              const payload: Record<string, string> = { mcp_audit_retention_days: raw || '0' }
                              if (original._settings_version != null && String(original._settings_version) !== '') {
                                payload._settings_version = String(original._settings_version)
                              }
                              const saved = await apiPut<Record<string, any>>('/api/admin/settings', payload)
                              if (saved && typeof saved === 'object') { setSettings(saved); setOriginal(saved) }
                              toast.success('审计日志保留时长已保存')
                            } catch (err: any) { toast.error(err?.message || '保存保留天数失败') }
                          }}
                        />
                      </label>
                      <Button variant="outline" size="sm" disabled={auditClearing || auditLoading || auditError || auditTotal === 0} onClick={() => setClearAuditOpen(true)}>
                        <Trash2 className="h-3.5 w-3.5" /> 清空日志
                      </Button>
                      <Button type="button" variant="outline" size="sm" disabled={auditLoading || auditClearing} onClick={() => setAuditRefresh(n => n + 1)}><RefreshCw className="size-4" />刷新日志</Button>
                    </div>
                  </div>
                  {auditLoading ? <p role="status">{auditClearing ? '正在清空管理与 MCP 审计日志…' : '正在读取管理与 MCP 审计记录…'}</p> : auditError ? <p role="alert">无法读取管理与 MCP 审计记录。</p> : auditItems.length ? (
                    <ul className="space-y-2 text-xs">{auditItems.map(item => <li key={item.id} className="space-y-1 rounded-md border p-2 [overflow-wrap:anywhere]">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <code>{item.tool_name}</code>
                        <span>{item.status || '未记录状态'}</span>
                        {item.actor_id && <span>操作人 {item.actor_role} ID {item.actor_id}</span>}
                        {item.target_id && <span>对象 ID {item.target_id}</span>}
                        {item.http_status && <span>HTTP {item.http_status}</span>}
                        {item.auth_kind !== 'jwt' && <span>令牌：{item.token_name || (item.token_id ? '#' + item.token_id : '未记录')}</span>}
                        {typeof item.duration_ms === 'number' && <span>耗时：{item.duration_ms} ms</span>}
                        <span>{fmtDateTime(item.created_at)}</span>
                      </div>
                      {item.args_summary && <p>参数摘要：{item.args_summary}</p>}
                      {item.error_msg && <p>错误：{item.error_msg}</p>}
                    </li>)}</ul>
                  ) : <EmptyState title="暂无近期管理与 MCP 操作" />}
                  {!auditError && auditTotal > 0 && <div className="flex flex-wrap items-center justify-end gap-2">
                    <span>第 {auditPage + 1} / {Math.ceil(auditTotal / auditPageSize)} 页，共 {auditTotal} 条</span>
                    <Button type="button" variant="outline" size="sm" disabled={auditClearing || auditLoading || auditPage === 0} onClick={() => setAuditPage(n => n - 1)}>上一页</Button>
                    <Button type="button" variant="outline" size="sm" disabled={auditClearing || auditLoading || (auditPage + 1) * auditPageSize >= auditTotal} onClick={() => setAuditPage(n => n + 1)}>下一页</Button>
                  </div>}
                </section>
              </section>
            )}

            {section !== 'tokens' && section !== 'appearance' && section !== 'backup' && section !== 'oauth' && (
              <div className="sys87-save">
                <span role="status">{changed.length ? changed.length + ' 项修改未保存' : '无未保存修改'}</span>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" disabled={saving || !changed.length} onClick={() => setSettings(original)}>放弃修改</Button>
                  <Button size="sm" disabled={saving || loading || settingsLoadError || !changed.length} onClick={saveSettings}>
                    <Save className="h-3.5 w-3.5" /> {saving ? '保存中…' : '保存设置'}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>


      <ConfirmDialog open={clearAuditOpen} onOpenChange={(open) => { if (!open && !auditClearing) setClearAuditOpen(false) }} title="清空全部管理与 MCP 审计日志？" description="清空后历史管理与 MCP 调用记录将无法恢复。" confirmText="确认清空" destructive loading={auditClearing} onConfirm={async () => {
        if (auditClearing) return
        auditRequest.current?.abort()
        // Keep the status visible until the replacement read finishes. An
        // aborted refresh already cleared the old rows, not the server log.
        setAuditLoading(true)
        setAuditClearing(true)
        try {
          await apiDelete('/api/admin/mcp/audit-logs')
          setAuditItems([])
          setAuditTotal(0)
          setAuditPage(0)
          setAuditRefresh(n => n + 1)
          setClearAuditOpen(false)
          toast.success('管理与 MCP 审计日志已清空')
        } catch (e: any) { toast.error(e?.message || '清空失败') }
        finally { setAuditClearing(false) }
      }} />

      <ConfirmDialog open={Boolean(revokeToken)} onOpenChange={open => { if (!open && !tokenBusy) setRevokeToken(null) }} title={`吊销 ${revokeToken?.name || ''}？`} description="该令牌将立即失效，依赖它的客户端需要新令牌。" confirmText="确认吊销" destructive loading={tokenBusy} onConfirm={async () => {
        if (!revokeToken || tokenBusy) return
        setTokenBusy(true)
        try {
          await apiDelete(`/api/admin/tokens/${revokeToken.id}`)
          setTokens(items => items.map(item => item.id === revokeToken.id ? { ...item, revoked_at: Math.floor(Date.now() / 1000) } : item))
          setCreatedToken('')
          setMcpConfig('')
          setRevokeToken(null)
          toast.success('已吊销 Token')
        } catch (e: any) { toast.error(e?.message || '吊销失败') }
        finally { setTokenBusy(false) }
      }} />
      <ConfirmDialog open={Boolean(deleteBackup)} onOpenChange={open => { if (!open && !saving) setDeleteBackup(null) }} title={`删除远程备份 ${deleteBackup?.file_name || deleteBackup?.id || ''}？`} description="删除后将无法从此记录下载备份。" confirmText="确认删除" destructive loading={saving} onConfirm={async () => {
        if (!deleteBackup || saving) return
        setSaving(true)
        try {
          await apiDelete(`/api/admin/backups/${encodeURIComponent(deleteBackup.id)}`)
          setRemoteBackups(items => items.filter(item => item.id !== deleteBackup.id))
          setDeleteBackup(null)
          toast.success('已删除远程备份')
        } catch (e: any) { toast.error(e?.message || '删除备份失败') }
        finally { setSaving(false) }
      }} />
    </div>
  )
}
