import { Input, SecretInput } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

const events = [
  ['critical', '严重告警'], ['warning', '一般告警'],
  ['sub_diverse', '订阅来源异常', 'critical'], ['sub_frequent', '订阅高频拉取', 'warning'],
  ['offline', '离线', 'critical'], ['restart_loop', '重启熔断及恢复', 'critical'], ['expired', '已过期', 'critical'],
  ['high_cpu', 'CPU 高负载', 'warning'], ['high_mem', '内存高负载', 'warning'], ['disk_full', '磁盘使用率高', 'warning'],
  ['expiring', '即将到期', 'warning'], ['traffic_threshold', '流量超限预警', 'warning'],
] as const
const channels = [['telegram', 'Telegram'], ['email', '邮件'], ['webhook', 'Webhook']] as const
type Routes = Record<string, string[]>
const defaultTemplate = '{"type":"{{type}}","level":"{{level}}","message":"{{message}}"}'

export function OpsRoutingSettings({ settings, onChange }: {
  settings: Record<string, string>
  onChange: (key: string, value: string) => void
}) {
  let routes: Routes = {}
  try { routes = JSON.parse(settings.alert_routes || '{}') || {} } catch { /* invalid config can be replaced */ }
  const setRoute = (name: string, targets?: string[]) => {
    const next = { ...routes }
    if (targets) next[name] = targets
    else delete next[name]
    onChange('alert_routes', JSON.stringify(next))
  }
  return <>
    <div className="sys87-field sys87-full">
      <h3>告警分流</h3>
      <p>先选级别，再按需单独设置事件。单独设置优先，未选渠道时只在面板提示。关闭自定义后沿用级别或原有通知策略。</p>
      <p>邮件和 Webhook 在告警首次出现时发送。Telegram 的设备到期提醒和流量提醒仍遵循单机开关与发送周期。</p>
    </div>
    <div className="sys87-field">
      <Label htmlFor="ops-mail">运维邮箱</Label>
      <Input id="ops-mail" type="email" placeholder="使用已配置的 SMTP" value={settings.alert_email || ''} onChange={e => onChange('alert_email', e.target.value)} />
    </div>
    <div className="sys87-field">
      <Label htmlFor="ops-webhook">Webhook 地址</Label>
      <SecretInput id="ops-webhook" autoComplete="new-password" placeholder="公网 HTTPS 地址" value={settings.alert_webhook_url || ''} onChange={e => onChange('alert_webhook_url', e.target.value)} />
    </div>
    <div className="sys87-field sys87-full">
      <Label htmlFor="ops-json">Webhook JSON 模板</Label>
      <Textarea id="ops-json" rows={3} placeholder={defaultTemplate} value={settings.alert_webhook_template || ''} onChange={e => onChange('alert_webhook_template', e.target.value)} />
      <small>留空使用默认模板。字符串中可用 {'{{type}}'}、{'{{level}}'}、{'{{message}}'}。请勿在模板内填写密钥。</small>
    </div>
    {events.map(([name, title, level]) => {
      const targets = routes[name]
      const inherited = level && routes[level]
      return <div key={name} className="sys87-field">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor={'ops-'+name}>{title}{level ? (level === 'critical' ? '（严重）' : '（一般）') : ''}</Label>
          <Switch id={'ops-'+name} checked={!!targets} onCheckedChange={on => setRoute(name, on ? inherited || [] : undefined)} />
        </div>
        {targets ? <div className="flex flex-wrap gap-3" role="group" aria-label={title + '渠道'}>
          {channels.map(([key, label]) => <label key={key} className="inline-flex items-center gap-1">
            <input type="checkbox" checked={targets.includes(key)} onChange={e => setRoute(name, e.target.checked ? [...targets,key] : targets.filter(v => v !== key))} />
            {label}
          </label>)}
        </div> : <small>{inherited ? '沿用级别设置' : '沿用原有通知策略'}</small>}
      </div>
    })}
  </>
}
