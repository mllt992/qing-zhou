/**
 * [INPUT]: depends on zustand and browser documentElement classList/data-theme/data-style
 * [OUTPUT]: exports ThemeStyle ('mouve' | 'glass'), ColorMode ('light' | 'dark'), DEFAULT_ACCENT, STYLE_PRESETS, ACCENT_PRESETS, and useThemeStore
 * [POS]: theme persistence store decoupling surface style (Mouve/Glass), light/dark mode, and custom accent color (#3b82f6 default)
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { create } from 'zustand'

export type ThemeStyle = 'mouve' | 'glass'
export type ColorMode = 'light' | 'dark'

export const DEFAULT_ACCENT = '#3b82f6'

export const STYLE_PRESETS: { id: ThemeStyle; label: string }[] = [
  { id: 'mouve', label: 'Mouve' },
  { id: 'glass', label: 'Glass' },
]

export const ACCENT_PRESETS: { label: string; hex: string }[] = [
  { label: '默认蓝', hex: '#3b82f6' },
  { label: '皇家蓝', hex: '#2563eb' },
  { label: '靛青紫', hex: '#6366f1' },
  { label: '丁香紫', hex: '#a855f7' },
  { label: '冰川青', hex: '#06b6d4' },
  { label: '翡翠绿', hex: '#10b981' },
  { label: '琥珀橙', hex: '#f59e0b' },
  { label: '珊瑚红', hex: '#f43f5e' },
]

function normalizeHex(hex: string): string {
  const clean = (hex || '').trim()
  return /^#[0-9a-fA-F]{6}$/.test(clean) ? clean.toLowerCase() : DEFAULT_ACCENT
}

function getContrastForeground(hex: string): string {
  const clean = normalizeHex(hex).slice(1)
  const r = parseInt(clean.slice(0, 2), 16) / 255
  const g = parseInt(clean.slice(2, 4), 16) / 255
  const b = parseInt(clean.slice(4, 6), 16) / 255
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return lum > 0.55 ? '#0f172a' : '#ffffff'
}

function applyDomTheme(style: ThemeStyle, colorMode: ColorMode, accent: string) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const safeAccent = normalizeHex(accent)
  root.classList.remove('light', 'dark', 'mouve', 'glass', 'slate')
  root.classList.add(colorMode, style)
  root.removeAttribute('data-canvas')
  root.setAttribute('data-theme', colorMode)
  root.setAttribute('data-style', style)
  root.style.colorScheme = colorMode
  root.style.setProperty('--accent', safeAccent)
  root.style.setProperty('--focus', safeAccent)
  root.style.setProperty('--accent-foreground', getContrastForeground(safeAccent))
}

interface StoredTheme {
  style: ThemeStyle
  colorMode: ColorMode
  accent: string
}

function getInitialTheme(): StoredTheme {
  const fallback: StoredTheme = { style: 'mouve', colorMode: 'dark', accent: DEFAULT_ACCENT }
  if (typeof window === 'undefined') return fallback
  try {
    const raw = localStorage.getItem('qz_theme_v3')
    if (raw) {
      const parsed = JSON.parse(raw)
      const style: ThemeStyle = parsed?.style === 'glass' ? 'glass' : 'mouve'
      const colorMode: ColorMode = parsed?.colorMode === 'light' ? 'light' : 'dark'
      const accent = normalizeHex(parsed?.accent)
      applyDomTheme(style, colorMode, accent)
      return { style, colorMode, accent }
    }
  } catch {}
  applyDomTheme(fallback.style, fallback.colorMode, fallback.accent)
  return fallback
}

function persistTheme(next: StoredTheme) {
  try {
    localStorage.setItem('qz_theme_v3', JSON.stringify(next))
  } catch {}
}

interface ThemeState extends StoredTheme {
  setStyle: (style: ThemeStyle) => void
  setColorMode: (colorMode: ColorMode) => void
  toggleColorMode: () => void
  setAccent: (accent: string) => void
  resetAccent: () => void
}

const initial = getInitialTheme()

export const useThemeStore = create<ThemeState>((set, get) => ({
  ...initial,
  setStyle: (style) => {
    const { colorMode, accent } = get()
    applyDomTheme(style, colorMode, accent)
    persistTheme({ style, colorMode, accent })
    set({ style })
  },
  setColorMode: (colorMode) => {
    const { style, accent } = get()
    applyDomTheme(style, colorMode, accent)
    persistTheme({ style, colorMode, accent })
    set({ colorMode })
  },
  toggleColorMode: () => {
    const next: ColorMode = get().colorMode === 'dark' ? 'light' : 'dark'
    get().setColorMode(next)
  },
  setAccent: (rawAccent) => {
    const accent = normalizeHex(rawAccent)
    const { style, colorMode } = get()
    applyDomTheme(style, colorMode, accent)
    persistTheme({ style, colorMode, accent })
    set({ accent })
  },
  resetAccent: () => {
    get().setAccent(DEFAULT_ACCENT)
  },
}))
