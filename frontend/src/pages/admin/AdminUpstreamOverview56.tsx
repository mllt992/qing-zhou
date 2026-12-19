import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiGet, apiList, apiPost } from '@/api'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { fmtBytes } from '@/utils/format'

type Provider = 'oci' | 'cloudflare'
type Entry = { provider: Provider; configured: boolean }
type Usage = { success: boolean; remaining: number; used: number; limit: number; updated_at?: string }
const providerNames: Record<Provider, string> = { oci: 'Oracle Cloud Infrastructure', cloudflare: 'Cloudflare' }

export function AdminUpstreamOverview56() {
  const [providers, setProviders] = useState<Provider[]>([])
  const [states, setStates] = useState<Partial<Record<Provider, 'loading' | 'error' | Usage>>>({})
  const requests = useRef<Partial<Record<Provider, AbortController>>>({})
  useEffect(() => {
    const control = new AbortController()
    Promise.all([
      apiList<Entry>('/api/admin/upstreams', { signal: control.signal }),
      apiGet<Record<string, string>>('/api/admin/settings', { signal: control.signal }),
    ]).then(([entries, settings]) => {
      if (control.signal.aborted || settings?.admin_upstream_balance_visible === 'false') return
      const order: Provider[] = settings?.admin_upstream_balance_order?.split(',')[0] === 'cloudflare'
        ? ['cloudflare', 'oci'] : ['oci', 'cloudflare']
      setProviders(order.filter(p => entries.some(entry => entry.provider === p && entry.configured)))
    }).catch(() => { /* Optional overview card; configuration remains reachable in settings. */ })
    return () => {
      control.abort()
      Object.values(requests.current).forEach(request => request.abort())
      requests.current = {}
    }
  }, [])
  const refresh = async (provider: Provider) => {
    if (requests.current[provider]) return
    const request = new AbortController()
    requests.current[provider] = request
    setStates(previous => ({ ...previous, [provider]: 'loading' }))
    try {
      const usage = await apiPost<Usage>(`/api/admin/upstreams/${provider}/refresh`, undefined, {
        signal: request.signal, timeoutMs: 30_000,
      })
      if (!request.signal.aborted) {
        const valid = usage?.success && [usage.remaining, usage.used, usage.limit].every(Number.isFinite)
        setStates(previous => ({ ...previous, [provider]: valid ? usage : 'error' }))
      }
    } catch {
      if (!request.signal.aborted) setStates(previous => ({ ...previous, [provider]: 'error' }))
    } finally {
      if (requests.current[provider] === request) delete requests.current[provider]
    }
  }
  if (!providers.length) return null
  return <Card className="space-y-3 p-4">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">上游余额</h2>
      <Button variant="ghost" size="sm" asChild><Link to="/admin/upstreams">上游管理</Link></Button>
    </header>
    <div className="grid gap-3 sm:grid-cols-2">{providers.map(provider => {
      const state = states[provider]
      const format = (n: number) => provider === 'oci' ? fmtBytes(n) : `${n.toLocaleString()} 次`
      return <div key={provider} className="min-w-0 space-y-2 rounded-md border p-3">
        <h3 className="text-sm font-medium">{providerNames[provider]}</h3>
        {state && typeof state === 'object' ? <div className="text-sm">
          <div>参考余额：{format(state.remaining)}</div><div>已用 {format(state.used)} / {format(state.limit)}</div>
          {state.updated_at && <div className="break-words text-xs text-muted-foreground">{state.updated_at}</div>}
        </div> : <p className="text-xs text-muted-foreground" role={state === 'error' ? 'alert' : undefined}>
          {state === 'error' ? '余额查询失败，请重试或检查上游配置。' : state === 'loading' ? '正在查询…' : '尚未查询'}
        </p>}
        <Button size="sm" variant="outline" aria-label={`查询 ${providerNames[provider]} 余额`} disabled={state === 'loading'} onClick={() => void refresh(provider)}>查询余额</Button>
      </div>
    })}</div>
  </Card>
}
