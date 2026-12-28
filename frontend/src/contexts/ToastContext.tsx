import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, AlertCircle, Info, AlertTriangle, X } from 'lucide-react'
import { cn } from '@/lib/utils'

type ToastTone = 'success' | 'error' | 'info' | 'warning'

interface ToastItem {
  id: number
  tone: ToastTone
  message: string
}

interface ToastApi {
  success: (message: string) => void
  error: (message: string) => void
  info: (message: string) => void
  warning: (message: string) => void
}

const ToastContext = createContext<ToastApi | null>(null)

let nextToastId = 1

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const timers = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map())

  useEffect(() => {
    const active = timers.current
    return () => {
      active.forEach((timer) => clearTimeout(timer))
      active.clear()
    }
  }, [])

  const push = useCallback((tone: ToastTone, message: string) => {
    const id = nextToastId++
    setItems((prev) => [...prev.slice(-4), { id, tone, message }])
    const timer = setTimeout(() => {
      timers.current.delete(id)
      setItems((prev) => prev.filter((t) => t.id !== id))
    }, tone === 'error' ? 5000 : 3200)
    timers.current.set(id, timer)
  }, [])

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id)
    if (timer != null) {
      clearTimeout(timer)
      timers.current.delete(id)
    }
    setItems((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const api = useMemo<ToastApi>(
    () => ({
      success: (m) => push('success', m),
      error: (m) => push('error', m),
      info: (m) => push('info', m),
      warning: (m) => push('warning', m),
    }),
    [push],
  )

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed right-4 bottom-4 z-[100] flex max-w-sm flex-col gap-2"
      >
        {items.map((item) => (
          <div
            key={item.id}
            role={item.tone === 'error' ? 'alert' : 'status'}
            className={cn(
              'pointer-events-auto flex items-center gap-2.5 rounded-lg border bg-card px-3.5 py-2.5 text-sm text-card-foreground shadow-md',
              item.tone === 'error' && 'border-destructive/40',
            )}
          >
            {item.tone === 'success' && <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--status-ok)]" />}
            {item.tone === 'error' && <AlertCircle className="h-4 w-4 shrink-0 text-[var(--status-danger)]" />}
            {item.tone === 'warning' && <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--status-warn)]" />}
            {item.tone === 'info' && <Info className="h-4 w-4 shrink-0 text-muted-foreground" />}
            <span className="min-w-0 flex-1 break-words">{item.message}</span>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              aria-label="关闭提示"
              className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used within ToastProvider')
  return ctx
}
