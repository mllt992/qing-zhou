import { audienceLabel, type RoutingAudience } from '@/lib/routingPreview'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Route } from 'lucide-react'
import { apiPost } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'

interface Result {
  audience?: RoutingAudience
  rule: number
  tier: string
  policy_id?: number
  name: string
  before_block?: boolean
  action: string
  outbound?: string
  reason: string
  unresolved: string[]
}

const layers: Record<string,string> = {admin_locked:'管理员强制', user:'个人规则', admin_optional:'系统可选', template:'订阅模板'}
const outbounds: Record<string,string> = {direct:'直连', proxy:'代理', ai:'AI 节点'}

export function RoutingTrace({admin=false}: {admin?:boolean}) {
  const request = useRef<AbortController|null>(null)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [result,setResult] = useState<Result|null>(null)

  useEffect(() => () => request.current?.abort(), [])
  const clear = () => {
    request.current?.abort()
    request.current = null
    setBusy(false)
    setResult(null)
    setError('')
  }
  const submit = async (event:FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (request.current) return
    clear()
    const fields = new FormData(event.currentTarget)
    const value = (key:string) => String(fields.get(key) ?? '').trim()
    const domain = value('domain')
    const ip = value('ip')
    const port = value('port')
    const user = admin && value('user_id')
    if (!domain && !ip && !port) return setError('请填写域名、IP 或端口。')
    if (user && (!Number.isSafeInteger(+user) || +user < 1)) return setError('请填写有效的用户编号。')
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    try {
      const data = await apiPost<Result>(admin ? '/api/admin/routing/trace' : '/api/user/routing/trace', {
        domain, ip, network:value('network'), profile:value('profile'),
        ...(port ? {port:+port} : {}), ...(user ? {user_id:+user} : {}),
      }, {signal:controller.signal})
      if (controller.signal.aborted) return
      if (!data?.reason || !Array.isArray(data.unresolved)) throw new Error('没有收到有效的测试结果。')
      setResult(data)
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '测试失败，请重试。')
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(false)
      }
    }
  }
  return (
    <Sheet onOpenChange={open => { if (!open) clear() }}>
      <SheetTrigger asChild>
        <Button variant="outline" size="sm"><Route className="size-3.5" /> 规则测试</Button>
      </SheetTrigger>
      <SheetContent size="sm">
        <SheetHeader>
          <SheetTitle>规则命中测试</SheetTitle>
          <SheetDescription>按 sing-box 订阅顺序模拟普通连接。无需连接目标，也不会发起 DNS 查询。</SheetDescription>
        </SheetHeader>
        <SheetBody className="space-y-4 text-sm">
          <form onSubmit={submit} onChange={clear} className="grid gap-3">
            {admin && <label className="grid gap-1">用户编号<Input type="number" name="user_id" min={1} placeholder="留空使用当前账号" /></label>}
            <label className="grid gap-1">目标域名<Input name="domain" maxLength={253} placeholder="docs.example.org" /></label>
            <label className="grid gap-1">目标 IP<Input name="ip" maxLength={45} placeholder="IPv4 或 IPv6" /></label>
            <div className="grid grid-cols-2 gap-3">
              <label className="grid min-w-0 gap-1">目标端口<Input name="port" type="number" min={1} max={65535} placeholder="1 至 65535" /></label>
              <label className="grid min-w-0 gap-1">传输协议<Select name="network"><option value="tcp">TCP</option><option value="udp">UDP</option></Select></label>
            </div>
            <label className="grid gap-1">代理范围<Select name="profile">
              <option value="cn-direct">国内直连</option>
              <option value="legacy">默认规则</option>
              <option value="proxy-all">全部代理</option>
            </Select></label>
            <Button type="submit" disabled={busy}>{busy ? '测试中…' : '开始测试'}</Button>
          </form>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          {result && (
            <section role="status" className="space-y-2 rounded-lg border border-border p-3 [overflow-wrap:anywhere]">
              <h3 className="font-semibold">
                {result.unresolved.length ? '预计动作' : '最终动作'} · {result.action === 'reject' ? '拒绝' : (outbounds[result.outbound ?? ''] ?? result.outbound ?? '默认出站')}
              </h3>
              <p>{layers[result.tier] ?? result.tier} · {result.name}{result.policy_id && ' #' + result.policy_id}</p>
              {result.audience && <p>适用范围 · {audienceLabel(result.audience)}</p>}
              <p>{result.rule > 0 ? '第 ' + result.rule + ' 条' : '默认出站'}{result.before_block && ' · 模板拦截前放行'}</p>
              <p>{result.reason}</p>
              {result.unresolved.length > 0 && (
                <div className="space-y-1 border-t border-border pt-2 text-xs text-muted-foreground">
                  <p>以下前置规则尚不能判定，实际结果请在客户端核对。</p>
                  {result.unresolved.map(line => <p key={line}>{line}</p>)}
                </div>
              )}
            </section>
          )}
        </SheetBody>
      </SheetContent>
    </Sheet>
  )
}
