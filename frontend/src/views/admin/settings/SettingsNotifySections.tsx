/**
 * [INPUT]: depends on react, @heroui/react Button/Input/Switch/TextArea, apiPost/apiPut, appToast
 * [OUTPUT]: exports SmtpSection, TelegramSection, and MonitorAlertsSection for AdminSettingsView
 * [POS]: Notification, Bot, Ops Restart Circuit-Breaker & Alert sections inside AdminSettingsView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useState } from 'react'
import { Button, Input, Switch, TextArea } from '@heroui/react'
import { Plus, Send, Trash2 } from 'lucide-react'
import { apiPost, apiPut } from '@/api/client'
import { SectionCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'

export interface TelegramCustomCmd {
  id: number
  command: string
  description: string
  response: string
}

export function SmtpSection({
  form,
  setFormField,
}: {
  form: Record<string, any>
  setFormField: (k: string, v: any) => void
}) {
  const [testEmail, setTestEmail] = useState('')
  const [testing, setTesting] = useState(false)

  return (
    <SectionCard title="SMTP 邮件服务" subtitle="注册验证、密码找回与业务提醒邮箱通道">
      <div className="space-y-4 text-xs">
        <div className="flex items-center justify-between rounded-xl bg-surface-secondary/40 p-3">
          <div>
            <div className="font-medium text-foreground">开启业务提醒邮件（到期/流量不足）</div>
            <div className="text-[11px] text-muted">验证与重置密码邮件始终可用，不依赖此总开关</div>
          </div>
          <Switch
            isSelected={form.business_email_enabled === '1'}
            onChange={(v) => setFormField('business_email_enabled', v ? '1' : '0')}
            aria-label="业务提醒邮件"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block font-medium text-muted">SMTP 主机</label>
            <Input value={form.smtp_host || ''} onChange={(e) => setFormField('smtp_host', e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">SMTP 端口</label>
            <Input value={form.smtp_port || ''} onChange={(e) => setFormField('smtp_port', e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">加密方式</label>
            <select
              value={form.smtp_security || 'auto'}
              onChange={(e) => setFormField('smtp_security', e.target.value)}
              className="h-9 w-full rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
            >
              <option value="auto">自动</option>
              <option value="ssl">SSL/TLS</option>
              <option value="starttls">STARTTLS</option>
              <option value="none">无</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">SMTP 用户</label>
            <Input value={form.smtp_user || ''} onChange={(e) => setFormField('smtp_user', e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">SMTP 密码</label>
            <Input type="password" value={form.smtp_pass || ''} onChange={(e) => setFormField('smtp_pass', e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">发件人地址</label>
            <Input value={form.smtp_from || ''} onChange={(e) => setFormField('smtp_from', e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block font-medium text-muted">发件人名称</label>
            <Input value={form.smtp_from_name || ''} onChange={(e) => setFormField('smtp_from_name', e.target.value)} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-separator pt-3">
          <Input
            value={testEmail}
            onChange={(e) => setTestEmail(e.target.value)}
            placeholder="测试收件人邮箱"
            className="w-64"
          />
          <Button
            size="sm"
            variant="secondary"
            isPending={testing}
            onPress={async () => {
              if (!testEmail.trim()) {
                appToast.warning('请填写测试收件人')
                return
              }
              setTesting(true)
              try {
                await apiPost('/api/admin/settings/test-smtp', { to: testEmail.trim() })
                appToast.success('测试邮件已发送')
              } catch (e: any) {
                appToast.error(e?.message || '发送失败')
              } finally {
                setTesting(false)
              }
            }}
          >
            <Send className="h-3.5 w-3.5" />
            发送测试邮件
          </Button>
        </div>
      </div>
    </SectionCard>
  )
}

export function TelegramSection({
  form,
  setFormField,
  nums,
  setNumField,
  customCmds,
  setCustomCmds,
  opsCandidates,
  opsEffective,
  reloadOps,
  tgTplMeta,
  envLocked,
}: {
  form: Record<string, any>
  setFormField: (k: string, v: any) => void
  nums: any
  setNumField: (k: string, v: any) => void
  customCmds: TelegramCustomCmd[]
  setCustomCmds: (cmds: TelegramCustomCmd[]) => void
  opsCandidates: any[]
  opsEffective: number
  reloadOps: () => Promise<void>
  tgTplMeta: { key: string; name: string; body: string; vars?: { key: string; desc: string }[] }[]
  envLocked: (k: string) => boolean
}) {
  const [subTab, setSubTab] = useState<'bot' | 'alerts' | 'commands' | 'ops' | 'templates'>('bot')
  const [testingTg, setTestingTg] = useState(false)
  const [testingOps, setTestingOps] = useState(false)
  const [tplKey, setTplKey] = useState('sub')

  const curTpl = tgTplMeta.find((t) => t.key === tplKey) || tgTplMeta[0]
  const tplField = `tg_tpl_${tplKey}`

  return (
    <SectionCard
      title="Telegram Bot 与通知"
      extra={
        <div className="flex flex-wrap gap-1 rounded-full bg-surface-secondary p-0.5 text-[11px]">
          {(
            [
              ['bot', '基础连接'],
              ['alerts', '提醒规则'],
              ['commands', '自定义指令'],
              ['ops', '运维熔断告警'],
              ['templates', '消息模板'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setSubTab(k)}
              className={`cursor-pointer rounded-full px-2.5 py-0.5 font-medium ${
                subTab === k ? 'bg-segment text-segment-foreground shadow-xs' : 'text-muted'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      }
    >
      <div className="text-xs">
        {subTab === 'bot' ? (
          <div className="space-y-3">
            <div>
              <label className="mb-1 block font-medium text-muted">Bot Token（在 @BotFather 申请，清空并保存即停用）</label>
              <Input
                type="password"
                disabled={envLocked('telegram_bot_token')}
                value={form.telegram_bot_token || ''}
                onChange={(e) => setFormField('telegram_bot_token', e.target.value)}
                placeholder="123456:ABC...；*** 表示已设置"
              />
            </div>
            {form.telegram_bot_username ? (
              <div className="text-muted">当前 Bot：@{form.telegram_bot_username}</div>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              isPending={testingTg}
              onPress={async () => {
                setTestingTg(true)
                try {
                  const data = await apiPost<any>('/api/admin/settings/test-telegram', {
                    token: form.telegram_bot_token,
                  })
                  if (data?.username) setFormField('telegram_bot_username', data.username)
                  appToast.success(data?.sent ? `Bot @${data.username} 正常，测试消息已发送` : 'Bot 连接正常')
                } catch (e: any) {
                  appToast.error(e?.message || '连接失败')
                } finally {
                  setTestingTg(false)
                }
              }}
            >
              测试连接
            </Button>
          </div>
        ) : subTab === 'alerts' ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium text-muted">到期提前提醒（1–30 天）</label>
              <Input
                type="number"
                min={1}
                max={30}
                value={String(nums.notifyExpiryDays)}
                onChange={(e) => setNumField('notifyExpiryDays', Math.min(30, Math.max(1, Number(e.target.value) || 3)))}
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-muted">流量不足剩余阈值（1–50 %）</label>
              <Input
                type="number"
                min={1}
                max={50}
                value={String(nums.notifyTrafficPct)}
                onChange={(e) => setNumField('notifyTrafficPct', Math.min(50, Math.max(1, Number(e.target.value) || 20)))}
              />
            </div>
          </div>
        ) : subTab === 'commands' ? (
          <div className="space-y-3">
            <div className="space-y-2">
              {customCmds.map((cmd, idx) => (
                <div key={cmd.id} className="space-y-2 rounded-xl border border-border bg-surface-secondary/40 p-3">
                  <div className="flex flex-wrap gap-2">
                    <Input
                      value={cmd.command}
                      maxLength={32}
                      placeholder="指令名（不含 /）"
                      onChange={(e) => {
                        const next = [...customCmds]
                        next[idx] = { ...cmd, command: e.target.value }
                        setCustomCmds(next)
                      }}
                      className="w-40"
                    />
                    <Input
                      value={cmd.description}
                      placeholder="菜单描述"
                      onChange={(e) => {
                        const next = [...customCmds]
                        next[idx] = { ...cmd, description: e.target.value }
                        setCustomCmds(next)
                      }}
                      className="flex-1"
                    />
                    <Button
                      size="sm"
                      variant="danger-soft"
                      onPress={() => setCustomCmds(customCmds.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  <TextArea
                    rows={2}
                    value={cmd.response}
                    placeholder="回复内容（支持 {{site}} {{username}} {{panel}}）"
                    onChange={(e) => {
                      const next = [...customCmds]
                      next[idx] = { ...cmd, response: e.target.value }
                      setCustomCmds(next)
                    }}
                  />
                </div>
              ))}
            </div>
            <Button
              size="sm"
              variant="outline"
              isDisabled={customCmds.length >= 20}
              onPress={() =>
                setCustomCmds([...customCmds, { id: Date.now(), command: '', description: '', response: '' }])
              }
            >
              <Plus className="h-3.5 w-3.5" />
              添加自定义指令（最多 20 条）
            </Button>
          </div>
        ) : subTab === 'ops' ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span>启用节点异常反复重启熔断告警</span>
              <Switch
                isSelected={nums.restartAlertOn}
                onChange={(v) => setNumField('restartAlertOn', v)}
                aria-label="熔断告警"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium text-muted">统计窗口（分钟）</label>
                <Input
                  type="number"
                  min={5}
                  max={360}
                  value={String(nums.restartWindowMin)}
                  onChange={(e) => setNumField('restartWindowMin', Number(e.target.value) || 30)}
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-muted">触发次数阈值</label>
                <Input
                  type="number"
                  min={2}
                  max={50}
                  value={String(nums.restartCount)}
                  onChange={(e) => setNumField('restartCount', Number(e.target.value) || 5)}
                />
              </div>
            </div>
            <div>
              <div className="mb-1.5 font-medium text-muted">告警接收人（自动保存，需绑定 Telegram）</div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {opsCandidates.map((c) => (
                  <label
                    key={c.user_id}
                    className={`flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2 ${
                      c.on ? 'border-accent/50 bg-accent-soft/45' : 'border-border bg-surface-secondary/40'
                    }`}
                  >
                    <span>
                      <strong>{c.username}</strong> (@{c.tg_name})
                    </span>
                    <input
                      type="checkbox"
                      checked={Boolean(c.on)}
                      onChange={async (e) => {
                        try {
                          await apiPut(`/api/admin/ops-recipients/${c.user_id}`, { on: e.target.checked })
                          await reloadOps()
                        } catch (err: any) {
                          appToast.error(err?.message || '更新失败')
                        }
                      }}
                    />
                  </label>
                ))}
              </div>
            </div>
            <div>
              <label className="mb-1 block font-medium text-muted">额外群/频道 chat_id（逗号分隔）</label>
              <Input
                value={form.alert_ops_extra_chats || ''}
                onChange={(e) => setFormField('alert_ops_extra_chats', e.target.value)}
              />
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                isPending={testingOps}
                isDisabled={!opsEffective}
                onPress={async () => {
                  setTestingOps(true)
                  try {
                    const d = await apiPost<any>('/api/admin/ops-recipients/test', {})
                    appToast.success(`测试告警已发送给 ${d?.sent || 0} 个会话`)
                  } catch (e: any) {
                    appToast.error(e?.message || '发送失败')
                  } finally {
                    setTestingOps(false)
                  }
                }}
              >
                发送测试告警
              </Button>
              <span className="text-muted">当前共 {opsEffective} 个有效接收会话</span>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={tplKey}
                onChange={(e) => setTplKey(e.target.value)}
                className="h-9 rounded-xl border border-field-border bg-field-background px-3 text-xs text-field-foreground"
              >
                {tgTplMeta.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.name}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                variant="outline"
                onPress={() => curTpl && setFormField(tplField, curTpl.body)}
              >
                载入内置默认
              </Button>
              <Button size="sm" variant="outline" onPress={() => setFormField(tplField, '')}>
                清空覆盖
              </Button>
            </div>
            <TextArea
              rows={8}
              value={form[tplField] || ''}
              onChange={(e) => setFormField(tplField, e.target.value)}
              placeholder="留空则跟随系统内置模板"
            />
          </div>
        )}
      </div>
    </SectionCard>
  )
}

export function MonitorAlertsSection({
  nums,
  setNumField,
}: {
  nums: any
  setNumField: (k: string, v: any) => void
}) {
  return (
    <SectionCard title="监控告警阈值" subtitle="超过以下阈值且连续命中指定次数时触发告警">
      <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
        <div>
          <label className="mb-1 block font-medium text-muted">CPU 告警 (%)</label>
          <Input
            type="number"
            min={1}
            max={100}
            value={String(nums.alertCpu)}
            onChange={(e) => setNumField('alertCpu', Number(e.target.value) || 90)}
          />
        </div>
        <div>
          <label className="mb-1 block font-medium text-muted">内存告警 (%)</label>
          <Input
            type="number"
            min={1}
            max={100}
            value={String(nums.alertMem)}
            onChange={(e) => setNumField('alertMem', Number(e.target.value) || 90)}
          />
        </div>
        <div>
          <label className="mb-1 block font-medium text-muted">磁盘告警 (%)</label>
          <Input
            type="number"
            min={1}
            max={100}
            value={String(nums.alertDisk)}
            onChange={(e) => setNumField('alertDisk', Number(e.target.value) || 85)}
          />
        </div>
        <div>
          <label className="mb-1 block font-medium text-muted">连续命中次数</label>
          <Input
            type="number"
            min={1}
            max={10}
            value={String(nums.alertStreak)}
            onChange={(e) => setNumField('alertStreak', Math.min(10, Math.max(1, Number(e.target.value) || 2)))}
          />
        </div>
      </div>
    </SectionCard>
  )
}
