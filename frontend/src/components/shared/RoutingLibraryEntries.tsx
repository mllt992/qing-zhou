import { Badge } from '@/components/ui/badge'

export type LibraryRule = { type: string; value: string; action?: string }
export type LibrarySubmission = {
  id: number; name: string; description?: string; status: 'pending' | 'approved' | 'rejected'
  entry_count: number; version?: number; installed_version?: number; action?: string
  review_note?: string; entries?: LibraryRule[]; is_latest_approved?: boolean
}
export type LibraryChanges = {
  from_version: number; to_version: number; local_modified: boolean
  added: LibraryRule[]; removed: LibraryRule[]; modified: { before: LibraryRule; after: LibraryRule }[]
}
export const libraryStatus = { pending: '待审核', approved: '已上架', rejected: '未通过' }
const matchLabels: Record<string, string> = {
  'DOMAIN': '完整域名', 'DOMAIN-SUFFIX': '域名后缀', 'DOMAIN-KEYWORD': '域名关键词',
  'DOMAIN-REGEX': '域名正则', 'IP-CIDR': 'IP 网段', 'IP-CIDR6': 'IPv6 网段',
  'GEOIP': '地区 IP', 'GEOSITE': '域名集合', 'PORT': '端口', 'NETWORK': '网络类型',
}
const actions: Record<string, string> = { proxy: '走代理', direct: '直连', block: '屏蔽', reject: '屏蔽' }
export const actionText = (action?: string) => action ? actions[action] || action : ''

export function RoutingLibraryEntries({ entries, label = '规则条目' }: { entries: LibraryRule[]; label?: string }) {
  return entries.length === 0 ? <p className="text-sm text-muted-foreground">无条目</p> : (
    <ul aria-label={label} className="divide-y overflow-hidden rounded-md border">
      {entries.map((entry, index) => (
        <li key={index} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
          <div className="min-w-0 flex-1 break-words"><span className="mr-2 text-xs text-muted-foreground">{matchLabels[entry.type.toUpperCase().replace(/_/g, '-')] ?? entry.type}</span>{entry.value}</div>
          {entry.action && <Badge variant="outline">{actionText(entry.action)}</Badge>}
        </li>
      ))}
    </ul>
  )
}
