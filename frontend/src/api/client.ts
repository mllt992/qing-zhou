/**
 * [INPUT]: depends on withRequestDeadline from ./network and useAuthStore from @/stores/auth
 * [OUTPUT]: exports ApiError, apiList, apiGet, apiGetRaw, apiPost, apiPut, apiDelete, apiDownload
 * [POS]: centralized HTTP client speaking qing-zhou {code, data, msg} envelope and raw JSON endpoints
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useAuthStore } from '@/stores/auth'
import { withRequestDeadline, type ApiRequestOptions } from './network'

export type { ApiRequestOptions } from './network'

export interface ApiError extends Error {
  status: number
}

async function request<T = any>(
  path: string,
  opts: RequestInit & ApiRequestOptions = {},
  raw = false,
): Promise<T> {
  return withRequestDeadline(opts, async (signal) => {
    const { timeoutMs: _timeoutMs, ...init } = opts
    const auth = useAuthStore.getState()
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...((opts.headers as Record<string, string>) || {}),
    }
    if (auth.token) {
      headers['Authorization'] = 'Bearer ' + auth.token
    }

    const res = await fetch(path, {
      ...init,
      signal,
      headers,
      credentials: 'include',
    })

    let body: any = null
    try {
      body = await res.json()
    } catch (err) {
      if (signal.aborted) throw signal.reason
      if (res.ok) throw err
    }

    if (!res.ok) {
      if (res.status === 401) {
        auth.logout(true)
        const h = window.location.hash
        if (
          path !== '/api/auth/me' &&
          !h.startsWith('#/oauth2/callback') &&
          h &&
          h !== '#/' &&
          !h.startsWith('#/?')
        ) {
          window.location.hash = '/?login=1'
        }
      }
      const err = new Error((body && body.msg) || `请求失败 ${res.status}`) as ApiError
      err.status = res.status
      throw err
    }

    return raw ? (body as T) : (body?.data ?? null)
  })
}

export async function apiList<T = any>(path: string, options: ApiRequestOptions = {}): Promise<T[]> {
  const data = await request<T[]>(path, options)
  return Array.isArray(data) ? data : []
}

export function apiGet<T = any>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  return request<T>(path, options)
}

export function apiGetRaw<T = any>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  return request<T>(path, options, true)
}

export function apiPost<T = any>(path: string, body?: any, options: ApiRequestOptions = {}): Promise<T> {
  return request<T>(path, {
    ...options,
    method: 'POST',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

export function apiPut<T = any>(path: string, body?: any, options: ApiRequestOptions = {}): Promise<T> {
  return request<T>(path, {
    ...options,
    method: 'PUT',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

export function apiDelete<T = any>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  return request<T>(path, { ...options, method: 'DELETE' })
}

export async function apiDownload(
  path: string,
  fallbackName: string,
  options: ApiRequestOptions = {},
): Promise<void> {
  return withRequestDeadline(options, async (signal) => {
    const auth = useAuthStore.getState()
    const res = await fetch(path, {
      signal,
      headers: auth.token ? { Authorization: 'Bearer ' + auth.token } : {},
      credentials: 'include',
    })
    if (!res.ok) {
      let msg = `请求失败 ${res.status}`
      try {
        const b = await res.json()
        if (b?.msg) msg = b.msg
      } catch {}
      const err = new Error(msg) as ApiError
      err.status = res.status
      throw err
    }

    let name = fallbackName
    const cd = res.headers.get('Content-Disposition') || ''
    const m = /filename="?([^"';]+)"?/.exec(cd)
    if (m) name = m[1]

    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  })
}
