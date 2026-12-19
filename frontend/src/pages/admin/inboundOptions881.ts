export type Json = Record<string, any>
const object = (v: unknown): Json => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Json : {}
export const readOptions = (v?: string): Json => {
  try { return object(JSON.parse(v || '{}')) } catch { return {} }
}
export const inboundProtocols = [
  ['vless', 'VLESS'], ['vmess', 'VMess'], ['trojan', 'Trojan'], ['tuic', 'TUIC'],
  ['hysteria2', 'Hysteria2'], ['shadowsocks', 'Shadowsocks'], ['anytls', 'AnyTLS'],
  ['hysteria', 'Hysteria v1'], ['mixed', 'Mixed（HTTP/SOCKS5）'],
]
export const versionAtLeast = (version: string, minimum: string) => {
  const parse = (v: string) => (/^v?(\d+)\.(\d+)(?:\.(\d+))?(?:[+\-\s]|$)/i.exec(v.trim()) || []).slice(1).map(x => Number(x || 0))
  const a = parse(version), b = parse(minimum)
  if (!a.length || !b.length) return false
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return true
}
export const relayEligible = <T extends { id: number; type: string; enabled: boolean; upstream_inbound_id?: number }>(selected: number, rows: T[]) => {
  const byId = new Map(rows.map(r => [r.id, r]))
  return rows.filter(r => {
    if (!r.enabled || r.id === selected || !inboundProtocols.some(([k]) => k === r.type && k !== 'mixed')) return false
    const seen = new Set([selected])
    let cur: T | undefined = r
    while (cur) {
      if (seen.has(cur.id)) return false
      seen.add(cur.id)
      cur = byId.get(cur.upstream_inbound_id || 0)
    }
    return true
  })
}
export const normalizeInboundOptions = (type: string, draft: Json): Json => {
  const options = { ...draft }
  // Explicit UI toggles can remove a nested feature but untouched settings,
  // including unrecognized fields, must not be lost on a basic edit.
  if (type === 'hysteria2' && options.realm) {
    const realm = { ...object(options.realm) }
    realm.server_url = String(realm.server_url || '').trim()
    realm.realm_id = String(realm.realm_id || '').trim()
    if (typeof realm.stun_servers === 'string') realm.stun_servers = realm.stun_servers.split(/[\n,]/).map((x: string) => x.trim()).filter(Boolean)
    options.realm = realm
  }
  if (type === 'shadowsocks' && !options.method) options.method = '2022-blake3-aes-128-gcm'
  if (type === 'tuic' && !options.congestion_control) options.congestion_control = 'bbr'
  if (options.transport && ['ws','httpupgrade'].includes(options.transport.type) && !options.transport.path) {
    options.transport = { ...options.transport, path: '/' }
  }
  if (options.transport?.max_early_data > 0 && ['ws', 'httpupgrade'].includes(options.transport.type)) {
    options.transport = { ...options.transport, early_data_header_name: options.transport.early_data_header_name || 'Sec-WebSocket-Protocol' }
  }
  return options
}
