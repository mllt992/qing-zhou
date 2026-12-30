import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { SiteThemeConfig } from './ThemeContext'
import { apiGet } from '@/api'

export interface StealthHomepageConfig {
  enabled: boolean
  title: string
  message: string
  footer: string
  show_login: boolean
  login_path: string
}

export interface SiteConfig {
  app_version?: string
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
  sidebar_show_unread?: boolean
  sidebar_show_tickets?: boolean
  sidebar_show_updates?: boolean
  homepage_machine_health: boolean
  homepage_network_monitor?: boolean
  homepage_server_cards?: boolean
  help_docs_mode: string
  help_docs_url: string
  brand_icon_data_uri: string
  capabilities?: Record<string, number>
  site_layout?: SiteThemeConfig | null
  stealth_homepage?: StealthHomepageConfig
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
  homepage_network_monitor: false,
  homepage_server_cards: false,
  help_docs_mode: 'builtin',
  help_docs_url: '',
  brand_icon_data_uri: '',
}

interface ConfigContextValue {
  config: SiteConfig
  // False until /api/config has settled at least once. Pages that must not show
  // (or request) anything panel-specific wait for it, otherwise the first paint
  // would use the built-in defaults and give a disguise away.
  configLoaded: boolean
  fetchConfig: () => Promise<SiteConfig>
  updateLocalConfig: (patch: Partial<SiteConfig>) => void
}

const ConfigContext = createContext<ConfigContextValue | null>(null)

// 与代理业务无关的中性站点图标，伪装页使用（与后端 stealthNeutralIcon 一致）。
const NEUTRAL_FAVICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' rx='5' fill='%23eef1ec'/%3E%3Crect x='5' y='6' width='14' height='2' rx='1' fill='%236b736c'/%3E%3Crect x='5' y='11' width='14' height='2' rx='1' fill='%236b736c'/%3E%3Crect x='5' y='16' width='9' height='2' rx='1' fill='%236b736c'/%3E%3C/svg%3E"

export function ConfigProvider({ children }: { children: React.ReactNode }) {
  const [config, setConfig] = useState<SiteConfig>(DEFAULT_CONFIG)
  const [configLoaded, setConfigLoaded] = useState(false)

  const applyBrowserBranding = useCallback((cfg: SiteConfig) => {
    if (typeof document === 'undefined') return
    const name = cfg.site_name?.trim() || '轻舟'
    // 访客首页伪装：图标同样不能暴露面板品牌，否则正文再干净、标签页图标还是轻舟。
    const disguised = cfg.homepage_mode === 'stealth' && Boolean(cfg.stealth_homepage?.enabled)
    const icon = disguised ? NEUTRAL_FAVICON : cfg.brand_icon_data_uri || '/qingzhou-mark.svg'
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
  }, [])

  useEffect(() => {
    applyBrowserBranding(config)
  }, [config, applyBrowserBranding])

  const fetchConfig = useCallback(async () => {
    try {
      const data = await apiGet<SiteConfig>('/api/config')
      if (data) {
        setConfig((prev) => ({ ...prev, ...data }))
        return { ...DEFAULT_CONFIG, ...data }
      }
    } catch {}
    return config
  }, [config])

  const updateLocalConfig = useCallback((patch: Partial<SiteConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }))
  }, [])

  useEffect(() => {
    fetchConfig().catch(() => {}).finally(() => setConfigLoaded(true))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo(
    () => ({ config, configLoaded, fetchConfig, updateLocalConfig }),
    [config, configLoaded, fetchConfig, updateLocalConfig],
  )

  return <ConfigContext.Provider value={value}>{children}</ConfigContext.Provider>
}

export function useConfig(): ConfigContextValue {
  const ctx = useContext(ConfigContext)
  if (!ctx) throw new Error('useConfig must be used within ConfigProvider')
  return ctx
}
