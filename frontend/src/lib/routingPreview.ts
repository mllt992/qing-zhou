export interface RoutingAudience {
  kind: 'all' | 'user_group' | 'package'
  id?: number
  name?: string
}

export function audienceLabel(audience?: RoutingAudience) {
  if (!audience || audience.kind === 'all') return '全体用户'
  const kind = audience.kind === 'user_group' ? '用户组' : '套餐'
  return `${kind} · ${audience.name || '目标已删除'} (#${audience.id})`
}

export interface EffectiveRule {
  audience?: RoutingAudience
  policy_id: number
  name: string
  action: string
  tier: string
  status: string
  reason?: string
  before_block?: boolean
  match?: string
}

const tierLabels: Record<string,string> = {admin_locked:'管理员强制', user:'个人规则', admin_optional:'系统可选'}
const actionLabels: Record<string,string> = {direct:'直连', proxy:'代理', block:'屏蔽', ai:'历史 AI 专用'}
const matchLabels: Record<string,string> = {
  domain:'完整域名', domain_suffix:'域名后缀', domain_keyword:'域名关键词',
  ip:'IP 地址', ip_cidr:'IP 网段', geoip:'目的 IP 地区',
}

// Mixed policies emit a separate row for each explicit pass. Retain the
// policy identity and source when showing their actual evaluation order.
export function formatEffectiveRule(item: EffectiveRule) {
  const match = item.match?.replace(/^[a-z_]+/, key => matchLabels[key] ?? key)
  const status = item.status === 'skipped' ? '未生效' : item.status === 'applied' ? '生效' : item.status
  return [
    item.policy_id ? `#${item.policy_id} ${item.name}` : item.name,
    tierLabels[item.tier] ?? item.tier,
    item.audience && audienceLabel(item.audience),
    item.before_block ? '模板拦截前放行' : '模板后',
    match,
    actionLabels[item.action] ?? item.action,
    status,
    item.reason,
  ].filter(Boolean).join(' · ')
}
