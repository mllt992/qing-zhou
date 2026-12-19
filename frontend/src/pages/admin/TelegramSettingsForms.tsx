import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'

export const TELEGRAM_COMMANDS = 'telegram_custom_commands'
interface Command { command: string; description: string; response: string }
export interface TelegramTemplate { key: string; name: string; body: string; vars?: { key: string; desc: string }[] }
const reserved = new Set(['start','help','sub','plan','plans','traffic','status','unbind'])
function parse(raw: string): Command[] {
  const rows = raw.trim() ? JSON.parse(raw) : []
  if (!Array.isArray(rows) || rows.some(x => !x || ['command','description','response'].some(k => typeof x[k] !== 'string'))) throw new Error('已保存的指令格式错误，未覆盖原值。')
  return rows
}
export function normalizeTelegramCommands(raw: string): string {
  const rows = parse(raw)
  if (rows.length > 20) throw new Error('最多 20 条 Telegram 指令')
  const seen = new Set<string>()
  return JSON.stringify(rows.flatMap((row, i) => {
    const command = row.command.trim().replace(/^\//, '').toLowerCase()
    const description = row.description.trim(), response = row.response.trim()
    if (!command && !description && !response) return []
    if (!/^[a-z0-9_]{1,32}$/.test(command)) throw new Error(`第 ${i + 1} 条指令名称须为 1–32 个字母、数字或下划线`)
    if (reserved.has(command)) throw new Error(`/${command} 是内置指令，不能覆盖`)
    if (seen.has(command)) throw new Error(`自定义指令 /${command} 重复`)
    if (!description || [...description].length > 256) throw new Error(`/${command} 的菜单说明须为 1–256 个字符`)
    if (!response || [...response].length > 4096) throw new Error(`/${command} 的回复须为 1–4096 个字符`)
    seen.add(command)
    return [{ command, description, response }]
  }))
}
const fields = { command: '指令名称', description: '菜单说明', response: '回复内容' } as const
export function TelegramSettingsForms({ settings, templates, locked, onChange }: {
  settings: Record<string, any>; templates: TelegramTemplate[]; locked: Set<string>; onChange: (key: string, value: string) => void
}) {
  const [selected, setSelected] = useState('')
  let rows: Command[] = [], error = false
  try { rows = parse(String(settings[TELEGRAM_COMMANDS] ?? '')) } catch { error = true }
  const template = templates.find(t => t.key === selected) || templates[0]
  const templateKey = template ? 'tg_tpl_' + template.key : ''
  const body = String(settings[templateKey] || '')
  const update = (next: Command[]) => onChange(TELEGRAM_COMMANDS, JSON.stringify(next))
  return <>
    <section className="sys87-panel">
      <div className="sys87-head"><div><h2>Telegram 自定义指令</h2><p>保存后同步到机器人菜单。支持固定回复及 {'{{site}}、{{username}}、{{panel}}、{{panel_link}}'} 占位符。</p></div></div>
      {error ? <p role="alert">已保存的指令格式错误，未覆盖原值。</p> : <>
        <div className="space-y-3">{rows.map((row, index) => <fieldset key={index} className="grid gap-2 rounded-md border p-3 sm:grid-cols-2" disabled={locked.has(TELEGRAM_COMMANDS)}>
          <legend className="text-xs">第 {index + 1} 条指令</legend>
          {(Object.keys(fields) as (keyof Command)[]).map(key => {
            const set = (value: string) => update(rows.map((item, i) => i === index ? { ...item, [key]: value } : item))
            return <label key={key} className={'grid gap-1 text-xs ' + (key === 'response' ? 'sm:col-span-2' : '')}>{fields[key]}
              {key === 'response' ? <Textarea value={row[key]} rows={3} onChange={e => set(e.target.value)} /> : <Input value={row[key]} onChange={e => set(e.target.value)} />}
            </label>
          })}
          <Button size="sm" variant="outline" className="justify-self-start" onClick={() => update(rows.filter((_, i) => i !== index))}>删除第 {index + 1} 条</Button>
        </fieldset>)}</div>
        <Button size="sm" variant="outline" disabled={locked.has(TELEGRAM_COMMANDS) || rows.length >= 20} onClick={() => update([...rows, { command:'', description:'', response:'' }])}>添加自定义指令</Button>
      </>}
    </section>
    <section className="sys87-panel">
      <div className="sys87-head"><div><h2>Telegram 消息模板</h2><p>留空使用内置模板；预览仅在本页显示，不会发送消息。</p></div></div>
      {template ? <div className="space-y-3">
        <label className="grid gap-1 text-xs">模板<Select value={template.key} onChange={e => setSelected(e.target.value)}>{templates.map(t => <option value={t.key} key={t.key}>{t.name}</option>)}</Select></label>
        <label className="grid gap-1 text-xs">模板正文<Textarea value={body} disabled={locked.has(templateKey)} rows={6} onChange={e => onChange(templateKey, e.target.value)} placeholder={template.body} /></label>
        {template.vars?.length ? <p className="text-xs">{template.vars.map(v => `{{${v.key}}} ${v.desc}`).join(' · ')}</p> : null}
        <Button size="sm" variant="outline" disabled={locked.has(templateKey) || !body} onClick={() => onChange(templateKey, '')}>恢复内置模板</Button>
        <div><h3 className="mb-1 text-xs font-semibold">文本预览（占位符以示例值替换）</h3><pre className="whitespace-pre-wrap break-words text-xs">{(body || template.body).replace(/\{\{(\w+)\}\}/g, (_, key) => key === 'site' ? '轻舟示例站' : key === 'username' ? '示例用户' : `[${key} 示例]`)}</pre></div>
      </div> : <p role="status">模板目录不可用，请刷新后重试。</p>}
    </section>
  </>
}
