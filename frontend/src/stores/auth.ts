/**
 * [INPUT]: depends on zustand and apiGet/apiPost from @/api/client
 * [OUTPUT]: exports User interface and useAuthStore (session, login, register, logout, init, loginFromCookie)
 * [POS]: authentication state store backed by qz_token in localStorage and /api/auth/*
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { create } from 'zustand'
import { apiGet, apiPost } from '@/api/client'

export interface User {
  id: number
  username: string
  email: string
  email_verified: boolean
  email_change_via_oidc?: boolean
  role: string
  is_admin: boolean
  status: string
  points: number
}

interface RegisterResult {
  token?: string
  user?: User
  need_verify?: boolean
  message?: string
}

interface AuthState {
  token: string
  user: User | null
  loaded: boolean
  login: (username: string, password: string) => Promise<void>
  register: (username: string, password: string, code?: string, email?: string) => Promise<RegisterResult>
  fetchMe: () => Promise<void>
  logout: (localOnly?: boolean) => void
  init: () => Promise<void>
  loginFromCookie: () => Promise<void>
}

let initPromise: Promise<void> | null = null

export const useAuthStore = create<AuthState>((set, get) => ({
  token: localStorage.getItem('qz_token') || '',
  user: null,
  loaded: false,

  login: async (username, password) => {
    const data = await apiPost<{ token: string; user: User }>('/api/auth/login', { username, password })
    localStorage.setItem('qz_token', data.token)
    set({ token: data.token, user: data.user, loaded: true })
  },

  register: async (username, password, code, email) => {
    const body: Record<string, string> = { username, password }
    if (code) body.code = code
    if (email) body.email = email
    const data = await apiPost<RegisterResult>('/api/auth/register', body)
    if (data?.need_verify || !data?.token) {
      return data
    }
    localStorage.setItem('qz_token', data.token)
    set({ token: data.token, user: data.user ?? null, loaded: true })
    return data
  },

  fetchMe: async () => {
    try {
      const user = await apiGet<User>('/api/auth/me')
      set({ user })
    } catch (e: any) {
      if (e?.status === 401) get().logout(true)
    }
  },

  logout: (localOnly = false) => {
    const { token, user } = get()
    if (!localOnly && (token || user)) {
      apiPost('/api/auth/logout').catch(() => {})
    }
    localStorage.removeItem('qz_token')
    set({ token: '', user: null })
  },

  init: async () => {
    if (get().loaded) return
    if (initPromise) return initPromise
    initPromise = (async () => {
      try {
        await get().fetchMe()
      } catch {}
      set({ loaded: true })
    })()
    return initPromise
  },

  loginFromCookie: async () => {
    get().logout(true)
    const user = await apiGet<User>('/api/auth/me')
    if (!user) throw new Error('登录会话未建立，请重新登录')
    set({ user, loaded: true })
  },
}))
