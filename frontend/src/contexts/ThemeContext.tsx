import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'

export type PaletteId =
  | 'follow'
  | 'neutral'
  | 'modern'
  | 'clear-light'
  | 'cyber'
  | 'orient'
  | 'paper'
  | 'enterprise'
  | 'github'
  | 'apple'

export type SiteThemeBase = Exclude<PaletteId, 'follow'> | 'mint' | 'ink' | 'sand'

export interface SiteThemeLayout {
  nav: 'left' | 'top'
  density: 'compact' | 'comfortable' | 'spacious'
  width: 'narrow' | 'standard' | 'wide'
  cards: 'auto' | '1' | '2' | '3'
}

export interface SiteThemeConfig {
  version: 1
  name: string
  base: SiteThemeBase
  layout: SiteThemeLayout
}

export interface PaletteOption {
  id: PaletteId
  name: string
  accent: string
  bg: string
  description: string
}

export const PERSONAL_PALETTES: PaletteOption[] = [
  { id: 'follow', name: '跟随站点', accent: '#505050', bg: '#f4f4f4', description: '使用站点默认底色与强调色' },
  { id: 'modern', name: '现代简约', accent: '#246b62', bg: '#eef5f3', description: '雾青强调色、松弛的留白与清晰层次' },
  { id: 'clear-light', name: '清透浅蓝', accent: '#315d8c', bg: '#edf1f6', description: '浅灰蓝底、近白卡片与低饱和蓝操作色' },
  { id: 'cyber', name: '赛博夜航', accent: '#9bf2f6', bg: '#151327', description: '深紫底、青色高对比强调与等宽数字' },
  { id: 'orient', name: '国风山水', accent: '#3b664f', bg: '#f3f3e8', description: '宣纸浅底、墨绿导航与克制留白' },
  { id: 'paper', name: '书页暖纸', accent: '#755031', bg: '#f8efe1', description: '米白纸纹、装订细边与阅读友好对比' },
  { id: 'enterprise', name: '企业蓝', accent: '#1c56a2', bg: '#eaf1fa', description: '稳重深蓝导航、标准边界与清晰层级' },
  { id: 'github', name: 'GitHub 风格', accent: '#196c37', bg: '#f6f8fa', description: '紧凑浅灰信息面板和清晰边框' },
  { id: 'apple', name: 'Apple 风格', accent: '#075cba', bg: '#f4f5f8', description: '柔和浅灰底与清爽蓝色焦点' },
]

export const SITE_BASES: { id: SiteThemeBase; name: string; accent: string; bg: string }[] = [
  { id: 'neutral', name: '雾灰白（默认）', accent: '#292929', bg: '#f4f4f4' },
  { id: 'mint', name: '墨青', accent: '#17685d', bg: '#eef6f2' },
  { id: 'ink', name: '墨夜', accent: '#9de6ca', bg: '#182629' },
  { id: 'sand', name: '暖白', accent: '#77482f', bg: '#faf2e8' },
]

export const DEFAULT_SITE_THEME: SiteThemeConfig = {
  version: 1,
  name: '轻舟默认（雾灰白）',
  base: 'neutral',
  layout: { nav: 'left', density: 'comfortable', width: 'standard', cards: 'auto' },
}

const KEY_PERSONAL = 'qz_personal_palette'
const KEY_LEGACY_USER = 'qz_user_theme'
const KEY_LEGACY_ADMIN = 'qz_admin_theme'
const KEY_SITE = 'qz_site_theme_v1'
const KEY_SITE_PREV = 'qz_site_theme_prev_v1'

function loadInitialPalette(): PaletteId {
  try {
    const saved = localStorage.getItem(KEY_PERSONAL)
    if (saved) return saved as PaletteId
    // PRD §5: 旧版两端有不同保存值时，优先沿用原用户端；没有再沿用管理端
    const legacyUser = localStorage.getItem(KEY_LEGACY_USER)
    if (legacyUser) return legacyUser as PaletteId
    const legacyAdmin = localStorage.getItem(KEY_LEGACY_ADMIN)
    if (legacyAdmin) return legacyAdmin as PaletteId
  } catch {}
  return 'follow'
}

function loadSiteTheme(): SiteThemeConfig {
  try {
    const raw = localStorage.getItem(KEY_SITE)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && parsed.version === 1) return validateSiteTheme(parsed)
    }
  } catch {}
  return DEFAULT_SITE_THEME
}

export function validateSiteTheme(raw: any): SiteThemeConfig {
  if (!raw || typeof raw !== 'object' || raw.version !== 1) {
    throw new Error('主题配置必须包含 version: 1')
  }
  const bases: SiteThemeBase[] = ['neutral', 'mint', 'ink', 'sand', 'modern', 'clear-light', 'cyber', 'orient', 'paper', 'enterprise', 'github', 'apple']
  const base: SiteThemeBase = bases.includes(raw.base) ? raw.base : 'neutral'
  const nav = raw.layout?.nav === 'top' ? 'top' : 'left'
  const density = ['compact', 'comfortable', 'spacious'].includes(raw.layout?.density)
    ? raw.layout.density
    : 'comfortable'
  const width = ['narrow', 'standard', 'wide'].includes(raw.layout?.width)
    ? raw.layout.width
    : 'standard'
  const cards = ['auto', '1', '2', '3'].includes(raw.layout?.cards) ? raw.layout.cards : 'auto'
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 64) : '自定义站点主题'
  return { version: 1, name, base, layout: { nav, density, width, cards } }
}

interface ThemeContextValue {
  personalPalette: PaletteId
  trialPalette: PaletteId | null
  effectivePalette: PaletteId
  applyPersonalPalette: (id: PaletteId) => void
  startTrialPalette: (id: PaletteId) => void
  stopTrialPalette: () => void

  siteTheme: SiteThemeConfig
  syncSiteTheme: (config: SiteThemeConfig | null) => void
  trialSiteTheme: SiteThemeConfig | null
  effectiveSiteTheme: SiteThemeConfig
  hasSiteRollback: boolean
  applySiteTheme: (cfg: SiteThemeConfig) => void
  startTrialSiteTheme: (cfg: SiteThemeConfig) => void
  stopTrialSiteTheme: () => void
  rollbackSiteTheme: () => void
  resetSiteTheme: () => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [personalPalette, setPersonalPalette] = useState<PaletteId>(loadInitialPalette)
  const [trialPalette, setTrialPalette] = useState<PaletteId | null>(null)
  const [siteTheme, setSiteTheme] = useState<SiteThemeConfig>(loadSiteTheme)
  const [trialSiteTheme, setTrialSiteTheme] = useState<SiteThemeConfig | null>(null)
  const [hasSiteRollback, setHasSiteRollback] = useState<boolean>(() => {
    try {
      return !!localStorage.getItem(KEY_SITE_PREV)
    } catch {
      return false
    }
  })

  const effectivePalette = trialPalette ?? personalPalette
  const effectiveSiteTheme = trialSiteTheme ?? siteTheme

  useEffect(() => {
    const root = document.documentElement
    root.setAttribute('data-site-theme', effectiveSiteTheme.base)
    root.setAttribute('data-density', effectiveSiteTheme.layout.density)
    root.setAttribute('data-width', effectiveSiteTheme.layout.width)
    // 原型默认主题为 data-theme="neutral"；个人配色非 follow 时同时设置 data-colorway
    root.setAttribute('data-theme', effectivePalette === 'follow' ? effectiveSiteTheme.base : effectivePalette)
    if (effectivePalette && effectivePalette !== 'follow') {
      root.setAttribute('data-colorway', effectivePalette)
    } else {
      root.removeAttribute('data-colorway')
    }
  }, [effectivePalette, effectiveSiteTheme])

  const applyPersonalPalette = useCallback((id: PaletteId) => {
    setTrialPalette(null)
    setPersonalPalette(id)
    try {
      localStorage.setItem(KEY_PERSONAL, id)
    } catch {}
    // Best-effort cross-device sync for logged-in users
    try {
      const token = localStorage.getItem('qz_token') || localStorage.getItem('token')
      if (token) {
        fetch('/api/user/preferences', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ colorway: id }),
        }).catch(() => {})
      }
    } catch {}
  }, [])

  const startTrialPalette = useCallback((id: PaletteId) => {
    setTrialPalette(id)
  }, [])

  const stopTrialPalette = useCallback(() => {
    setTrialPalette(null)
  }, [])

  const applySiteTheme = useCallback(
    (cfg: SiteThemeConfig) => {
      const valid = validateSiteTheme(cfg)
      try {
        localStorage.setItem(KEY_SITE_PREV, JSON.stringify(siteTheme))
        localStorage.setItem(KEY_SITE, JSON.stringify(valid))
      } catch {}
      setHasSiteRollback(true)
      setTrialSiteTheme(null)
      setSiteTheme(valid)
    },
    [siteTheme],
  )

  const syncSiteTheme = useCallback((next: SiteThemeConfig | null) => {
    setSiteTheme(next ? validateSiteTheme(next) : DEFAULT_SITE_THEME)
  }, [])

  const startTrialSiteTheme = useCallback((cfg: SiteThemeConfig) => {
    setTrialSiteTheme(validateSiteTheme(cfg))
  }, [])

  const stopTrialSiteTheme = useCallback(() => {
    setTrialSiteTheme(null)
  }, [])

  const rollbackSiteTheme = useCallback(() => {
    try {
      const raw = localStorage.getItem(KEY_SITE_PREV)
      if (!raw) return
      const prev = validateSiteTheme(JSON.parse(raw))
      localStorage.setItem(KEY_SITE, JSON.stringify(prev))
      localStorage.removeItem(KEY_SITE_PREV)
      setSiteTheme(prev)
      setTrialSiteTheme(null)
      setHasSiteRollback(false)
    } catch {}
  }, [])

  const resetSiteTheme = useCallback(() => {
    applySiteTheme(DEFAULT_SITE_THEME)
  }, [applySiteTheme])

  const value = useMemo<ThemeContextValue>(
    () => ({
      personalPalette,
      trialPalette,
      effectivePalette,
      applyPersonalPalette,
      startTrialPalette,
      stopTrialPalette,
      siteTheme,
      syncSiteTheme,
      trialSiteTheme,
      effectiveSiteTheme,
      hasSiteRollback,
      applySiteTheme,
      startTrialSiteTheme,
      stopTrialSiteTheme,
      rollbackSiteTheme,
      resetSiteTheme,
    }),
    [
      personalPalette,
      trialPalette,
      effectivePalette,
      applyPersonalPalette,
      startTrialPalette,
      stopTrialPalette,
      siteTheme,
      syncSiteTheme,
      trialSiteTheme,
      effectiveSiteTheme,
      hasSiteRollback,
      applySiteTheme,
      startTrialSiteTheme,
      stopTrialSiteTheme,
      rollbackSiteTheme,
      resetSiteTheme,
    ],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider')
  return ctx
}
