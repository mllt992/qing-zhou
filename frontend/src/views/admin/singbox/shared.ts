/**
 * [INPUT]: none (pure constants, masking, version checks, and JSON parser helpers)
 * [OUTPUT]: exports shared constants and helpers used across AdminSingbox tabs
 * [POS]: shared module helper inside views/admin/singbox
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */

export const TLS_PROBE_QUIC = ['tuic', 'hysteria', 'hysteria2']

export const RELAY_LANDING_TYPES = [
  'vless',
  'vmess',
  'trojan',
  'shadowsocks',
  'hysteria',
  'hysteria2',
  'tuic',
  'anytls',
]

export const PROTO_OPTS = [
  { label: 'VLESS', value: 'vless' },
  { label: 'VMess', value: 'vmess' },
  { label: 'Trojan', value: 'trojan' },
  { label: 'TUIC', value: 'tuic' },
  { label: 'Hysteria2', value: 'hysteria2' },
  { label: 'Shadowsocks', value: 'shadowsocks' },
  { label: 'AnyTLS', value: 'anytls' },
  { label: 'Hysteria v1', value: 'hysteria' },
  { label: 'Mixed (HTTP/SOCKS5 代理)', value: 'mixed' },
]

export const FP_OPTS = [
  'chrome',
  'firefox',
  'safari',
  'ios',
  'android',
  'edge',
  '360',
  'qq',
  'random',
  'randomized',
]

export const VER_OPTS = ['1.2', '1.3']

export const SS_OPTS = [
  '2022-blake3-aes-128-gcm',
  '2022-blake3-aes-256-gcm',
  '2022-blake3-chacha20-poly1305',
]

export const LISTEN_OPTS = [
  { label: '::（IPv6+IPv4，默认）', value: '::' },
  { label: '0.0.0.0（仅 IPv4）', value: '0.0.0.0' },
  { label: '127.0.0.1（仅本机）', value: '127.0.0.1' },
]

export const SNI_PRESETS = [
  'www.microsoft.com',
  'www.amazon.com',
  'www.bing.com',
  'www.yahoo.com',
  'www.sony.com',
  'www.nvidia.com',
  'www.oracle.com',
]

export const INBOUND_PRESETS: Record<string, { label: string; patch: Record<string, any> }> = {
  'vless-reality': { label: 'VLESS + Reality + Vision', patch: { type: 'vless', tag: 'vless-reality', listen_port: 443, flow: 'xtls-rprx-vision' } },
  'vless-ws-tls': { label: 'VLESS + WS + TLS', patch: { type: 'vless', tag: 'vless-ws', listen_port: 443, net: 'ws', ws_path: '/ws', flow: 'none' } },
  hysteria2: { label: 'Hysteria2', patch: { type: 'hysteria2', tag: 'hy2', listen_port: 8443, up_mbps: 100, down_mbps: 100 } },
  tuic: { label: 'TUIC', patch: { type: 'tuic', tag: 'tuic', listen_port: 8443, cc: 'bbr' } },
  'trojan-tls': { label: 'Trojan + TLS', patch: { type: 'trojan', tag: 'trojan', listen_port: 443 } },
  shadowsocks: { label: 'Shadowsocks 2022', patch: { type: 'shadowsocks', tag: 'ss', listen_port: 8388 } },
  mixed: { label: 'Mixed (HTTP/SOCKS5)', patch: { type: 'mixed', tag: 'mixed', listen_port: 7890 } },
}

export function jp(s: string | undefined | null): Record<string, any> {
  if (!s) return {}
  if (typeof s === 'object') return s as Record<string, any>
  try {
    return JSON.parse(s) || {}
  } catch {
    return {}
  }
}

export function normFlow(v: any): string {
  if (!v || v === 'vision') return 'xtls-rprx-vision'
  return String(v)
}

export function hasInlineTls(r: any): boolean {
  const o = jp(r?.options)
  return Boolean(o?.tls?.enabled === true)
}

export function maskHost(h: string): string {
  if (!h) return h
  const v4 = h.match(/^(\d{1,3})\.\d{1,3}\.\d{1,3}\.(\d{1,3})$/)
  if (v4) return `${v4[1]}.***.***.${v4[2]}`
  if (!/[.:]/.test(h)) return h
  if (h.length <= 6) return '***'
  return `${h.slice(0, 2)}***${h.slice(-2)}`
}

function isPrivateV4(ip: string): boolean {
  const p = ip.split('.').map(Number)
  if (p.length !== 4 || p.some((n) => !(n >= 0 && n <= 255))) return true
  if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true
  if (p[0] === 192 && p[1] === 168) return true
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true
  if (p[0] === 169 && p[1] === 254) return true
  if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true
  if (p[0] >= 224) return true
  return false
}

export function maskConfigText(s: string, machines: any[], egresses: any[]): string {
  if (!s) return s
  const hosts = new Set<string>()
  machines.forEach((m) => {
    if (m.host && /[.:]/.test(m.host)) hosts.add(m.host)
  })
  egresses.forEach((e) => {
    if (e.host) hosts.add(e.host)
  })
  let out = s
  ;[...hosts].sort((a, b) => b.length - a.length).forEach((h) => {
    out = out.split(h).join(maskHost(h))
  })
  return out.replace(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, (ip) => (isPrivateV4(ip) ? ip : maskHost(ip)))
}

export function versionAtLeast(version: string, min: string): boolean {
  const parts = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split(/[-+]/)[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0)
  if (!version.trim()) return false
  const a = parts(version)
  const b = parts(min)
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const x = a[i] || 0
    const y = b[i] || 0
    if (x !== y) return x > y
  }
  return true
}

export function realmFields(realm: any) {
  const block = realm && typeof realm === 'object' ? realm : {}
  const stuns = Array.isArray(block.stun_servers) ? block.stun_servers.filter(Boolean).join('\n') : ''
  const ip = block.ip_version === 4 || block.ip_version === 6 ? String(block.ip_version) : ''
  return {
    realm_enabled: Boolean(String(block.server_url || '').trim() || String(block.realm_id || '').trim()),
    realm_server_url: block.server_url || '',
    realm_token: block.token || '',
    realm_id: block.realm_id || '',
    realm_stun: stuns,
    realm_ip_version: ip,
  }
}
