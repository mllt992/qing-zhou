import React, { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import {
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
import { fmtDateTime } from '@/utils/format'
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
import { Button } from '@/components/ui/button'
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

const SETTING_GROUPS: { title: string; items: { key: SectionKey; label: string }[] }[] = [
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

  const [section, setSection] = useState<SectionKey>(
    location.pathname.includes('api-tokens') ? 'tokens' : 'site',
  )
  const [search, setSearch] = useState('')
  const [settings, setSettings] = useState<Record<string, any>>({})
  const [tokens, setTokens] = useState<any[]>([])
  const [newTokenName, setNewTokenName] = useState('')
  const [createdToken, setCreatedToken] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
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

  const setField = (key: string, val: any) => setSettings((prev) => ({ ...prev, [key]: val }))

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
          <p>管理站点资料、首页开关、外观主题、外部集成与 API / MCP 凭据</p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button>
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
            </div>
          </nav>
        </div>

        <div className="sys87-body">
          <div className="sys87-stack">
            {section === 'site' && (
              <section className="sys87-panel">
                <div className="sys87-head">
                  <div>
                    <h2>站点与注册</h2>
                    <p>先图标，再名称、描述，最后注册规则</p>
                  </div>
                </div>

                {/* 图标区无上下装饰线，「上传」「恢复默认」同行靠右 */}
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
                    accept="image/svg+xml,image/png,image/jpeg,image/webp"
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
                  <div className="sys87-field">
                    <Label htmlFor="st-url">外部访问地址</Label>
                    <Input id="st-url" value={settings.site_url || ''} onChange={(e) => setField('site_url', e.target.value)} />
                  </div>
                  <div className="sys87-field sys87-full">
                    <Label htmlFor="st-desc">站点描述</Label>
                    <Textarea id="st-desc" rows={2} value={settings.site_description || ''} onChange={(e) => setField('site_description', e.target.value)} />
                  </div>
                  <div className="sys87-field">
                    <Label htmlFor="st-reg">注册模式</Label>
                    <Select id="st-reg" value={settings.register_mode || 'open'} onChange={(e) => setField('register_mode', e.target.value)}>
                      <option value="open">开放注册</option>
                      <option value="invite">仅邀请码注册</option>
                      <option value="closed">关闭注册</option>
                    </Select>
                  </div>
                  <div className="sys87-field sys87-switch">
                    <span>注册需邮箱验证</span>
                    <Switch checked={Boolean(settings.email_verify_required)} onCheckedChange={(v) => setField('email_verify_required', v)} />
                  </div>
                </div>
              </section>
            )}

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
                      checked={Boolean(settings.homepage_network_monitor || settings.homepage_machine_health)}
                      onCheckedChange={(v) => {
                        setField('homepage_network_monitor', v)
                        setField('homepage_machine_health', v)
                      }}
                    />
                  </div>
                  <div>
                    <div>
                      <strong className="text-sm">首页显示服务器卡片</strong>
                      <small>仅展示允许公开的机器，不透出主机地址或 SSH</small>
                    </div>
                    <Switch
                      checked={Boolean(settings.homepage_server_cards)}
                      onCheckedChange={(v) => setField('homepage_server_cards', v)}
                    />
                  </div>
                </div>
                <div className="sys87-fields">
                  <div className="sys87-field">
                    <Label>首页模式</Label>
                    <Select value={settings.homepage_mode || 'monitor'} onChange={(e) => setField('homepage_mode', e.target.value)}>
                      <option value="monitor">内置访客首页</option>
                      <option value="url">自定义外部首页地址</option>
                    </Select>
                  </div>
                  {settings.homepage_mode === 'url' && (
                    <div className="sys87-field">
                      <Label>自定义首页 URL</Label>
                      <Input value={settings.homepage_url || ''} onChange={(e) => setField('homepage_url', e.target.value)} />
                    </div>
                  )}
                </div>
              </section>
            )}

            {section === 'appearance' && (
              <section className="sys87-panel">
                <div className="sys87-head">
                  <div>
                    <h2>外观主题与站点主题包</h2>
                    <p>管理员站点主题控制结构与默认底色；个人配色仅覆盖颜色</p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {SITE_BASES.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setConfirmThemeApply({ ...siteTheme, base: b.id as SiteThemeBase })}
                      className={cn(
                        'flex items-center gap-2 rounded-md border p-2.5 text-left text-xs',
                        siteTheme.base === b.id ? 'border-primary bg-accent font-semibold' : 'border-border bg-card',
                      )}
                    >
                      <span className="h-5 w-5 shrink-0 rounded border border-border" style={{ backgroundColor: b.bg }} />
                      <span className="truncate">{b.name}</span>
                    </button>
                  ))}
                </div>
                <div className="sys87-field sys87-full pt-2">
                  <Label>站点主题包 (v1 JSON)</Label>
                  <Textarea
                    rows={5}
                    className="font-mono text-xs"
                    value={themeJsonText}
                    onChange={(e) => setThemeJsonText(e.target.value)}
                    placeholder={JSON.stringify(DEFAULT_SITE_THEME, null, 2)}
                  />
                </div>
                <div className="sys87-actions">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      try {
                        const cfg = validateSiteTheme(JSON.parse(themeJsonText))
                        startTrialSiteTheme(cfg)
                        toast.info(`正在试用「${cfg.name}」`)
                      } catch (e: any) {
                        toast.error(e?.message || '主题 JSON 格式错误')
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
                      try {
                        setConfirmThemeApply(validateSiteTheme(JSON.parse(themeJsonText)))
                      } catch (e: any) {
                        toast.error(e?.message || '主题 JSON 格式错误')
                      }
                    }}
                  >
                    启用站点主题
                  </Button>
                  {hasSiteRollback && (
                    <Button variant="outline" size="sm" onClick={rollbackSiteTheme}>
                      <RotateCcw className="h-3.5 w-3.5" /> 回滚
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={resetSiteTheme}>
                    恢复内置
                  </Button>
                </div>
              </section>
            )}

            {section === 'oauth' && (
              <section className="sys87-panel">
                <div className="sys87-head"><h2>OAuth2 / OIDC 登录</h2></div>
                <div className="sys87-fields">
                  <div className="sys87-field">
                    <Label>显示名称</Label>
                    <Input value={settings.oauth2_name || ''} onChange={(e) => setField('oauth2_name', e.target.value)} />
                  </div>
                  <div className="sys87-field">
                    <Label>Client ID</Label>
                    <Input value={settings.oauth2_client_id || ''} onChange={(e) => setField('oauth2_client_id', e.target.value)} />
                  </div>
                  <div className="sys87-field sys87-full">
                    <Label>Client Secret</Label>
                    <SecretInput value={settings.oauth2_client_secret || ''} onChange={(e) => setField('oauth2_client_secret', e.target.value)} />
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
                    onClick={() =>
                      apiPost('/api/admin/settings/test-smtp', {})
                        .then(() => toast.success('测试邮件已发送'))
                        .catch((e) => toast.error(e?.message || '测试失败'))
                    }
                  >
                    测试发信
                  </Button>
                </div>
                <div className="sys87-fields">
                  <div className="sys87-field">
                    <Label>服务器</Label>
                    <Input value={settings.smtp_host || ''} onChange={(e) => setField('smtp_host', e.target.value)} />
                  </div>
                  <div className="sys87-field">
                    <Label>端口</Label>
                    <Input value={settings.smtp_port || ''} onChange={(e) => setField('smtp_port', e.target.value)} />
                  </div>
                  <div className="sys87-field">
                    <Label>发信账号</Label>
                    <Input value={settings.smtp_user || ''} onChange={(e) => setField('smtp_user', e.target.value)} />
                  </div>
                  <div className="sys87-field">
                    <Label>密码 / 授权码</Label>
                    <SecretInput value={settings.smtp_pass || ''} onChange={(e) => setField('smtp_pass', e.target.value)} />
                  </div>
                </div>
              </section>
            )}

            {section === 'telegram' && (
              <section className="sys87-panel">
                <div className="sys87-head">
                  <h2>Telegram 机器人</h2>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      apiPost('/api/admin/settings/test-telegram', {})
                        .then(() => toast.success('测试成功'))
                        .catch((e) => toast.error(e?.message || '测试失败'))
                    }
                  >
                    测试连通
                  </Button>
                </div>
                <div className="sys87-field">
                  <Label>Bot Token</Label>
                  <SecretInput value={settings.telegram_bot_token || ''} onChange={(e) => setField('telegram_bot_token', e.target.value)} />
                </div>
              </section>
            )}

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
                    <Label>ACME 注册邮箱</Label>
                    <Input value={settings.acme_email || ''} onChange={(e) => setField('acme_email', e.target.value)} />
                  </div>
                  <div className="sys87-field">
                    <Label>Cloudflare API Token</Label>
                    <SecretInput value={settings.cf_api_token || ''} onChange={(e) => setField('cf_api_token', e.target.value)} />
                  </div>
                </div>
              </section>
            )}

            {section === 'backup' && (
              <section className="sys87-panel">
                <div className="sys87-head">
                  <div>
                    <h2>备份与恢复</h2>
                    <p>下载当前 SQLite 快照，或触发远程 S3 / R2 备份</p>
                  </div>
                </div>
                <div className="sys87-actions">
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
                    placeholder="输入 Token 名称…"
                  />
                  <Button
                    size="sm"
                    onClick={async () => {
                      if (!newTokenName.trim()) return
                      try {
                        const res = await apiPost<{ token?: string }>('/api/admin/tokens', {
                          name: newTokenName.trim(),
                        })
                        setCreatedToken(res?.token || '')
                        setNewTokenName('')
                        toast.success('已创建 Token')
                        load()
                      } catch (e: any) {
                        toast.error(e?.message || '创建失败')
                      }
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" /> 创建
                  </Button>
                </div>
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
                {tokens.length === 0 ? (
                  <EmptyState title="暂无已签发的 API Token" />
                ) : (
                  <div className="sys87-rows">
                    {tokens.map((tk) => (
                      <div key={tk.id}>
                        <div>
                          <strong className="text-sm">{tk.name}</strong>
                          <small>
                            {tk.prefix ? `${tk.prefix}•••• · ` : ''}创建于 {fmtDateTime(tk.created_at)}
                          </small>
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
              </section>
            )}

            {section !== 'tokens' && section !== 'appearance' && section !== 'backup' && (
              <div className="sys87-save">
                <span>修改后点击保存以写入服务端配置</span>
                <Button size="sm" disabled={saving} onClick={saveSettings}>
                  <Save className="h-3.5 w-3.5" /> {saving ? '保存中…' : '保存设置'}
                </Button>
              </div>
            )}
          </div>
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
