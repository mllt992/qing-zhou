/**
 * [INPUT]: depends on react, @heroui/react Button/Input/Switch/TextArea, apiGet/apiPost, appToast
 * [OUTPUT]: exports CertSection, SecuritySection, TemplateSection, RuntimeSection, UpdateTokenSection
 * [POS]: Cert, Security, Subscription Template, Runtime & Update Token sections inside AdminSettingsView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useState } from 'react'
import { Button, Input, Switch, TextArea } from '@heroui/react'
import { RefreshCw } from 'lucide-react'
import { apiGet, apiPost } from '@/api/client'
import { SectionCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'

export function CertSection({
  form,
  setFormField,
}: {
  form: Record<string, any>
  setFormField: (k: string, v: any) => void
}) {
  const [testingCf, setTestingCf] = useState(false)
  const [zones, setZones] = useState<string[] | null>(null)

  return (
    <SectionCard title="证书与 ACME (Cloudflare DNS)" subtitle="用于自动签发、续期泛域名证书及写入灰云子域名解析">
      <div className="space-y-4 text-xs">
        <div>
          <label className="mb-1 block font-medium text-muted">Cloudflare API Token（需 Zone·DNS·Edit 与 Zone·Read 权限）</label>
          <div className="flex flex-wrap gap-2">
            <Input
              type="password"
              value={form.cf_api_token || ''}
              onChange={(e) => setFormField('cf_api_token', e.target.value)}
              placeholder="留空未配置；*** 表示已加密保存"
              className="flex-1"
            />
            <Button
              size="sm"
              variant="secondary"
              isPending={testingCf}
              onPress={async () => {
                setTestingCf(true)
                try {
                  const res = await apiPost<any>('/api/admin/settings/test-cf-token', {
                    cf_api_token: form.cf_api_token || '',
                  })
                  const list = (res?.zones || []).map((z: any) => z.name).filter(Boolean)
                  setZones(list)
                  appToast.success(list.length ? `验证通过，可用域名 ${list.length} 个` : 'Token 有效，暂无可用区域')
                } catch (e: any) {
                  appToast.error(e?.message || '验证失败')
                } finally {
                  setTestingCf(false)
                }
              }}
            >
              测试 Token
            </Button>
          </div>
          {zones !== null ? (
            <div className="mt-1.5 text-accent">
              {zones.length ? `可用区域：${zones.join('、')}` : '未检测到活跃域名区域'}
            </div>
          ) : null}
        </div>
        <div>
          <label className="mb-1 block font-medium text-muted">ACME 账号邮箱（可选，接收到期提醒）</label>
          <Input value={form.acme_email || ''} onChange={(e) => setFormField('acme_email', e.target.value)} />
        </div>
      </div>
    </SectionCard>
  )
}

export function SecuritySection({
  nums,
  setNumField,
}: {
  nums: any
  setNumField: (k: string, v: any) => void
}) {
  return (
    <SectionCard title="出口安全防护" subtitle="阻断节点访问内网网段、回环地址与云厂商元数据">
      <div className="flex items-center justify-between text-xs">
        <div className="max-w-xl space-y-1">
          <div className="font-semibold text-foreground">阻断内网 / 元数据 (127.0.0.1 / 10.* / 192.168.* / 169.254.*)</div>
          <div className="leading-relaxed text-muted">
            开启后，代理流量经域名解析后仍会被校验目标 IP，防止用户借节点访问内网服务或读取云凭证；保存后自动下发全部节点。
          </div>
        </div>
        <Switch
          isSelected={nums.blockPrivate}
          onChange={(v) => setNumField('blockPrivate', v)}
          aria-label="阻断内网"
        />
      </div>
    </SectionCard>
  )
}

export function TemplateSection({
  form,
  setFormField,
}: {
  form: Record<string, any>
  setFormField: (k: string, v: any) => void
}) {
  const [loadingTpl, setLoadingTpl] = useState(false)

  async function loadDefault(which: 'clash' | 'singbox') {
    setLoadingTpl(true)
    try {
      const defaults = await apiGet<any>('/api/admin/settings/default-templates')
      if (which === 'clash') setFormField('sub_clash_template', defaults?.clash || '')
      else setFormField('sub_singbox_template', defaults?.singbox || '')
      appToast.success('已载入内置默认模板')
    } catch (e: any) {
      appToast.error(e?.message || '载入失败')
    } finally {
      setLoadingTpl(false)
    }
  }

  return (
    <SectionCard title="订阅客户端模板" subtitle="Clash YAML、sing-box JSON 与自定义订阅响应头">
      <div className="space-y-4 text-xs">
        <div className="flex items-center justify-between rounded-xl bg-surface-secondary/40 p-3">
          <span>Clash 订阅默认开启 udp: true（egress 阻断 UDP 时仍强制关闭）</span>
          <Switch
            isSelected={form.sub_clash_udp !== '0' && form.sub_clash_udp !== 'false'}
            onChange={(v) => setFormField('sub_clash_udp', v ? '1' : '0')}
            aria-label="Clash UDP"
          />
        </div>

        <div>
          <label className="mb-1 block font-medium text-muted">自定义订阅响应头（每行 Header: value）</label>
          <TextArea
            rows={3}
            value={form.sub_custom_headers || ''}
            onChange={(e) => setFormField('sub_custom_headers', e.target.value)}
            placeholder="profile-web-page-url: https://example.com"
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="font-medium text-muted">Clash 模板 (YAML)</label>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" isPending={loadingTpl} onPress={() => void loadDefault('clash')}>
                载入内置默认
              </Button>
              <Button size="sm" variant="outline" onPress={() => setFormField('sub_clash_template', '')}>
                清空覆盖
              </Button>
            </div>
          </div>
          <TextArea
            rows={7}
            value={form.sub_clash_template || ''}
            onChange={(e) => setFormField('sub_clash_template', e.target.value)}
            placeholder="留空则使用系统内置默认模板"
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="font-medium text-muted">sing-box 模板 (JSON)</label>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" isPending={loadingTpl} onPress={() => void loadDefault('singbox')}>
                载入内置默认
              </Button>
              <Button size="sm" variant="outline" onPress={() => setFormField('sub_singbox_template', '')}>
                清空覆盖
              </Button>
            </div>
          </div>
          <TextArea
            rows={7}
            value={form.sub_singbox_template || ''}
            onChange={(e) => setFormField('sub_singbox_template', e.target.value)}
            placeholder="留空则使用系统内置默认模板"
          />
        </div>
      </div>
    </SectionCard>
  )
}

export function RuntimeSection({
  nums,
  setNumField,
  envLocked,
}: {
  nums: any
  setNumField: (k: string, v: any) => void
  envLocked: (k: string) => boolean
}) {
  const [rebuilding, setRebuilding] = useState(false)

  return (
    <SectionCard title="采集与同步频率" subtitle="探针采样、流量统计与健康对账周期">
      <div className="space-y-4 text-xs">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block font-medium text-muted">探针采集间隔（秒）</label>
            <Input
              type="number"
              min={30}
              max={3600}
              disabled={envLocked('monitor_probe_interval_seconds')}
              value={String(nums.probeIntervalSeconds)}
              onChange={(e) => setNumField('probeIntervalSeconds', Math.max(30, Number(e.target.value) || 60))}
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">流量统计间隔（分钟）</label>
            <Input
              type="number"
              min={1}
              max={60}
              disabled={envLocked('singbox_stats_interval_minutes')}
              value={String(nums.statsIntervalMinutes)}
              onChange={(e) => setNumField('statsIntervalMinutes', Math.max(1, Number(e.target.value) || 10))}
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">完整健康检查（分钟）</label>
            <Input
              type="number"
              min={10}
              max={1440}
              disabled={envLocked('singbox_reconcile_interval_minutes')}
              value={String(nums.reconcileIntervalMinutes)}
              onChange={(e) => setNumField('reconcileIntervalMinutes', Math.max(10, Number(e.target.value) || 60))}
            />
          </div>
        </div>

        <div className="flex items-center justify-between rounded-2xl border border-border bg-surface-secondary/40 p-3.5">
          <div>
            <div className="font-semibold text-foreground">手动重建节点配置</div>
            <div className="text-[11px] text-muted">立即重新生成并向所有在线服务器推送最新配置</div>
          </div>
          <Button
            size="sm"
            variant="secondary"
            isPending={rebuilding}
            onPress={async () => {
              setRebuilding(true)
              try {
                await apiPost('/api/admin/rebuild')
                appToast.success('配置已重建并排队下发')
              } catch (e: any) {
                appToast.error(e?.message || '重建失败')
              } finally {
                setRebuilding(false)
              }
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重建 sing-box 配置
          </Button>
        </div>
      </div>
    </SectionCard>
  )
}

export function UpdateTokenSection({
  form,
  setFormField,
  envLocked,
}: {
  form: Record<string, any>
  setFormField: (k: string, v: any) => void
  envLocked: (k: string) => boolean
}) {
  return (
    <SectionCard title="在线更新 (GitHub API Token)" subtitle="用于将 GitHub Releases 接口匿名 60次/h 额度提升至 5000次/h">
      <div className="space-y-2 text-xs">
        <Input
          type="password"
          disabled={envLocked('update_github_token')}
          value={form.update_github_token || ''}
          onChange={(e) => setFormField('update_github_token', e.target.value)}
          placeholder="可选；无权限公开仓库即可，*** 表示已保存"
        />
        <p className="text-muted">清空并保存即可恢复匿名调用。如果由环境变量 QZ_UPDATE_GITHUB_TOKEN 指定则锁定不可改。</p>
      </div>
    </SectionCard>
  )
}
