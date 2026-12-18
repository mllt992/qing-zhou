import React, { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
  Check,
  Copy,
  Download,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Upload,
} from 'lucide-react'
import { apiDelete, apiDownload, apiGet, apiList, apiPost, apiPut } from '@/api'
import { copyText } from '@/utils/clipboard'
import { formatDateTime } from '@/utils/format'
import { useConfig } from '@/contexts/ConfigContext'
import {
  DEFAULT_SITE_THEME,
  SITE_BASES,
  useTheme,
  validateSiteTheme,
  type SiteThemeBase,
} from '@/contexts/ThemeContext'
import { useToast } from '@/contexts/ToastContext'
import { BrandMark } from '@/components/shared/BrandMark'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input, SecretInput } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { EmptyState, LoadingState } from '@/components/shared/EmptyState'
import { cn } from '@/lib/utils'

type SectionKey =
  | 'site'
  | 'homepage'
  | 'appearance'
  | 'oauth'
  | 'smtp'
  | 'telegram'
  | 'acme'
  | 'backup'
  | 'tokens'

interface SettingGroup {
  title: string
  items: { key: SectionKey; label: string }[]
}

const SETTING_GROUPS: SettingGroup[] = [
  {
    title: '通用设置',
    items: [
      { key: 'site', label: '站点与注册' },
      { key: 'homepage', label: '首页设置' },
      { key: 'appearance', label: '外观主题' },
    ],
  },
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
      { key: 'acme', label: 'ACME 与 DNS' },
      { key: 'backup', label: '备份与恢复' },
      { key: 'tokens', label: 'API / MCP Token' },
    ],
  },
]

export function AdminSettings() {
  const location = useLocation()
  const toast = useToast()
  const { fetchConfig } = useConfig()
  const {
    siteTheme,
    trialSiteTheme,
    hasSiteRollback,
    applySiteTheme,
    startTrialSiteTheme,
    stopTrialSiteTheme,
    rollbackSiteTheme,
    resetSiteTheme,
  } = useTheme()

  const initialSection: SectionKey = location.pathname.includes('api-tokens') ? 'tokens' : 'site'
  const [section, setSection] = useState<SectionKey>(initialSection)
  const [search, setSearch] = useState('')
  const [settings, setSettings] = useState<Record<string, any>>({})
  const [tokens, setTokens] = useState<any[]>([])
  const [newTokenName, setNewTokenName] = useState('')
  const [createdToken, setCreatedToken] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  // 站点主题包 JSON 导入
  const [themeJsonText, setThemeJsonText] = useState('')
  const [confirmThemeApply, setConfirmThemeApply] = useState<any>(null)
  const iconFileRef = useRef<HTMLInputElement>(null)

  const load = async () => {
    setLoading(true)
    const [sRes, tRes] = await Promise.allSettled([
      apiGet<Record<string, any>>('/api/admin/settings'),
      apiList<any>('/api/admin/tokens'),
    ])
    if (sRes.status === 'fulfilled' && sRes.value) setSettings(sRes.value)
    if (tRes.status === 'fulfilled') setTokens(tRes.value)
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [])

  const setField = (key: string, val: any) => {
    setSettings((prev) => ({ ...prev, [key]: val }))
  }

  const saveSettings = async () => {
    setSaving(true)
    try {
      await apiPut('/api/admin/settings', settings)
      await fetchConfig()
      toast.success('系统设置已保存')
    } catch (e: any) {
      toast.error(e?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  const handleIconUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 256 * 1024) {
      toast.error('图标文件不能超过 256 KB')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setField('brand_icon_data_uri', reader.result)
      }
    }
    reader.readAsDataURL(file)
  }

  const parseThemePackage = () => {
    try {
      if (themeJsonText.length > 16 * 1024) {
        throw new Error('主题配置不能超过 16 KB')
      }
      const parsed = JSON.parse(themeJsonText)
      return validateSiteTheme(parsed)
    } catch (e: any) {
      toast.error(e?.message || '主题 JSON 格式校验失败')
      return null
    }
  }

  const createToken = async () => {
    if (!newTokenName.trim()) {
      toast.error('请输入 Token 名称')
      return
    }
    try {
      const res = await apiPost<{ token?: string }>('/api/admin/tokens', {
        name: newTokenName.trim(),
      })
      setCreatedToken(res?.token || '')
      setNewTokenName('')
      toast.success('API / MCP Token 已创建')
      load()
    } catch (e: any) {
      toast.error(e?.message || '创建失败')
    }
  }

  if (loading && Object.keys(settings).length === 0) return <LoadingState text="加载系统设置…" />

  const q = search.trim().toLowerCase()

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">系统管理</h1>
          <p className="text-xs text-muted-foreground">
            管理站点资料、首页开关、外观主题、外部集成与 API / MCP 凭据
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button>
      </div>

      <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-[210px_minmax(0,1fr)]">
        {/* 左侧分类目录：所有分组默认展开且不可折叠，浅底高亮当前项（设计规范 §2 & §4） */}
        <aside className="space-y-3 border-b border-border pb-4 md:border-r md:border-b-0 md:pr-4 md:pb-0">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="筛选设置项…"
              aria-label="筛选设置分类"
              className="h-8 pl-8 text-xs"
            />
          </div>

          <div className="space-y-3">
            {SETTING_GROUPS.map((group) => {
              const visibleItems = q
                ? group.items.filter(
                    (i) =>
                      i.label.toLowerCase().includes(q) || group.title.toLowerCase().includes(q),
                  )
                : group.items
              if (visibleItems.length === 0) return null
              return (
                <div key={group.title} className="space-y-1">
                  <h2 className="rounded-md bg-muted/80 px-2.5 py-1.5 text-xs font-semibold text-foreground">
                    {group.title}
                  </h2>
                  <div className="space-y-0.5 pl-1">
                    {visibleItems.map((item) => {
                      const active = section === item.key
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => setSection(item.key)}
                          aria-current={active ? 'page' : undefined}
                          className={cn(
                            'flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                            active
                              ? 'border-l-2 border-primary bg-accent font-semibold text-foreground'
                              : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                          )}
                        >
                          {item.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        </aside>

        {/* 右侧设置正文 */}
        <div className="min-w-0 max-w-3xl space-y-4">
          {/* 1. 站点与注册：先图标（无上下装饰线，上传/恢复默认同行靠右），再名称、描述，最后注册规则 */}
          {section === 'site' && (
            <Card className="space-y-5 p-5">
              <div>
                <h2 className="text-base font-semibold">站点与注册</h2>
                <p className="text-xs text-muted-foreground">配置站点标识、对外描述与新用户注册策略</p>
              </div>

              {/* 图标行：无上下装饰线，「上传」「恢复默认」同行靠右 */}
              <div className="flex flex-wrap items-center gap-3">
                <BrandMark
                  iconUri={settings.brand_icon_data_uri}
                  name={settings.site_name}
                  size={48}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">站点图标</div>
                  <div className="text-xs text-muted-foreground">显示于导航栏与浏览器标签页</div>
                </div>
                <input
                  ref={iconFileRef}
                  type="file"
                  accept="image/svg+xml,image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={handleIconUpload}
                />
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => iconFileRef.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" /> 上传
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setField('brand_icon_data_uri', '')}
                  >
                    恢复默认
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="st-name">站点名称</Label>
                  <Input
                    id="st-name"
                    value={settings.site_name || ''}
                    onChange={(e) => setField('site_name', e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="st-url">外部访问地址</Label>
                  <Input
                    id="st-url"
                    value={settings.site_url || ''}
                    onChange={(e) => setField('site_url', e.target.value)}
                    placeholder="https://panel.example.com"
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="st-desc">站点描述</Label>
                  <Textarea
                    id="st-desc"
                    rows={2}
                    value={settings.site_description || ''}
                    onChange={(e) => setField('site_description', e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="st-reg">注册模式</Label>
                  <Select
                    id="st-reg"
                    value={settings.register_mode || 'open'}
                    onChange={(e) => setField('register_mode', e.target.value)}
                  >
                    <option value="open">开放注册</option>
                    <option value="invite">仅邀请码注册</option>
                    <option value="closed">关闭注册</option>
                  </Select>
                </div>
                <div className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-xs">
                  <span>注册需邮箱验证</span>
                  <Switch
                    checked={Boolean(settings.email_verify_required)}
                    onCheckedChange={(v) => setField('email_verify_required', v)}
                  />
                </div>
              </div>
            </Card>
          )}

          {/* 2. 首页设置：两个独立开关，互不影响，服务状态摘要始终保留 */}
          {section === 'homepage' && (
            <Card className="space-y-4 p-5">
              <div>
                <h2 className="text-base font-semibold">首页设置</h2>
                <p className="text-xs text-muted-foreground">
                  控制访客首页的公开监控与服务器卡片显示；服务状态摘要始终保留
                </p>
              </div>
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between rounded-md border border-border p-3">
                  <div>
                    <div className="font-medium text-sm">首页显示网络监控</div>
                    <div className="text-muted-foreground">开启后在服务状态摘要下方展示公开节点的网络监控时间轴</div>
                  </div>
                  <Switch
                    checked={Boolean(settings.homepage_network_monitor || settings.homepage_machine_health)}
                    onCheckedChange={(v) => {
                      setField('homepage_network_monitor', v)
                      setField('homepage_machine_health', v)
                    }}
                  />
                </div>
                <div className="flex items-center justify-between rounded-md border border-border p-3">
                  <div>
                    <div className="font-medium text-sm">首页显示服务器卡片</div>
                    <div className="text-muted-foreground">仅展示已在监控页开启「首页公开可见」的服务器，不暴露主机地址或 SSH</div>
                  </div>
                  <Switch
                    checked={Boolean(settings.homepage_server_cards)}
                    onCheckedChange={(v) => setField('homepage_server_cards', v)}
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="hp-mode">首页模式</Label>
                    <Select
                      id="hp-mode"
                      value={settings.homepage_mode || 'monitor'}
                      onChange={(e) => setField('homepage_mode', e.target.value)}
                    >
                      <option value="monitor">内置访客首页</option>
                      <option value="url">自定义外部首页地址</option>
                    </Select>
                  </div>
                  {settings.homepage_mode === 'url' && (
                    <div className="space-y-1.5">
                      <Label htmlFor="hp-url">自定义首页 URL</Label>
                      <Input
                        id="hp-url"
                        value={settings.homepage_url || ''}
                        onChange={(e) => setField('homepage_url', e.target.value)}
                      />
                    </div>
                  )}
                </div>
              </div>
            </Card>
          )}

          {/* 3. 外观主题：站点基础主题 + 站点主题包 v1 契约（试用/确认启用/回滚/恢复内置） */}
          {section === 'appearance' && (
            <Card className="space-y-5 p-5">
              <div>
                <h2 className="text-base font-semibold">站点外观与主题包</h2>
                <p className="text-xs text-muted-foreground">
                  站点主题控制全局结构、默认底色与布局密度；用户的个人配色只覆盖颜色，互不替代
                </p>
              </div>

              <div className="space-y-2">
                <Label>站点默认底色</Label>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {SITE_BASES.map((b) => {
                    const active = siteTheme.base === b.id
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() =>
                          setConfirmThemeApply({ ...siteTheme, base: b.id as SiteThemeBase })
                        }
                        className={cn(
                          'flex items-center gap-2 rounded-lg border p-2.5 text-left text-xs',
                          active ? 'border-primary bg-accent/60 font-semibold' : 'border-border bg-card',
                        )}
                      >
                        <span
                          className="h-5 w-5 shrink-0 rounded border border-border"
                          style={{ backgroundColor: b.bg }}
                        />
                        <span className="truncate">{b.name}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="space-y-2 border-t border-border pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold">站点主题包 (v1 JSON 契约)</div>
                    <p className="text-xs text-muted-foreground">
                      导入独立仓库发布的 JSON 配置（≤ 16 KB），先试用再确认启用
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {hasSiteRollback && (
                      <Button variant="outline" size="sm" onClick={rollbackSiteTheme}>
                        <RotateCcw className="h-3.5 w-3.5" /> 回滚上一主题
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={resetSiteTheme}>
                      恢复内置默认
                    </Button>
                  </div>
                </div>
                <Textarea
                  rows={5}
                  className="font-mono text-xs"
                  value={themeJsonText}
                  onChange={(e) => setThemeJsonText(e.target.value)}
                  placeholder={JSON.stringify(DEFAULT_SITE_THEME, null, 2)}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const cfg = parseThemePackage()
                      if (cfg) {
                        startTrialSiteTheme(cfg)
                        toast.info(`正在试用「${cfg.name}」`)
                      }
                    }}
                  >
                    试用主题包
                  </Button>
                  {trialSiteTheme && (
                    <Button variant="ghost" size="sm" onClick={stopTrialSiteTheme}>
                      结束试用
                    </Button>
                  )}
                  <Button
                    size="sm"
                    onClick={() => {
                      const cfg = parseThemePackage()
                      if (cfg) setConfirmThemeApply(cfg)
                    }}
                  >
                    启用站点主题
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {/* 4. OAuth2 */}
          {section === 'oauth' && (
            <Card className="space-y-4 p-5">
              <h2 className="text-base font-semibold">OAuth2 / OIDC 认证</h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>显示名称</Label>
                  <Input
                    value={settings.oauth2_name || ''}
                    onChange={(e) => setField('oauth2_name', e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Client ID</Label>
                  <Input
                    value={settings.oauth2_client_id || ''}
                    onChange={(e) => setField('oauth2_client_id', e.target.value)}
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Client Secret</Label>
                  <SecretInput
                    value={settings.oauth2_client_secret || ''}
                    onChange={(e) => setField('oauth2_client_secret', e.target.value)}
                  />
                </div>
              </div>
            </Card>
          )}

          {/* 5. SMTP */}
          {section === 'smtp' && (
            <Card className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">SMTP 邮件服务</h2>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    apiPost('/api/admin/settings/test-smtp', {})
                      .then(() => toast.success('测试邮件已发送'))
                      .catch((e) => toast.error(e?.message || '测试失败'))
                  }
                >
                  测试发信
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>SMTP 服务器</Label>
                  <Input
                    value={settings.smtp_host || ''}
                    onChange={(e) => setField('smtp_host', e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>端口</Label>
                  <Input
                    value={settings.smtp_port || ''}
                    onChange={(e) => setField('smtp_port', e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>发信账号</Label>
                  <Input
                    value={settings.smtp_user || ''}
                    onChange={(e) => setField('smtp_user', e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>密码 / 授权码</Label>
                  <SecretInput
                    value={settings.smtp_pass || ''}
                    onChange={(e) => setField('smtp_pass', e.target.value)}
                  />
                </div>
              </div>
            </Card>
          )}

          {/* 6. Telegram */}
          {section === 'telegram' && (
            <Card className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">Telegram 机器人</h2>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    apiPost('/api/admin/settings/test-telegram', {})
                      .then(() => toast.success('Telegram 连通测试成功'))
                      .catch((e) => toast.error(e?.message || '测试失败'))
                  }
                >
                  测试连通
                </Button>
              </div>
              <div className="space-y-1.5">
                <Label>Bot Token</Label>
                <SecretInput
                  value={settings.telegram_bot_token || ''}
                  onChange={(e) => setField('telegram_bot_token', e.target.value)}
                />
              </div>
            </Card>
          )}

          {/* 7. ACME & DNS */}
          {section === 'acme' && (
            <Card className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">ACME 与 Cloudflare DNS</h2>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    apiPost('/api/admin/settings/test-cf-token', {})
                      .then(() => toast.success('Cloudflare Token 验证通过'))
                      .catch((e) => toast.error(e?.message || '验证失败'))
                  }
                >
                  校验 CF Token
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>ACME 注册邮箱</Label>
                  <Input
                    value={settings.acme_email || ''}
                    onChange={(e) => setField('acme_email', e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Cloudflare API Token</Label>
                  <SecretInput
                    value={settings.cf_api_token || ''}
                    onChange={(e) => setField('cf_api_token', e.target.value)}
                  />
                </div>
              </div>
            </Card>
          )}

          {/* 8. 备份与恢复 */}
          {section === 'backup' && (
            <Card className="space-y-4 p-5">
              <h2 className="text-base font-semibold">本地与远程备份</h2>
              <p className="text-xs text-muted-foreground">
                下载当前 SQLite 数据库快照，或触发远程 S3/R2 定时备份。
              </p>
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
                  <Download className="h-3.5 w-3.5" /> 下载本地数据库备份
                </Button>
                <Button
                  size="sm"
                  onClick={() =>
                    apiPost('/api/admin/backups', {})
                      .then(() => toast.success('已发起远程备份'))
                      .catch((e) => toast.error(e?.message || '远程备份失败'))
                  }
                >
                  立即远程备份
                </Button>
              </div>
            </Card>
          )}

          {/* 9. API / MCP Token */}
          {section === 'tokens' && (
            <Card className="space-y-4 p-5">
              <div>
                <h2 className="flex items-center gap-1.5 text-base font-semibold">
                  <KeyRound className="h-4 w-4" /> API / Remote MCP Token
                </h2>
                <p className="text-xs text-muted-foreground">
                  用于自动化脚本或 AI 运维客户端连接管理端 API 与 /mcp 接口
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Input
                  className="max-w-xs"
                  value={newTokenName}
                  onChange={(e) => setNewTokenName(e.target.value)}
                  placeholder="输入 Token 名称…"
                />
                <Button size="sm" onClick={createToken}>
                  <Plus className="h-3.5 w-3.5" /> 创建 Token
                </Button>
              </div>

              {createdToken && (
                <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-600/30 bg-emerald-500/10 p-3 text-xs">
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

              {tokens.length === 0 ? (
                <EmptyState title="暂无已签发的 API Token" />
              ) : (
                <div className="divide-y divide-border text-xs">
                  {tokens.map((tk) => (
                    <div key={tk.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div>
                        <div className="font-medium text-sm">{tk.name}</div>
                        <div className="text-muted-foreground tabular-nums">
                          创建于 {formatDateTime(tk.created_at)}
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`吊销 ${tk.name}`}
                        onClick={async () => {
                          try {
                            await apiDelete(`/api/admin/tokens/${tk.id}`)
                            toast.success('已吊销 Token')
                            load()
                          } catch (e: any) {
                            toast.error(e?.message || '吊销失败')
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {/* 吸底保存栏（非只读/非 Token 分类时显示） */}
          {section !== 'tokens' && section !== 'appearance' && section !== 'backup' && (
            <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-border bg-background/95 py-3 backdrop-blur-xs">
              <span className="text-xs text-muted-foreground">修改后点击保存以写入服务端配置</span>
              <Button size="sm" disabled={saving} onClick={saveSettings}>
                <Save className="h-3.5 w-3.5" /> {saving ? '保存中…' : '保存设置'}
              </Button>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={!!confirmThemeApply}
        onOpenChange={(o) => !o && setConfirmThemeApply(null)}
        title="确认切换全站默认主题？"
        description="切换后将更新站点结构与默认底色；已设置个人配色的用户仍保留其个人配色。"
        confirmText="确认启用"
        onConfirm={() => {
          if (confirmThemeApply) {
            applySiteTheme(confirmThemeApply)
            toast.success('站点主题已启用')
          }
          setConfirmThemeApply(null)
        }}
      />
    </div>
  )
}
