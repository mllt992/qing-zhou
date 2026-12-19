import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost, apiPut } from '@/api'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input, SecretInput } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { LoadingState } from '@/components/shared/EmptyState'
import { useToast } from '@/contexts/ToastContext'
import { fmtBytes } from '@/utils/format'

type Provider = 'oci' | 'cloudflare'
interface ProviderView {
  provider: Provider
  configured: boolean
  limit: number
  tenancy_ocid?: string
  user_ocid?: string
  fingerprint?: string
  region?: string
  private_key_set?: boolean
  account_id?: string
  analytics_token_set?: boolean
}
interface Usage {
  success: boolean
  used: number
  limit: number
  remaining: number
  source: string
  updated_at?: string
  query_end?: string
  warning?: string
  error?: string
}
const names: Record<Provider, string> = { oci: 'Oracle Cloud Infrastructure', cloudflare: 'Cloudflare' }
const defaults: Record<Provider, number> = { oci: 10_000_000_000_000, cloudflare: 100_000 }
const empty = (provider: Provider): ProviderView => ({ provider, configured: false, limit: defaults[provider] })
const formFor = (v: ProviderView): Record<string, string> => v.provider === 'oci'
  ? { tenancy_ocid: v.tenancy_ocid || '', user_ocid: v.user_ocid || '', fingerprint: v.fingerprint || '', region: v.region || '', private_key: '', monthly_limit_bytes: String(v.limit || defaults.oci) }
  : { account_id: v.account_id || '', analytics_token: '', daily_request_limit: String(v.limit || defaults.cloudflare) }

export function AdminUpstreams() {
  const toast = useToast()
  const [views, setViews] = useState<Record<Provider, ProviderView>>({ oci: empty('oci'), cloudflare: empty('cloudflare') })
  const [forms, setForms] = useState<Record<Provider, Record<string, string>>>({ oci: formFor(empty('oci')), cloudflare: formFor(empty('cloudflare')) })
  const [order, setOrder] = useState<Provider[]>(['oci', 'cloudflare'])
  const [show, setShow] = useState<boolean | null>(null)
  const [usage, setUsage] = useState<Partial<Record<Provider, Usage>>>({})
  const [remove, setRemove] = useState<Provider | null>(null)
  const [pending, setPending] = useState('load')
  const [error, setError] = useState('')

  const load = async () => {
    setPending('load')
    setError('')
    try {
      const [items, settings] = await Promise.all([
        apiList<ProviderView>('/api/admin/upstreams'), apiGet<Record<string, string>>('/api/admin/settings'),
      ])
      const oci = items.find(v => v.provider === 'oci') || empty('oci')
      const cloudflare = items.find(v => v.provider === 'cloudflare') || empty('cloudflare')
      setViews({ oci, cloudflare })
      setForms({ oci: formFor(oci), cloudflare: formFor(cloudflare) })
      setOrder(settings?.admin_upstream_balance_order?.split(',')[0] === 'cloudflare' ? ['cloudflare', 'oci'] : ['oci', 'cloudflare'])
      const visible = settings?.admin_upstream_balance_visible
      setShow(visible === 'true' ? true : visible === 'false' ? false : null)
      setUsage({})
    } catch (e: any) { setError(e?.message || '读取上游配置失败') }
    finally { setPending('') }
  }
  useEffect(() => { void load() }, [])

  const run = async (operation: string, task: () => Promise<void>) => {
    if (pending) return
    setPending(operation)
    try { await task() }
    catch (e: any) { toast.error(e?.message || '操作失败') }
    finally { setPending('') }
  }
  const field = (provider: Provider, key: string, label: string, kind: 'text' | 'number' | 'secret' = 'text') => {
    const value = forms[provider][key] ?? ''
    const props = { value, onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForms(previous => ({ ...previous, [provider]: { ...previous[provider], [key]: e.target.value } })) }
    return <label key={key} className="grid gap-1 text-sm">{label}
      {kind === 'secret' ? <SecretInput {...props} placeholder="留空保留已保存值" /> : <Input {...props} type={kind} min={kind === 'number' ? 1 : undefined} />}
    </label>
  }
  const save = (provider: Provider) => run(provider, async () => {
    const key = provider === 'oci' ? 'monthly_limit_bytes' : 'daily_request_limit'
    const limit = Number(forms[provider][key])
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('请输入有效额度')
    const saved = await apiPut<ProviderView>(`/api/admin/upstreams/${provider}`, { ...forms[provider], [key]: limit })
    setViews(prev => ({ ...prev, [provider]: saved }))
    setForms(prev => ({ ...prev, [provider]: formFor(saved) }))
    setUsage(prev => ({ ...prev, [provider]: undefined }))
    toast.success('上游配置已保存')
  })

  return <main className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><h1 className="text-xl font-semibold">上游管理</h1><p className="text-sm text-muted-foreground">查询供应商官方用量，不使用节点流量估算。</p></div><Button asChild variant="outline" size="sm"><Link to="/admin/settings">返回系统管理</Link></Button></div>
    {pending === 'load' ? <LoadingState text="读取上游配置…" /> : error ? <div role="alert">{error} <Button variant="outline" onClick={load}>重试</Button></div> : <>
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div><strong className="text-sm">首页显示上游余额</strong><p className="text-xs text-muted-foreground">仅管理员首页，不影响公开状态页。</p></div>
        <Switch aria-label="首页显示上游余额" disabled={Boolean(pending)} checked={show ?? (views.oci.configured || views.cloudflare.configured)} onCheckedChange={value => void run('visibility', async () => {
          await apiPut('/api/admin/settings', { admin_upstream_balance_visible: String(value) })
          setShow(value)
        })} />
      </Card>
      <div className="grid gap-3 lg:grid-cols-2">{order.map((provider, index) => {
        const v = views[provider], u = usage[provider]
        const measure = (n: number) => provider === 'oci' ? fmtBytes(n) : `${n.toLocaleString()} 次`
        return <Card key={provider} className="flex flex-col gap-3 p-4">
          <header className="flex items-center justify-between gap-2"><div><h2 className="font-semibold">{names[provider]}</h2><p className="text-xs text-muted-foreground">{v.configured ? '已配置' : '未配置'}</p></div>
            <Button variant="ghost" size="icon" disabled={Boolean(pending)} aria-label={`${names[provider]}${index === 0 ? '下移' : '上移'}`} onClick={() => void run('order', async () => {
              const next: Provider[] = [order[1], order[0]]
              await apiPut('/api/admin/settings', { admin_upstream_balance_order: next.join(',') })
              setOrder(next)
            })}>{index === 0 ? <ArrowDown /> : <ArrowUp />}</Button>
          </header>
          {u ? u.success ? <div className="space-y-1 rounded-md bg-muted p-3 text-sm">
            <strong>参考余额：{measure(u.remaining)}</strong><p>已用 {measure(u.used)} / {measure(u.limit)}</p><p className="text-xs text-muted-foreground">{u.source}{u.query_end ? ' · 查询截至 ' + u.query_end : ''}{u.updated_at ? ' · 查询时间 ' + u.updated_at : ''}</p>{u.warning && <p>{u.warning}</p>}
          </div> : <p role="alert">{u.error || '官方接口未返回用量'}</p> : <p className="text-sm text-muted-foreground">{provider === 'oci' ? '按账户实际额度配置；官方用量可能延迟入账。' : '使用具备 Account Analytics Read 的独立 Token，不使用 DNS Token。'}</p>}
          <div className="grid gap-3 sm:grid-cols-2">{provider === 'oci' ? <>
            {field(provider, 'tenancy_ocid', 'Tenancy OCID')}{field(provider, 'user_ocid', 'User OCID')}
            {field(provider, 'fingerprint', 'API Key 指纹')}{field(provider, 'region', '区域')}
            {field(provider, 'monthly_limit_bytes', '月度上限（字节）', 'number')}
            <label className="grid gap-1 text-sm sm:col-span-2">API 私钥
              <textarea autoComplete="off" rows={3} className="rounded-md border bg-background p-2 font-mono text-xs" value={forms.oci.private_key} placeholder={v.private_key_set ? '留空保留已保存的私钥' : '粘贴 API 私钥 PEM'} onChange={e => setForms(prev => ({ ...prev, oci: { ...prev.oci, private_key: e.target.value } }))} />
            </label>
          </> : <>
            {field(provider, 'account_id', 'Account ID')}{field(provider, 'analytics_token', 'Analytics Token', 'secret')}{field(provider, 'daily_request_limit', '每日请求上限', 'number')}
          </>}</div>
          <div className="mt-auto flex flex-wrap gap-2">
            <Button size="sm" disabled={Boolean(pending)} onClick={() => void save(provider)}>保存配置</Button>
            <Button size="sm" variant="outline" disabled={!v.configured || Boolean(pending)} onClick={() => void run(provider, async () => {
              const output = await apiPost<Usage>(`/api/admin/upstreams/${provider}/refresh`, undefined, { timeoutMs: 30_000 })
              setUsage(previous => ({ ...previous, [provider]: output }))
            })}>查询余额</Button>
            {v.configured && <Button size="sm" variant="ghost" disabled={Boolean(pending)} onClick={() => setRemove(provider)}>清除配置</Button>}
          </div>
        </Card>
      })}</div>
    </>}
    <ConfirmDialog open={remove !== null} onOpenChange={open => { if (!open && !pending) setRemove(null) }} destructive loading={Boolean(pending)} title={`清除 ${remove ? names[remove] : ''} 配置？`} description="保存的凭据将被删除，需要重新填写才能查询余额。" confirmText="确认清除" onConfirm={() => {
      if (!remove) return
      return run(remove, async () => {
        await apiDelete(`/api/admin/upstreams/${remove}`)
        setViews(prev => ({ ...prev, [remove]: empty(remove) }))
        setForms(prev => ({ ...prev, [remove]: formFor(empty(remove)) }))
        setUsage(prev => ({ ...prev, [remove]: undefined }))
        setRemove(null)
        toast.success('上游配置已清除')
      })
    }} />
  </main>
}
