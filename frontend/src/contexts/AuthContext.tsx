import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { apiGet, apiPost, getStoredToken, setStoredToken, setUnauthorizedHandler } from '@/api'

export interface User {
  id: number
  username: string
  nickname?: string
  email: string
  email_verified: boolean
  email_change_via_oidc?: boolean
  role: string
  is_admin: boolean
  staff_role?: '' | 'auditor' | 'operator'
  status: string
  points: number
}

interface AuthContextValue {
  token: string
  user: User | null
  loaded: boolean
  isLoggedIn: boolean
  isAdmin: boolean
  login: (username: string, password: string) => Promise<void>
  register: (
    username: string,
    password: string,
    code?: string,
    email?: string,
  ) => Promise<{ token?: string; user?: User; need_verify?: boolean; message?: string }>
  fetchMe: () => Promise<void>
  logout: (localOnly?: boolean) => void
  loginFromCookie: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string>(() => getStoredToken())
  const [user, setUser] = useState<User | null>(null)
  const [loaded, setLoaded] = useState(false)
  const initStarted = useRef(false)

  const logout = useCallback((localOnly = false) => {
    if (!localOnly && (getStoredToken() || user)) {
      apiPost('/api/auth/logout').catch(() => {})
    }
    setStoredToken('')
    setToken('')
    setUser(null)
  }, [user])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setToken('')
      setUser(null)
    })
    return () => setUnauthorizedHandler(null)
  }, [])

  const fetchMe = useCallback(async () => {
    try {
      const me = await apiGet<User>('/api/auth/me')
      setUser(me)
    } catch (e: any) {
      if (e?.status === 401) {
        setStoredToken('')
        setToken('')
        setUser(null)
      }
    }
  }, [])

  useEffect(() => {
    if (initStarted.current) return
    initStarted.current = true
    ;(async () => {
      try {
        await fetchMe()
      } catch {}
      setLoaded(true)
    })()
  }, [fetchMe])

  const login = useCallback(async (username: string, password: string) => {
    const data = await apiPost<{ token: string; user: User }>('/api/auth/login', { username, password })
    setStoredToken(data.token)
    setToken(data.token)
    setUser(data.user)
    setLoaded(true)
  }, [])

  const register = useCallback(
    async (username: string, password: string, code?: string, email?: string) => {
      const body: Record<string, string> = { username, password }
      if (code) body.code = code
      if (email) body.email = email
      const data = await apiPost<{
        token?: string
        user?: User
        need_verify?: boolean
        message?: string
      }>('/api/auth/register', body)
      if (data?.need_verify || !data?.token) {
        return data
      }
      setStoredToken(data.token)
      setToken(data.token)
      setUser(data.user ?? null)
      setLoaded(true)
      return data
    },
    [],
  )

  const loginFromCookie = useCallback(async () => {
    setStoredToken('')
    setToken('')
    const me = await apiGet<User>('/api/auth/me')
    if (!me) throw new Error('登录会话未建立，请重新登录')
    setUser(me)
    setLoaded(true)
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({
      token,
      user,
      loaded,
      isLoggedIn: !!user,
      isAdmin: !!user?.is_admin,
      login,
      register,
      fetchMe,
      logout,
      loginFromCookie,
    }),
    [token, user, loaded, login, register, fetchMe, logout, loginFromCookie],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
