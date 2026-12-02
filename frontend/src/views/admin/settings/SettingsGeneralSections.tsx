/**
 * [INPUT]: depends on react, @heroui/react Button/Input/Switch, apiGet/apiPut/apiPost, useConfigStore, copyText, appToast
 * [OUTPUT]: exports OAuth2Section, BasicSection, AccessSection, HomeHelpRefundSections
 * [POS]: General, access, portal & billing sections for AdminSettingsView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useEffect, useRef, useState } from 'react'
import { Button, Input, Switch } from '@heroui/react'
import { Copy, RotateCcw, Search, Upload } from 'lucide-react'
import { apiGet, apiPost, apiPut } from '@/api/client'
import { SectionCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { useConfigStore } from '@/stores/config'
import { copyText } from '@/utils/clipboard'

export function OAuth2Section() {
  const fetchConfig = useConfigStore((s) => s.fetchConfig)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [form, setForm] = useState({
    enabled: false,
    name: '认证中心',
    issuer: '',
    client_id: '',
    client_secret: '',
    redirect_url: '',
    auto_register: false,
  })

  async function load() {
    setLoaded(false)
    try {
      const data = await apiGet<any>('/api/admin/oauth2')
      setForm((prev) => ({
        ...prev,
        ...data,
        redirect_url: data?.redirect_url || `${window.location.origin}/api/auth/oauth2/callback`,
      }))
      setLoaded(true)
      setLoadError('')
    } catch (e: any) {
      setLoadError(e?.message || '读取失败')
    }
  }

  useEffect(() => {
    void load()
  }, [])

  return (
    <SectionCard title="OAuth2 / OIDC 认证中心" subtitle="此分区独立保存">
      <div className="space-y-4 text-xs">
        <div className="rounded-xl border border-accent/25 bg-accent-soft/35 px-3 py-2 text-muted">
          使用授权码模式 + PKCE S256（scope 含 openid、profile、email），并将下方回调地址登记到认证中心。
        </div>
        {loadError ? (
          <div className="flex items-center justify-between rounded-xl border border-danger/35 bg-danger/10 px-3 py-2 text-danger">
            <span>{loadError}</span>
            <Button size="sm" variant="outline" onPress={() => void load()}>
              重试
            </Button>
          </div>
        ) : null}

        <div className="flex items-center justify-between">
          <span className="font-medium text-foreground">启用认证中心登录</span>
          <Switch
            isSelected={form.enabled}
            isDisabled={!loaded || busy}
            onChange={(v) => setForm({ ...form, enabled: v })}
            aria-label="启用认证中心"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block font-medium text-muted">登录按钮名称</label>
            <Input
              value={form.name}
              maxLength={80}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">Issuer 地址</label>
            <Input
              value={form.issuer}
              onChange={(e) => setForm({ ...form, issuer: e.target.value })}
              placeholder="https://auth.example.com"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">Client ID</label>
            <Input value={form.client_id} onChange={(e) => setForm({ ...form, client_id: e.target.value })} />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">Client Secret（*** 表示保留原密钥）</label>
            <Input
              type="password"
              value={form.client_secret}
              onChange={(e) => setForm({ ...form, client_secret: e.target.value })}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block font-medium text-muted">轻舟回调地址</label>
            <Input value={form.redirect_url} onChange={(e) => setForm({ ...form, redirect_url: e.target.value })} />
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl bg-surface-secondary/40 p-3">
          <div>
            <div className="font-medium text-foreground">允许首次登录自动创建账号</div>
            <div className="text-[11px] text-muted">仅在本站开放注册时生效。</div>
          </div>
          <Switch
            isSelected={form.auto_register}
            isDisabled={!loaded || busy}
            onChange={(v) => setForm({ ...form, auto_register: v })}
            aria-label="自动建号"
          />
        </div>

        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            isDisabled={!loaded}
            isPending={busy}
            onPress={async () => {
              setBusy(true)
              try {
                const res = await apiPost<{ message: string }>('/api/admin/oauth2/test', form)
                appToast.success(res.message)
              } catch (e: any) {
                appToast.error(e?.message || '连接失败')
              } finally {
                setBusy(false)
              }
            }}
          >
            测试连接
          </Button>
          <Button
            size="sm"
            variant="primary"
            isDisabled={!loaded}
            isPending={busy}
            onPress={async () => {
              setBusy(true)
              try {
                const saved = await apiPut<any>('/api/admin/oauth2', form)
                setForm((prev) => ({ ...prev, ...saved }))
                await fetchConfig()
                appToast.success('认证配置已保存')
              } catch (e: any) {
                appToast.error(e?.message || '保存失败')
              } finally {
                setBusy(false)
              }
            }}
          >
            保存认证配置
          </Button>
        </div>
      </div>
    </SectionCard>
  )
}

export function BasicSection({
  form,
  setFormField,
  nums,
  setNumField,
  groupOptions,
}: {
  form: Record<string, any>
  setFormField: (k: string, v: any) => void
  nums: any
  setNumField: (k: string, v: any) => void
  groupOptions: { label: string; value: number }[]
}) {
  const iconInputRef = useRef<HTMLInputElement | null>(null)
  const iconPreview = form.brand_icon_data_uri || '/qingzhou-mark.svg'

  function handleIconFile(file?: File | null) {
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      appToast.error('仅支持 PNG、JPEG 或 WebP 图片')
      return
    }
    if (file.size > 512 * 1024) {
      appToast.error('站点图标不能超过 512 KiB')
      return
    }
    const reader = new FileReader()
    reader.onload = () => setFormField('brand_icon_data_uri', String(reader.result || ''))
    reader.readAsDataURL(file)
  }

  return (
    <SectionCard title="基本设置" subtitle="品牌外观、注册规则与新用户默认权益">
      <div className="space-y-4 text-xs">
        <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-surface-secondary/40 p-3.5">
          <img src={iconPreview} alt="站点图标" className="h-12 w-12 rounded-xl border border-border object-cover" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="font-semibold text-foreground">站点图标</div>
            <div className="text-[11px] text-muted">替换顶栏、侧栏及浏览器标签图标（最大 512 KiB）</div>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button size="sm" variant="secondary" onPress={() => iconInputRef.current?.click()}>
                <Upload className="h-3.5 w-3.5" />
                上传图标
              </Button>
              <Button
                size="sm"
                variant="outline"
                isDisabled={!form.brand_icon_data_uri}
                onPress={() => setFormField('brand_icon_data_uri', '')}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                恢复默认
              </Button>
            </div>
          </div>
          <input
            ref={iconInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              handleIconFile(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block font-medium text-muted">站点名称</label>
            <Input value={form.site_name || ''} onChange={(e) => setFormField('site_name', e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">站点描述</label>
            <Input value={form.site_description || ''} onChange={(e) => setFormField('site_description', e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">注册模式</label>
            <select
              value={form.register_mode || 'open'}
              onChange={(e) => setFormField('register_mode', e.target.value)}
              className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
            >
              <option value="open">开放注册</option>
              <option value="code">邀请码注册</option>
              <option value="closed">关闭注册</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">免费节点分组</label>
            <select
              value={nums.freeGroupId ?? ''}
              onChange={(e) => setNumField('freeGroupId', e.target.value ? Number(e.target.value) : null)}
              className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
            >
              <option value="">不分配免费分组</option>
              {groupOptions.map((g) => (
                <option key={g.value} value={g.value}>
                  {g.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">积分汇率（积分 = 1 元）</label>
            <Input
              type="number"
              min={1}
              value={String(nums.pointsRate)}
              onChange={(e) => setNumField('pointsRate', Math.max(1, Number(e.target.value) || 10))}
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">注册赠送积分</label>
            <Input
              type="number"
              min={0}
              value={String(nums.signupBonus)}
              onChange={(e) => setNumField('signupBonus', Math.max(0, Number(e.target.value) || 0))}
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">新用户默认流量 (GB)</label>
            <Input
              type="number"
              min={0}
              value={String(nums.defaultTraffic)}
              onChange={(e) => setNumField('defaultTraffic', Math.max(0, Number(e.target.value) || 0))}
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">新用户默认天数</label>
            <Input
              type="number"
              min={0}
              value={String(nums.defaultExpiry)}
              onChange={(e) => setNumField('defaultExpiry', Math.max(0, Number(e.target.value) || 0))}
            />
          </div>
        </div>

        <div className="space-y-2.5 border-t border-separator pt-3">
          <div className="flex items-center justify-between">
            <div>
              <div className="font-medium text-foreground">开放注册启用邮箱验证</div>
              <div className="text-[11px] text-muted">未验证邮箱的新用户订阅不下发免费节点</div>
            </div>
            <Switch
              isSelected={nums.emailVerify}
              onChange={(v) => setNumField('emailVerify', v)}
              aria-label="邮箱验证"
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <div className="font-medium text-foreground">允许用户自助重置节点凭据（每人 30 天一次）</div>
              <div className="text-[11px] text-muted">轮换凭据将重载相关节点 sing-box</div>
            </div>
            <Switch
              isSelected={nums.credsResetEnabled}
              onChange={(v) => setNumField('credsResetEnabled', v)}
              aria-label="自助重置凭据"
            />
          </div>
        </div>
      </div>
    </SectionCard>
  )
}

export function AccessSection({
  form,
  setFormField,
  envLocked,
}: {
  form: Record<string, any>
  setFormField: (k: string, v: any) => void
  envLocked: (k: string) => boolean
}) {
  const [detecting, setDetecting] = useState(false)
  const [candidates, setCandidates] = useState<any[]>([])

  const rawBase = String(form.public_base || '').trim().replace(/\/+$/, '')
  const normalized = !rawBase ? '' : rawBase.includes('://') ? rawBase : `https://${rawBase}`
  const effectiveBase = normalized || window.location.origin
  const installCmd = `curl -fsSL ${effectiveBase}/install-singbox.sh | bash`

  return (
    <SectionCard title="访问地址" subtitle="面板公开 URL、订阅节点覆盖地址与安装脚本">
      <div className="space-y-4 text-xs">
        <div>
          <label className="mb-1 block font-medium text-muted">面板对外访问地址 (public_base)</label>
          <Input
            disabled={envLocked('public_base')}
            value={form.public_base || ''}
            onChange={(e) => setFormField('public_base', e.target.value)}
            placeholder="https://node.example.com 或 http://1.2.3.4:8081"
          />
          {envLocked('public_base') ? (
            <p className="mt-1 text-warning">当前由环境变量 QZ_PUBLIC_BASE 固定</p>
          ) : null}
        </div>

        <div>
          <label className="mb-1 block font-medium text-muted">节点对外地址覆盖 (node_host_override)</label>
          <div className="flex gap-2">
            <Input
              value={form.node_host_override || ''}
              onChange={(e) => setFormField('node_host_override', e.target.value)}
              placeholder="留空 = 使用第一台启用服务器地址"
              className="flex-1"
            />
            <Button
              size="sm"
              variant="secondary"
              isPending={detecting}
              onPress={async () => {
                setDetecting(true)
                try {
                  const res = await apiGet<{ candidates: any[] }>('/api/admin/settings/detect-node-host')
                  const list = res?.candidates || []
                  setCandidates(list)
                  if (list.length === 1 && list[0].recommended) {
                    setFormField('node_host_override', list[0].value)
                    setCandidates([])
                    appToast.success(`已填入 ${list[0].value}，请保存`)
                  } else if (!list.length) {
                    appToast.warning('未探测到可用地址')
                  }
                } catch (e: any) {
                  appToast.error(e?.message || '探测失败')
                } finally {
                  setDetecting(false)
                }
              }}
            >
              <Search className="h-3.5 w-3.5" />
              自动获取
            </Button>
          </div>
          {candidates.length ? (
            <div className="mt-2 space-y-1.5 rounded-xl border border-border bg-surface-secondary/50 p-2.5">
              {candidates.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => {
                    setFormField('node_host_override', c.value)
                    setCandidates([])
                  }}
                  className="flex w-full cursor-pointer items-center justify-between rounded-lg bg-surface px-3 py-1.5 text-left hover:border-accent"
                >
                  <span>
                    <strong className="font-mono text-foreground">{c.value}</strong> · {c.label}
                  </span>
                  <span className="text-muted">{c.note}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div>
          <label className="mb-1 block font-medium text-muted">sing-box 一键安装命令</label>
          <div className="flex gap-2">
            <Input readOnly value={installCmd} className="flex-1 font-mono text-[11px]" />
            <Button
              size="sm"
              variant="outline"
              onPress={async () => {
                if (await copyText(installCmd)) appToast.success('已复制安装命令')
              }}
            >
              <Copy className="h-3.5 w-3.5" />
              复制
            </Button>
          </div>
        </div>
      </div>
    </SectionCard>
  )
}

export function HomeSection({
  form,
  setFormField,
}: {
  form: Record<string, any>
  setFormField: (k: string, v: any) => void
}) {
  return (
    <SectionCard title="首页设置" subtitle="访客落地页模式与机器健康条开关">
      <div className="space-y-4 text-xs">
        <div>
          <label className="mb-1 block font-medium text-muted">首页模式</label>
          <select
            value={form.homepage_mode || 'monitor'}
            onChange={(e) => setFormField('homepage_mode', e.target.value)}
            className="h-9 w-full max-w-xs rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
          >
            <option value="monitor">监控大屏</option>
            <option value="custom">自定义页面</option>
          </select>
        </div>
        {form.homepage_mode === 'custom' ? (
          <div>
            <label className="mb-1 block font-medium text-muted">自定义 URL</label>
            <Input
              value={form.homepage_url || ''}
              onChange={(e) => setFormField('homepage_url', e.target.value)}
              placeholder="https://example.com"
            />
          </div>
        ) : null}
        <div className="flex items-center justify-between rounded-xl bg-surface-secondary/40 p-3">
          <div>
            <div className="font-medium text-foreground">首页向已登录用户显示机器健康条</div>
            <div className="text-[11px] text-muted">普通用户只看到公开节点的在线与流量色块，不含敏感主机信息</div>
          </div>
          <Switch
            isSelected={form.homepage_machine_health === 'true'}
            onChange={(v) => setFormField('homepage_machine_health', v ? 'true' : 'false')}
            aria-label="首页显示机器健康"
          />
        </div>
      </div>
    </SectionCard>
  )
}

export function HelpAndRefundSection({
  sectionId,
  form,
  setFormField,
  nums,
  setNumField,
}: {
  sectionId: 'settings-help' | 'settings-refund'
  form: Record<string, any>
  setFormField: (k: string, v: any) => void
  nums: any
  setNumField: (k: string, v: any) => void
}) {
  if (sectionId === 'settings-help') {
    return (
      <SectionCard title="帮助中心设置" subtitle="站内 Markdown 文档或独立外部文档站点">
        <div className="space-y-4 text-xs">
          <div>
            <label className="mb-1 block font-medium text-muted">帮助文档来源</label>
            <select
              value={form.help_docs_mode || 'builtin'}
              onChange={(e) => setFormField('help_docs_mode', e.target.value)}
              className="h-9 w-full max-w-xs rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
            >
              <option value="builtin">内置帮助中心</option>
              <option value="external">外部帮助文档</option>
            </select>
          </div>
          {form.help_docs_mode === 'external' ? (
            <div>
              <label className="mb-1 block font-medium text-muted">外部文档 URL *</label>
              <Input
                value={form.help_docs_url || ''}
                onChange={(e) => setFormField('help_docs_url', e.target.value)}
                placeholder="https://docs.example.com"
              />
            </div>
          ) : null}
        </div>
      </SectionCard>
    )
  }

  return (
    <SectionCard title="退款策略" subtitle="管理员执行订单退款时的默认按比例计算方式">
      <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
        <div>
          <label className="mb-1 block font-medium text-muted">退款方式</label>
          <select
            value={nums.refundMode}
            onChange={(e) => setNumField('refundMode', e.target.value)}
            className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
          >
            <option value="prorated">按剩余比例退款</option>
            <option value="full">全额退款</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block font-medium text-muted">计算基准</label>
          <select
            disabled={nums.refundMode === 'full'}
            value={nums.refundBasis}
            onChange={(e) => setNumField('refundBasis', e.target.value)}
            className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
          >
            <option value="min">min(流量, 时间) 取更小</option>
            <option value="traffic">只按剩余流量</option>
            <option value="time">只按剩余时间</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block font-medium text-muted">手续费 (%)</label>
          <Input
            type="number"
            min={0}
            max={100}
            disabled={nums.refundMode === 'full'}
            value={String(nums.refundFee)}
            onChange={(e) => setNumField('refundFee', Math.min(100, Math.max(0, Number(e.target.value) || 0)))}
          />
        </div>
      </div>
    </SectionCard>
  )
}
