/**
 * [INPUT]: depends on zustand and apiGet from @/api/client
 * [OUTPUT]: exports SiteConfig interface, useConfigStore, and applyBrowserBranding
 * [POS]: global site configuration and branding state store
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { create } from 'zustand'
import { apiGet } from '@/api/client'

export interface SiteConfig {
  oauth2_enabled: boolean
  oauth2_name: string
  site_name: string
  site_description: string
  register_mode: string
  registration_open: boolean
  email_verify_required: boolean
  email_enabled: boolean
  telegram_enabled: boolean
  points_per_cny: number
  homepage_mode: string
  homepage_url: string
  homepage_machine_health: boolean
  help_docs_mode: string
  help_docs_url: string
  brand_icon_data_uri: string
}

const DEFAULT_CONFIG: SiteConfig = {
  oauth2_enabled: false,
  oauth2_name: '认证中心',
  site_name: '轻舟',
  site_description: '',
  register_mode: 'open',
  registration_open: true,
  email_verify_required: true,
  email_enabled: true,
  telegram_enabled: false,
  points_per_cny: 10,
  homepage_mode: 'monitor',
  homepage_url: '',
  homepage_machine_health: false,
  help_docs_mode: 'builtin',
  help_docs_url: '',
  brand_icon_data_uri: '',
}

export function applyBrowserBranding(cfg: SiteConfig) {
  if (typeof document === 'undefined') return
  const name = cfg.site_name?.trim() || '轻舟'
  const icon = cfg.brand_icon_data_uri || '/qingzhou-mark.svg'
  const type = icon.startsWith('data:image/png')
    ? 'image/png'
    : icon.startsWith('data:image/jpeg')
      ? 'image/jpeg'
      : icon.startsWith('data:image/webp')
        ? 'image/webp'
        : 'image/svg+xml'

  document.title = name
  for (const rel of ['icon', 'shortcut icon', 'apple-touch-icon']) {
    let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`)
    if (!link) {
      link = document.createElement('link')
      link.rel = rel
      document.head.appendChild(link)
    }
    link.href = icon
    link.type = type
  }
}

interface ConfigState {
  config: SiteConfig
  loaded: boolean
  fetchConfig: () => Promise<SiteConfig>
}

export const useConfigStore = create<ConfigState>((set, get) => ({
  config: DEFAULT_CONFIG,
  loaded: false,
  fetchConfig: async () => {
    try {
      const data = await apiGet<Partial<SiteConfig>>('/api/config')
      if (data) {
        const merged = { ...get().config, ...data }
        applyBrowserBranding(merged)
        set({ config: merged, loaded: true })
        return merged
      }
    } catch {}
    applyBrowserBranding(get().config)
    set({ loaded: true })
    return get().config
  },
}))
