/**
 * [INPUT]: none (pure SNI pre-fill calculation matching backend singbox.EffectiveServerName)
 * [OUTPUT]: exports sniForCert helper for wildcard/exact certificate TLS binding
 * [POS]: prevents *.example.com wildcard literal from overwriting a valid subdomain SNI
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */

export function sniForCert(current: string | undefined, certDomain: string): string {
  const domain = (certDomain || '').trim().toLowerCase()
  const cur = (current || '').trim().toLowerCase()
  if (!domain.startsWith('*.') || !cur || cur.startsWith('*.')) return certDomain
  const base = domain.slice(2)
  if (!cur.endsWith('.' + base)) return certDomain
  const label = cur.slice(0, cur.length - base.length - 1)
  return label && !label.includes('.') ? (current || '').trim() : certDomain
}
