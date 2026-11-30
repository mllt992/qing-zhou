/**
 * [INPUT]: depends on SiteConfig type from @/stores/config
 * [OUTPUT]: exports externalHelpURL helper validating external HTTP/HTTPS help documentation URLs
 * [POS]: help center URL resolver shared by sidebar links and UserHelpView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import type { SiteConfig } from '@/stores/config'

export function externalHelpURL(config: Pick<SiteConfig, 'help_docs_mode' | 'help_docs_url'>): string {
  if (config.help_docs_mode !== 'external') return ''
  try {
    const url = new URL((config.help_docs_url || '').trim())
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : ''
  } catch {
    return ''
  }
}
