// Turns the rule editor between a single match type and the line text the
// parser already accepts. Routing behavior stays in the parser; this only
// adds or strips the stored prefix.

export const MATCH_TYPES = [
  { value: 'domain_suffix', label: '域名后缀', prefix: 'DOMAIN-SUFFIX', example: 'openai.com' },
  { value: 'domain', label: '完整域名', prefix: 'DOMAIN', example: 'www.openai.com' },
  { value: 'domain_keyword', label: '域名关键字', prefix: 'DOMAIN-KEYWORD', example: 'openai' },
  { value: 'ip_cidr', label: 'IP / 网段', prefix: 'IP-CIDR', example: '1.2.3.4 或 91.108.4.0/22' },
  { value: 'geosite', label: 'GeoSite', prefix: 'GEOSITE', example: 'openai' },
  { value: 'geoip', label: 'GeoIP', prefix: 'GEOIP', example: 'cn' },
] as const

export type MatchType = (typeof MATCH_TYPES)[number]['value']

export interface ClassifiedRuleText {
  mode: 'typed' | 'raw'
  type: MatchType
  values: string
}

export const RAW_PLACEHOLDER = '每行一条，例如：openai.com 或 DOMAIN-SUFFIX,openai.com'
export const MIXED_NOTE = '这条规则不能用单一匹配类型表示，继续用原文编辑，避免改写。'

const PREFIX: Record<MatchType, string> = {
  domain_suffix: 'DOMAIN-SUFFIX',
  domain: 'DOMAIN',
  domain_keyword: 'DOMAIN-KEYWORD',
  ip_cidr: 'IP-CIDR',
  geosite: 'GEOSITE',
  geoip: 'GEOIP',
}

const SUPPORTED: Record<string, MatchType> = {
  DOMAIN: 'domain',
  'DOMAIN-SUFFIX': 'domain_suffix',
  'DOMAIN-KEYWORD': 'domain_keyword',
  'IP-CIDR': 'ip_cidr',
  'IP-CIDR6': 'ip_cidr',
  GEOSITE: 'geosite',
  GEOIP: 'geoip',
}

export function matchPlaceholder(type: MatchType): string {
  const row = MATCH_TYPES.find(item => item.value === type) || MATCH_TYPES[0]
  return `每行一条，例如：${row.example}`
}

export function classifyRuleText(text: string): ClassifiedRuleText {
  let type: MatchType | null = null
  const values: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const raw = line.trim()
    if (!raw) continue
    if (isComment(raw)) return rawResult()
    const parsed = parseLine(raw)
    if (parsed === 'skip') continue
    if (!parsed) return rawResult()
    if (type && parsed.type !== type) return rawResult()
    type = parsed.type
    if (parsed.value) values.push(parsed.value)
  }
  if (!type || values.length === 0) return { mode: 'typed', type: 'domain_suffix', values: '' }
  return { mode: 'typed', type, values: values.join('\n') }
}

// bare: the box holds values and the selected type supplies the prefix.
// adopt: the text is already one prefixed type; show that type and its values.
// raw: mixed or unsupported text, kept unchanged.
export function shouldAdoptRuleText(text: string): 'bare' | 'adopt' | 'raw' {
  const lines = nonempty(text)
  if (!lines.length) return 'bare'
  const found = classifyRuleText(text)
  const marked = lines.some(line => line.includes(',') || isHosts(line) || isComment(line) || line.startsWith('{') || line.startsWith('['))
  // A domain and a bare IP are already two types. Keep that paste unchanged
  // instead of prefixing every line with the dropdown's type.
  if (!marked) return found.mode === 'raw' ? 'raw' : 'bare'
  if (found.mode === 'raw') return 'raw'
  if (found.values && !sameBare(text, found.values)) return 'adopt'
  return 'raw'
}

export function isAllBareIPLines(text: string): boolean {
  const lines = nonempty(text)
  return lines.length > 0 && lines.every(isBareIP)
}

// The new-rule dropdown starts on 域名后缀. Bare IPs used to be saved as
// ip_cidr; prefixing them as DOMAIN-SUFFIX makes the parser keep them as
// domains, so they no longer match IP traffic. Promote that default only.
// An explicit non-default type is left alone.
export function typeForBareValues(selected: MatchType, text: string): MatchType {
  if (selected === 'domain_suffix' && isAllBareIPLines(text)) return 'ip_cidr'
  return selected
}

export function composeRuleText(type: MatchType, values: string): string {
  const prefix = PREFIX[type]
  return nonempty(values).map(value => {
    const next = type === 'domain_suffix' ? stripSuffixMark(value) : value
    return next ? `${prefix},${next}` : ''
  }).filter(Boolean).join('\n')
}

function rawResult(): ClassifiedRuleText {
  return { mode: 'raw', type: 'domain_suffix', values: '' }
}

function nonempty(text: string): string[] {
  return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
}

function sameBare(text: string, values: string): boolean {
  const lines = nonempty(text)
  const vals = nonempty(values)
  return lines.length === vals.length && lines.every((line, index) => line === vals[index])
}

function isComment(raw: string): boolean {
  return raw.startsWith('#') || raw.startsWith('//') || raw.startsWith(';')
}

function parseLine(raw: string): { type: MatchType; value: string } | 'skip' | null {
  if (raw.includes(',')) {
    const parts = raw.split(',').map(part => part.trim())
    const head = parts[0].toUpperCase()
    const type = SUPPORTED[head]
    if (!type) return null
    if (!parts[1]) return 'skip'
    return { type, value: parts[1] }
  }
  return parsePlain(raw)
}

function parsePlain(raw: string): { type: MatchType; value: string } | null {
  if (isHosts(raw)) {
    const host = stripSuffixMark(raw.split(/\s+/).filter(Boolean)[1] || '')
    if (!host) return null
    return { type: 'domain_suffix', value: host }
  }
  if (isBareIP(raw)) return { type: 'ip_cidr', value: raw }
  if (/[\s,;{}[\]"'`]/.test(raw) || raw.includes(':')) return null
  const value = stripSuffixMark(raw)
  if (!value) return null
  return { type: 'domain_suffix', value }
}

function isBareIP(value: string): boolean {
  return isIPv4(value) || isIPv6(value) || isCIDR(value)
}

function isHosts(raw: string): boolean {
  const fields = raw.split(/\s+/).filter(Boolean)
  return fields.length >= 2 && (isIPv4(fields[0]) || isIPv6(fields[0]))
}

function stripSuffixMark(value: string): string {
  if (value.startsWith('+.') || value.startsWith('*.')) return value.slice(2)
  if (value.startsWith('.')) return value.slice(1)
  return value
}

function isIPv4(value: string): boolean {
  const parts = value.split('.')
  if (parts.length !== 4) return false
  return parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255)
}

function isIPv6(value: string): boolean {
  if (!value.includes(':') || !/^[0-9a-fA-F:]+$/.test(value)) return false
  const colons = value.split(':').length - 1
  return value.includes('::') || colons >= 2
}

function isCIDR(value: string): boolean {
  const slash = value.lastIndexOf('/')
  if (slash <= 0) return false
  const addr = value.slice(0, slash)
  const bits = value.slice(slash + 1)
  if (!/^\d{1,3}$/.test(bits)) return false
  const n = Number(bits)
  if (isIPv4(addr)) return n <= 32
  if (isIPv6(addr)) return n <= 128
  return false
}
