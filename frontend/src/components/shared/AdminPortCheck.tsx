import { useState } from 'react'
import { apiGet } from '@/api'
import { Button } from '@/components/ui/button'
import { useToast } from '@/contexts/ToastContext'

type Result = { reachable: boolean; ms?: number; error?: string }

export function AdminPortCheck({ serverId, port, label, target }: { serverId: number; port: number; label: string; target: string }) {
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  return <Button type="button" variant="outline" size="sm" aria-label={label + '：' + target} disabled={busy || !Number.isInteger(port) || port < 1 || port > 65535} onClick={async () => {
    if (busy) return
    setBusy(true)
    try {
      const result = await apiGet<Result>(`/api/admin/sb/port-check?server_id=${serverId}&port=${port}`)
      if (result?.reachable) toast.success(`${target}：TCP 端口 ${port} 可连接${Number.isFinite(result.ms) ? '（' + Math.round(result.ms!) + ' 毫秒）' : ''}`)
      else toast.error(`${target}：TCP 端口 ${port} 未连通${result?.error ? '：' + result.error : ''}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'TCP 端口检查失败')
    } finally { setBusy(false) }
  }}>{busy ? '正在检测…' : label}</Button>
}
