/**
 * [INPUT]: depends on react, react-router-dom, @heroui/react Button/Input/SearchField/Spinner, AdminOnboardingCard, settings subsections, ConfirmModal, apiGet/apiList/apiPut, useConfigStore
 * [OUTPUT]: exports AdminSettingsView sectioned system configuration workspace with search navigation & dirty tracking
 * [POS]: admin route /admin/settings
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Button, Input, SearchField, Spinner } from '@heroui/react'
import { Save } from 'lucide-react'
import { apiGet, apiList, apiPut } from '@/api/client'
import { ConfirmModal } from '@/components/ConfirmModal'
import { AdminOnboardingCard } from '@/components/admin/AdminOnboardingCard'
import { appToast } from '@/components/ui/ToastProvider'
import { useConfigStore } from '@/stores/config'
import { BackupSection } from './settings/SettingsBackupSection'
import {
  AccessSection,
  BasicSection,
  HelpAndRefundSection,
  HomeSection,
  OAuth2Section,
} from './settings/SettingsGeneralSections'
import { CertSection, RuntimeSection, SecuritySection, TemplateSection, UpdateTokenSection } from './settings/SettingsInfraSections'
import {
  MonitorAlertsSection,
  SmtpSection,
  TelegramSection,
  type TelegramCustomCmd,
} from './settings/SettingsNotifySections'

interface SettingsSectionDef {
  id: string
  label: string
  note: string
  keywords: string
}

const SETTINGS_GROUPS: { label: string; sections: SettingsSectionDef[] }[] = [
  {
    label: '通用设置',
    sections: [
      { id: 'settings-oauth', label: 'OAuth2 / OIDC', note: '认证中心登录', keywords: 'OAuth2 OIDC auth2 Client ID Secret SSO' },
      { id: 'settings-basic', label: '基本设置', note: '品牌与注册', keywords: '站点名称 图标 描述 注册 邮箱 积分 流量' },
      { id: 'settings-access', label: '访问地址', note: '面板与节点', keywords: '域名 public base 节点 IP sing-box 安装' },
      { id: 'settings-home', label: '首页设置', note: '入口展示', keywords: '首页 监控 自定义 URL 健康' },
      { id: 'settings-help', label: '帮助中心', note: '内置或外部', keywords: '帮助 文档 内置 外部 URL' },
    ],
  },
  {
    label: '用户与计费',
    sections: [{ id: 'settings-refund', label: '退款策略', note: '比例与手续费', keywords: '退款 比例 手续费 流量 时间' }],
  },
  {
    label: '通知与告警',
    sections: [
      { id: 'settings-smtp', label: 'SMTP 邮件', note: '验证与找回', keywords: '邮件 SMTP 密码 找回 验证' },
      { id: 'settings-telegram', label: 'Telegram', note: '机器人与模板', keywords: 'Telegram Bot Token 提醒 接收人 模板 指令' },
      { id: 'settings-monitor', label: '监控告警', note: '阈值与通知', keywords: 'CPU 内存 磁盘 离线 连续 阈值' },
    ],
  },
  {
    label: '节点与安全',
    sections: [
      { id: 'settings-cert', label: '证书 / ACME', note: 'Cloudflare DNS', keywords: '证书 ACME Cloudflare Token' },
      { id: 'settings-security', label: '出口安全', note: '内网访问防护', keywords: '安全 内网 元数据 阻断' },
      { id: 'settings-template', label: '订阅模板', note: 'Clash / sing-box', keywords: '订阅 模板 Clash YAML sing-box JSON Header' },
      { id: 'settings-runtime', label: '采集与同步', note: '频率与重建', keywords: '探针 采集 统计 健康检查 间隔 重建' },
    ],
  },
  {
    label: '系统维护',
    sections: [
      { id: 'settings-onboarding', label: '部署检查清单', note: '引导状态', keywords: '部署 检查 清单 引导 onboarding' },
      { id: 'settings-update', label: '在线更新', note: 'GitHub 令牌', keywords: '更新 GitHub Token 限额' },
      { id: 'settings-backup', label: '数据备份', note: '快照与 R2', keywords: '备份 数据库 SQLite R2 S3 对象存储 定时' },
    ],
  },
]

const ALL_SECTIONS = SETTINGS_GROUPS.flatMap((g) => g.sections)

const DEFAULT_NUMS = {
  emailVerify: true,
  pointsRate: 10,
  signupBonus: 0,
  defaultTraffic: 0,
  defaultExpiry: 0,
  freeGroupId: null as number | null,
  credsResetEnabled: false,
  blockPrivate: true,
  alertCpu: 90,
  alertMem: 90,
  alertDisk: 85,
  alertStreak: 2,
  probeIntervalSeconds: 60,
  statsIntervalMinutes: 10,
  reconcileIntervalMinutes: 60,
  refundMode: 'prorated',
  refundBasis: 'min',
  refundFee: 0,
  notifyExpiryDays: 3,
  notifyTrafficPct: 20,
  restartAlertOn: true,
  restartWindowMin: 30,
  restartCount: 5,
}

export function AdminSettingsView() {
  const fetchConfig = useConfigStore((s) => s.fetchConfig)
  const [searchParams, setSearchParams] = useSearchParams()

  const qSec = searchParams.get('section') || 'basic'
  const activeId = ALL_SECTIONS.some((s) => s.id === `settings-${qSec}`) ? `settings-${qSec}` : 'settings-basic'

  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [saving, setSaving] = useState(false)

  const [form, setForm] = useState<Record<string, any>>({})
  const [nums, setNums] = useState(DEFAULT_NUMS)
  const [customCmds, setCustomCmds] = useState<TelegramCustomCmd[]>([])
  const [savedSnap, setSavedSnap] = useState('')

  const [groupOptions, setGroupOptions] = useState<{ label: string; value: number }[]>([])
  const [tgTplMeta, setTgTplMeta] = useState<any[]>([])
  const [opsCandidates, setOpsCandidates] = useState<any[]>([])
  const [opsEffective, setOpsEffective] = useState(0)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [savedBackup, setSavedBackup] = useState<{ form: any; nums: any; cmds: TelegramCustomCmd[] } | null>(null)

  const reloadOps = useCallback(async () => {
    try {
      const ops = await apiGet<any>('/api/admin/ops-recipients')
      setOpsCandidates(ops?.candidates || [])
      setOpsEffective(ops?.effective || 0)
    } catch {}
  }, [])

  const loadSettings = useCallback(async () => {
    setLoading(true)
    setLoaded(false)
    setLoadError('')
    try {
      const data = await apiGet<Record<string, string>>('/api/admin/settings')
      if (!data || !Object.keys(data).length) throw new Error('配置快照为空')
      const [groups, defaults, ops] = await Promise.all([
        apiList<any>('/api/admin/node-groups').catch(() => []),
        apiGet<any>('/api/admin/settings/default-templates').catch(() => null),
        apiGet<any>('/api/admin/ops-recipients').catch(() => null),
      ])
      setGroupOptions((groups || []).map((g: any) => ({ label: g.name, value: g.id })))
      const tpls = Array.isArray(defaults?.telegram) ? defaults.telegram : []
      setTgTplMeta(tpls)
      setOpsCandidates(ops?.candidates || [])
      setOpsEffective(ops?.effective || 0)

      const nextForm: Record<string, any> = {
        ...data,
        node_host_override: data.node_host_override ?? '',
        brand_icon_data_uri: data.brand_icon_data_uri ?? '',
        sub_custom_headers: data.sub_custom_headers ?? '',
        help_docs_mode: data.help_docs_mode === 'external' ? 'external' : 'builtin',
        help_docs_url: data.help_docs_url ?? '',
        homepage_machine_health: data.homepage_machine_health === 'true' ? 'true' : 'false',
        alert_ops_extra_chats: data.alert_ops_extra_chats ?? ops?.extra_chats ?? '',
        telegram_bot_token: data.telegram_bot_token ?? '',
        telegram_bot_username: data.telegram_bot_username ?? '',
      }
      tpls.forEach((t: any) => {
        nextForm[`tg_tpl_${t.key}`] = nextForm[`tg_tpl_${t.key}`] ?? ''
      })

      const nextNums = {
        emailVerify: data.email_verify_required === 'true',
        pointsRate: parseInt(data.points_per_cny) || 10,
        signupBonus: parseInt(data.signup_bonus_points) || 0,
        defaultTraffic: (parseInt(data.default_traffic) || 0) / (1024 * 1024 * 1024),
        defaultExpiry: parseInt(data.default_expiry_days) || 0,
        freeGroupId: parseInt(data.free_group_id) || null,
        credsResetEnabled: data.node_creds_reset_enabled === 'true',
        blockPrivate: data.sb_block_private !== '0',
        alertCpu: parseInt(data.alert_cpu_threshold) || 90,
        alertMem: parseInt(data.alert_mem_threshold) || 90,
        alertDisk: parseInt(data.alert_disk_threshold) || 85,
        alertStreak: parseInt(data.alert_consecutive) || 2,
        probeIntervalSeconds: parseInt(data.monitor_probe_interval_seconds) || 60,
        statsIntervalMinutes: parseInt(data.singbox_stats_interval_minutes) || 10,
        reconcileIntervalMinutes: parseInt(data.singbox_reconcile_interval_minutes) || 60,
        refundMode: data.refund_mode === 'full' ? 'full' : 'prorated',
        refundBasis: ['traffic', 'time', 'min'].includes(data.refund_basis) ? data.refund_basis : 'min',
        refundFee: parseFloat(data.refund_fee_percent) || 0,
        notifyExpiryDays: parseInt(data.notify_expiry_days) || 3,
        notifyTrafficPct: parseInt(data.notify_traffic_percent) || 20,
        restartAlertOn: data.alert_restart_enabled !== 'false',
        restartWindowMin: parseInt(data.alert_restart_window_min) || 30,
        restartCount: parseInt(data.alert_restart_count) || 5,
      }

      let nextCmds: TelegramCustomCmd[] = []
      try {
        const raw = JSON.parse(data.telegram_custom_commands || '[]')
        if (Array.isArray(raw)) {
          nextCmds = raw.slice(0, 20).map((it: any, i: number) => ({
            id: i + 1,
            command: String(it?.command || ''),
            description: String(it?.description || ''),
            response: String(it?.response || ''),
          }))
        }
      } catch {}

      setForm(nextForm)
      setNums(nextNums)
      setCustomCmds(nextCmds)
      const snap = JSON.stringify({
        form: nextForm,
        nums: nextNums,
        cmds: nextCmds.map(({ command, description, response }) => ({ command, description, response })),
      })
      setSavedSnap(snap)
      setSavedBackup({ form: nextForm, nums: nextNums, cmds: nextCmds })
      setLoaded(true)
    } catch (e: any) {
      setLoadError(e?.message || '读取系统配置失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadSettings()
  }, [loadSettings])

  const currentSnap = useMemo(
    () =>
      loaded
        ? JSON.stringify({
            form,
            nums,
            cmds: customCmds.map(({ command, description, response }) => ({ command, description, response })),
          })
        : '',
    [loaded, form, nums, customCmds],
  )
  const hasDirty = loaded && savedSnap !== '' && currentSnap !== savedSnap

  const envLocked = useCallback(
    (k: string) => String(form._env_keys || '').split(',').includes(k),
    [form._env_keys],
  )

  const filteredSections = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return ALL_SECTIONS
    return ALL_SECTIONS.filter((s) => `${s.label} ${s.note} ${s.keywords}`.toLowerCase().includes(q))
  }, [search])

  function selectSection(id: string, clearSearch = false) {
    if (clearSearch) setSearch('')
    setSearchParams({ section: id.replace(/^settings-/, '') })
  }

  async function handleSave() {
    if (!loaded) return
    if (nums.reconcileIntervalMinutes < nums.statsIntervalMinutes) {
      appToast.error('完整健康检查间隔不能小于流量统计间隔')
      return
    }
    if (form.help_docs_mode === 'external') {
      try {
        const u = new URL(String(form.help_docs_url || '').trim())
        if (!['http:', 'https:'].includes(u.protocol)) throw new Error()
      } catch {
        appToast.error('外部文档 URL 必须是完整的 http:// 或 https://')
        return
      }
    }
    const cleanCmds = customCmds
      .map((c) => ({
        command: c.command.trim().replace(/^\//, '').toLowerCase(),
        description: c.description.trim(),
        response: c.response.trim(),
      }))
      .filter((c) => c.command || c.description || c.response)

    setSaving(true)
    try {
      const body: Record<string, any> = {
        ...form,
        email_verify_required: nums.emailVerify ? 'true' : 'false',
        points_per_cny: String(nums.pointsRate),
        signup_bonus_points: String(nums.signupBonus),
        default_traffic: String(Math.round(nums.defaultTraffic * 1024 * 1024 * 1024)),
        default_expiry_days: String(nums.defaultExpiry),
        free_group_id: nums.freeGroupId ? String(nums.freeGroupId) : '',
        node_creds_reset_enabled: nums.credsResetEnabled ? 'true' : 'false',
        sb_block_private: nums.blockPrivate ? '1' : '0',
        alert_cpu_threshold: String(nums.alertCpu),
        alert_mem_threshold: String(nums.alertMem),
        alert_disk_threshold: String(nums.alertDisk),
        alert_consecutive: String(nums.alertStreak),
        monitor_probe_interval_seconds: String(nums.probeIntervalSeconds),
        singbox_stats_interval_minutes: String(nums.statsIntervalMinutes),
        singbox_reconcile_interval_minutes: String(nums.reconcileIntervalMinutes),
        refund_mode: nums.refundMode,
        refund_basis: nums.refundBasis,
        refund_fee_percent: String(nums.refundFee),
        notify_expiry_days: String(nums.notifyExpiryDays),
        notify_traffic_percent: String(nums.notifyTrafficPct),
        alert_restart_enabled: nums.restartAlertOn ? 'true' : 'false',
        alert_restart_window_min: String(nums.restartWindowMin),
        alert_restart_count: String(nums.restartCount),
        telegram_custom_commands: JSON.stringify(cleanCmds),
      }
      await apiPut('/api/admin/settings', body)
      await fetchConfig()
      await reloadOps()
      setSavedSnap(currentSnap)
      setSavedBackup({ form, nums, cmds: customCmds })
      appToast.success('系统设置已保存')
    } catch (e: any) {
      appToast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">系统设置</h2>
          <p className="mt-0.5 text-xs text-muted">按分区管理系统品牌、认证、邮件、Telegram Bot、节点安全与远端备份。</p>
        </div>
        <SearchField aria-label="搜索系统设置" value={search} onChange={setSearch} className="w-72">
          <Input placeholder="搜索设置，例如 Telegram / 证书 / 备份..." />
        </SearchField>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[230px_1fr]">
        <aside className="space-y-3 rounded-[20px] border border-border bg-surface p-3 shadow-surface lg:sticky lg:top-20 lg:h-fit">
          {search.trim() ? (
            <div className="space-y-1">
              <div className="px-2 text-[10.5px] font-semibold text-muted uppercase">搜索结果</div>
              {filteredSections.length ? (
                filteredSections.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => selectSection(s.id, true)}
                    className={`flex w-full cursor-pointer flex-col rounded-xl px-2.5 py-2 text-left transition-colors ${
                      activeId === s.id ? 'bg-accent-soft text-accent-soft-foreground' : 'hover:bg-surface-secondary'
                    }`}
                  >
                    <span className="text-xs font-semibold text-foreground">{s.label}</span>
                    <span className="text-[10.5px] text-muted">{s.note}</span>
                  </button>
                ))
              ) : (
                <div className="px-2 py-4 text-xs text-muted">无匹配分区</div>
              )}
            </div>
          ) : (
            SETTINGS_GROUPS.map((g) => (
              <div key={g.label} className="space-y-1">
                <div className="px-2 text-[10.5px] font-semibold text-muted uppercase">{g.label}</div>
                {g.sections.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => selectSection(s.id)}
                    className={`flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors ${
                      activeId === s.id
                        ? 'bg-accent-soft font-semibold text-accent-soft-foreground'
                        : 'text-muted hover:bg-surface-secondary hover:text-foreground'
                    }`}
                  >
                    <span>{s.label}</span>
                    <span className="text-[10px] opacity-75">{s.note}</span>
                  </button>
                ))}
              </div>
            ))
          )}
        </aside>

        <div className="min-w-0 space-y-4">
          {loadError ? (
            <div className="flex items-center justify-between rounded-2xl border border-danger/35 bg-danger/10 px-4 py-3 text-xs text-danger">
              <span>{loadError}（为保护原配置，“保存设置”已禁用）</span>
              <Button size="sm" variant="outline" onPress={() => void loadSettings()}>
                重新读取
              </Button>
            </div>
          ) : null}

          {loading && !loaded ? (
            <div className="flex justify-center py-14">
              <Spinner />
            </div>
          ) : (
            <>
              {activeId === 'settings-oauth' ? <OAuth2Section /> : null}
              {activeId === 'settings-basic' ? (
                <BasicSection
                  form={form}
                  setFormField={(k, v) => setForm((f) => ({ ...f, [k]: v }))}
                  nums={nums}
                  setNumField={(k, v) => setNums((n) => ({ ...n, [k]: v }))}
                  groupOptions={groupOptions}
                />
              ) : null}
              {activeId === 'settings-access' ? (
                <AccessSection
                  form={form}
                  setFormField={(k, v) => setForm((f) => ({ ...f, [k]: v }))}
                  envLocked={envLocked}
                />
              ) : null}
              {activeId === 'settings-home' ? (
                <HomeSection form={form} setFormField={(k, v) => setForm((f) => ({ ...f, [k]: v }))} />
              ) : null}
              {activeId === 'settings-help' || activeId === 'settings-refund' ? (
                <HelpAndRefundSection
                  sectionId={activeId}
                  form={form}
                  setFormField={(k, v) => setForm((f) => ({ ...f, [k]: v }))}
                  nums={nums}
                  setNumField={(k, v) => setNums((n) => ({ ...n, [k]: v }))}
                />
              ) : null}
              {activeId === 'settings-smtp' ? (
                <SmtpSection form={form} setFormField={(k, v) => setForm((f) => ({ ...f, [k]: v }))} />
              ) : null}
              {activeId === 'settings-telegram' ? (
                <TelegramSection
                  form={form}
                  setFormField={(k, v) => setForm((f) => ({ ...f, [k]: v }))}
                  nums={nums}
                  setNumField={(k, v) => setNums((n) => ({ ...n, [k]: v }))}
                  customCmds={customCmds}
                  setCustomCmds={setCustomCmds}
                  opsCandidates={opsCandidates}
                  opsEffective={opsEffective}
                  reloadOps={reloadOps}
                  tgTplMeta={tgTplMeta}
                  envLocked={envLocked}
                />
              ) : null}
              {activeId === 'settings-monitor' ? (
                <MonitorAlertsSection nums={nums} setNumField={(k, v) => setNums((n) => ({ ...n, [k]: v }))} />
              ) : null}
              {activeId === 'settings-cert' ? (
                <CertSection form={form} setFormField={(k, v) => setForm((f) => ({ ...f, [k]: v }))} />
              ) : null}
              {activeId === 'settings-security' ? (
                <SecuritySection nums={nums} setNumField={(k, v) => setNums((n) => ({ ...n, [k]: v }))} />
              ) : null}
              {activeId === 'settings-template' ? (
                <TemplateSection form={form} setFormField={(k, v) => setForm((f) => ({ ...f, [k]: v }))} />
              ) : null}
              {activeId === 'settings-runtime' ? (
                <RuntimeSection
                  nums={nums}
                  setNumField={(k, v) => setNums((n) => ({ ...n, [k]: v }))}
                  envLocked={envLocked}
                />
              ) : null}
              {activeId === 'settings-onboarding' ? <AdminOnboardingCard /> : null}
              {activeId === 'settings-update' ? (
                <UpdateTokenSection
                  form={form}
                  setFormField={(k, v) => setForm((f) => ({ ...f, [k]: v }))}
                  envLocked={envLocked}
                />
              ) : null}
              {activeId === 'settings-backup' ? <BackupSection /> : null}
            </>
          )}

          {hasDirty || saving ? (
            <div className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/40 bg-overlay/95 px-4 py-3 text-xs shadow-overlay backdrop-blur-xl">
              <span className="font-semibold text-foreground">
                {saving ? '正在保存系统设置…' : '当前有未保存的设置更改'}
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" isDisabled={saving} onPress={() => setDiscardOpen(true)}>
                  放弃更改
                </Button>
                <Button size="sm" variant="primary" isPending={saving} onPress={() => void handleSave()}>
                  <Save className="h-3.5 w-3.5" />
                  保存设置
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <ConfirmModal
        open={discardOpen}
        onOpenChange={setDiscardOpen}
        title="放弃未保存的更改？"
        description="将恢复为上次保存的设置状态。"
        confirmText="放弃更改"
        tone="warning"
        onConfirm={() => {
          if (savedBackup) {
            setForm(savedBackup.form)
            setNums(savedBackup.nums)
            setCustomCmds(savedBackup.cmds)
          }
          setDiscardOpen(false)
          appToast.success('已恢复上次保存状态')
        }}
      />
    </div>
  )
}
