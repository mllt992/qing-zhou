import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Pagination } from '@/components/shared/Pagination'
import { fmtDateTime } from '@/utils/format'

interface InboundCheck {
  inbound_id: number
  checked_at: number
  status: 'ok' | 'failed' | 'unknown'
  message: string
}

export interface InboundSample {
  checked_at: number
  stale?: boolean
  items: InboundCheck[]
}

const pageSize = 10
const labels = { ok: '通过', failed: '异常', unknown: '未验证' }

export function LocalInboundHealth({ sample }: { sample?: InboundSample }) {
  const [page, setPage] = useState(1)
  const [expanded, setExpanded] = useState(false)
  const stale = !sample?.checked_at || sample.stale
  const items = stale ? [] : sample.items
  const failed = items.filter(item => item.status === 'failed').length
  const passed = items.filter(item => item.status === 'ok').length
  const current = Math.min(page, Math.max(1, Math.ceil(items.length / pageSize)))
  return <section aria-label="本机代理业务" className="qzmon-panel">
    <div className="qzmon-head">
      <div>
        <h3>本机代理业务</h3>
        <p>探针在线只表示主机有心跳。这里单独检查受管入站的本机 TCP 或 TLS 握手，外网、上游和出口需另行验证。</p>
      </div>
      {items.length > 0 && <Button variant="outline" size="sm" aria-expanded={expanded}
        onClick={() => { setExpanded(!expanded); setPage(1) }}>{expanded ? '收起入站' : '查看入站'}</Button>}
    </div>
    {stale ? <p className="text-xs text-muted-foreground">{sample?.checked_at ? '上次自检已过期，等待新结果。' : '等待首次入站自检。'}</p>
      : !items.length ? <p className="text-xs text-muted-foreground">暂无启用的受管本机入站。</p>
        : <div className="flex flex-wrap items-center gap-2">
          <Badge variant={failed ? 'danger' : 'outline'}>异常 {failed}</Badge>
          <Badge variant="outline">通过 {passed}</Badge>
          <Badge variant="outline">未验证 {items.length - failed - passed}</Badge>
          <time className="text-xs text-muted-foreground">{fmtDateTime(sample.checked_at)}</time>
        </div>}
    {expanded && items.length > 0 && <>
      <ul className="divide-y">
        {items.slice((current - 1) * pageSize, current * pageSize).map(item => <li key={item.inbound_id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
          <strong>入站 #{item.inbound_id}</strong>
          <Badge variant={item.status === 'failed' ? 'danger' : 'outline'}>{labels[item.status]}</Badge>
          <span className="min-w-0 break-words">{item.message}</span>
          <time className="text-xs text-muted-foreground">{fmtDateTime(item.checked_at)}</time>
        </li>)}
      </ul>
      {items.length > pageSize && <Pagination page={current} pageSize={pageSize} total={items.length} onPageChange={setPage} />}
    </>}
  </section>
}
