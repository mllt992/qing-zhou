/**
 * [INPUT]: depends on react useState/useEffect/useRef
 * [OUTPUT]: exports useCountUp hook for smooth numeric KPI transitions
 * [POS]: animation hook shared by MonitorView and UserDashboardView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useEffect, useRef, useState } from 'react'

export function useCountUp(target: number, options: { duration?: number; round?: boolean } = {}): number {
  const { duration = 520, round = true } = options
  const [display, setDisplay] = useState<number>(Number.isFinite(target) ? target : 0)
  const currentRef = useRef<number>(Number.isFinite(target) ? target : 0)

  useEffect(() => {
    const next = Number.isFinite(target) ? target : 0
    const start = currentRef.current
    if (Math.abs(next - start) < 0.001) {
      currentRef.current = next
      setDisplay(next)
      return
    }

    const reduced =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      currentRef.current = next
      setDisplay(next)
      return
    }

    let raf = 0
    const t0 = performance.now()
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      const val = start + (next - start) * eased
      currentRef.current = val
      setDisplay(round ? Math.round(val) : val)
      if (p < 1) raf = requestAnimationFrame(step)
      else {
        currentRef.current = next
        setDisplay(round ? Math.round(next) : next)
      }
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [target, duration, round])

  return display
}
