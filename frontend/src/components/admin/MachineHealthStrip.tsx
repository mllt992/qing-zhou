/**
 * [INPUT]: depends on react, react-router-dom, SectionCard from ReuiBlocks, Spinner from @heroui/react, apiGet, useAuthStore, useThemeStore, appToast
 * [OUTPUT]: exports MachineHealthStrip multi-machine canvas timeline strip component
 * [POS]: renders 35-day probe sample history bars (online intensity / bridge / offline gap) on AdminMonitorView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Spinner } from '@heroui/react'
import { apiGet } from '@/api/client'
import { SectionCard } from '@/components/ui/ReuiBlocks'
import { appToast } from '@/components/ui/ToastProvider'
import { useAuthStore } from '@/stores/auth'
import { useThemeStore } from '@/stores/theme'
import { fmtBytes, fmtDateTime } from '@/utils/format'

type CellState = 'online' | 'gap' | 'bridge'

interface HealthCell {
  ts: number
  state: CellState
  bytes?: number
  known?: boolean
}

interface MachineStrip {
  server_id: number
  name: string
  local: boolean
  empty: boolean
  sample_count: number
  max_bytes: number
  cells: HealthCell[]
}

interface HealthTimeline {
  from: number
  to: number
  bucket_sec: number
  gap_after_sec: number
  machines: MachineStrip[]
}

const PRESETS = [
  { v: '6h', l: '近 6 小时', sec: 6 * 3600 },
  { v: '24h', l: '近 24 小时', sec: 24 * 3600 },
  { v: '7d', l: '近 7 天', sec: 7 * 86400 },
  { v: '30d', l: '近 30 天', sec: 30 * 86400 },
] as const

const AXIS_H = 22
const ROW_H = 26

function mixRgb(hexA: string, hexB: string, t: number): string {
  const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const [ar, ag, ab] = parse(hexA)
  const [br, bg, bb] = parse(hexB)
  const u = Math.max(0, Math.min(1, t))
  const ch = (x: number, y: number) => Math.round(x + (y - x) * u)
  return `rgb(${ch(ar, br)}, ${ch(ag, bg)}, ${ch(ab, bb)})`
}

function paintGap(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, isDark: boolean) {
  ctx.save()
  ctx.fillStyle = isDark ? 'rgba(239, 68, 68, 0.16)' : '#f6e8e6'
  ctx.fillRect(x, y, w, h)
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()
  ctx.strokeStyle = isDark ? '#f87171' : '#c2685c'
  ctx.lineWidth = 1
  for (let i = -h; i < w + h; i += 5) {
    ctx.beginPath()
    ctx.moveTo(x + i, y)
    ctx.lineTo(x + i - h, y + h)
    ctx.stroke()
  }
  ctx.restore()
}

export function MachineHealthStrip() {
  const navigate = useNavigate()
  const isAdmin = useAuthStore((s) => s.user?.is_admin)
  const colorMode = useThemeStore((s) => s.colorMode)
  const endpoint = isAdmin ? '/api/admin/monitor/health-timeline' : '/api/user/health-timeline'

  const [preset, setPreset] = useState<string>('24h')
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [tl, setTl] = useState<HealthTimeline | null>(null)
  const [tip, setTip] = useState<{ x: number; y: number; name: string; when: string; detail: string } | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  const machines = useMemo(() => tl?.machines || [], [tl])
  const plotted = useMemo(() => machines.filter((m) => m.cells?.length), [machines])
  const empties = useMemo(() => machines.filter((m) => !m.cells?.length), [machines])

  const draw = useCallback(() => {
    const cv = canvasRef.current
    if (!cv || !plotted.length) return
    const n = plotted[0].cells.length
    if (!n) return
    const isDark = colorMode === 'dark'
    const IDLE = isDark ? '#1e3a2f' : '#e4eee8'
    const BUSY = isDark ? '#22c55e' : '#3f6b52'
    const BRIDGE = isDark ? '#423a29' : '#efe6d4'
    const UNKNOWN = isDark ? '#283230' : '#d5ddd8'

    const dpr = window.devicePixelRatio || 1
    const w = cv.clientWidth || 600
    const h = AXIS_H + plotted.length * ROW_H
    cv.width = Math.max(1, Math.floor(w * dpr))
    cv.height = Math.max(1, Math.floor(h * dpr))
    cv.style.height = `${h}px`

    const ctx = cv.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)

    ctx.font = '11px sans-serif'
    ctx.fillStyle = isDark ? '#94a3b8' : '#64748b'
    const span = (tl?.to || 0) - (tl?.from || 0)
    const fmtTick = (ts: number) => {
      const d = new Date(ts * 1000)
      const pad = (v: number) => String(v).padStart(2, '0')
      if (span <= 48 * 3600) return `${pad(d.getHours())}:${pad(d.getMinutes())}`
      return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:00`
    }

    const ticks = 4
    for (let i = 0; i <= ticks; i++) {
      const idx = Math.min(n - 1, Math.round(((n - 1) * i) / ticks))
      const x = (idx / n) * w
      ctx.fillText(fmtTick(plotted[0].cells[idx].ts), Math.min(w - 52, Math.max(0, x - 14)), 14)
    }

    const cellW = w / n
    plotted.forEach((m, ri) => {
      const y = AXIS_H + ri * ROW_H + 4
      const bh = ROW_H - 8
      const max = m.max_bytes || 0
      const cells = m.cells
      let i = 0
      while (i < cells.length) {
        const c = cells[i]
        let j = i + 1
        if (c.state !== 'online') {
          while (j < cells.length && cells[j].state === c.state) j++
        }
        let x = (i / n) * w
        let rw = ((j - i) / n) * w
        if (c.state === 'gap') {
          if (rw < 3) {
            x = Math.max(0, x - (3 - rw) / 2)
            rw = 3
          }
          paintGap(ctx, x, y, rw, bh, isDark)
        } else if (c.state === 'bridge' || !c.known) {
          ctx.fillStyle = c.state === 'bridge' ? BRIDGE : UNKNOWN
          ctx.fillRect(x, y, Math.max(rw, 0.6), bh)
        } else {
          const t = max > 0 ? (c.bytes || 0) / max : 0
          ctx.fillStyle = t <= 0 ? IDLE : mixRgb(IDLE, BUSY, 0.18 + 0.82 * t)
          ctx.fillRect(x, y, Math.max(rw, cellW), bh)
        }
        i = j
      }
    })
  }, [plotted, colorMode, tl])

  const load = useCallback(
    async (p: string) => {
      setTip(null)
      const span = PRESETS.find((r) => r.v === p)?.sec || 24 * 3600
      const now = Math.floor(Date.now() / 1000)
      setLoading(true)
      try {
        const data = await apiGet<HealthTimeline>(`${endpoint}?from=${now - span}&to=${now}`)
        setTl(data)
        setReady(true)
      } catch (e: any) {
        setReady(true)
        appToast.error(e?.message || '查询机器健康失败')
      } finally {
        setLoading(false)
      }
    },
    [endpoint],
  )

  useEffect(() => {
    void load(preset)
  }, [preset, load])

  useEffect(() => {
    draw()
  }, [draw])

  useEffect(() => {
    const cv = canvasRef.current
    if (!cv || typeof ResizeObserver === 'undefined') return
    const obs = new ResizeObserver(() => draw())
    obs.observe(cv.parentElement || cv)
    const hide = () => setTip(null)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      obs.disconnect()
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [draw])

  function openMachine(m: MachineStrip) {
    if (!tl || !isAdmin) return
    navigate(`/admin/monitor/${m.server_id}?from=${tl.from}&to=${tl.to}#traffic-status`)
  }

  function hitTest(ev: ReactMouseEvent<HTMLCanvasElement>) {
    const cv = canvasRef.current
    if (!cv || !plotted.length) return null
    const rect = cv.getBoundingClientRect()
    const x = ev.clientX - rect.left
    const y = ev.clientY - rect.top
    if (y < AXIS_H) return null
    const ri = Math.floor((y - AXIS_H) / ROW_H)
    if (ri < 0 || ri >= plotted.length) return null
    const cells = plotted[ri].cells
    const idx = Math.min(cells.length - 1, Math.max(0, Math.floor((x / rect.width) * cells.length)))
    const cell = cells[idx]
    let detail = ''
    if (cell.state === 'gap') detail = '探针没有上报（非零流量）'
    else if (cell.state === 'bridge') detail = '这一档没有采样，间隔未到中断'
    else if (!cell.known) detail = '探针有上报，但此档无法计算流量'
    else if (!cell.bytes) detail = '探针在线，几乎没有流量'
    else detail = `探针在线，本档流量 ${fmtBytes(cell.bytes)}`
    return { machine: plotted[ri], cell, detail }
  }

  return (
    <SectionCard
      title="机器健康时间轴"
      subtitle="颜色反映探针是否在报，深浅代表流量大小"
      extra={
        <div className="flex items-center gap-1 rounded-full bg-surface-secondary p-0.5">
          {PRESETS.map((r) => (
            <button
              key={r.v}
              type="button"
              onClick={() => setPreset(r.v)}
              className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                preset === r.v ? 'bg-segment text-segment-foreground shadow-xs' : 'text-muted hover:text-foreground'
              }`}
            >
              {r.l}
            </button>
          ))}
        </div>
      }
    >
      <p className="mb-3 text-xs leading-relaxed text-muted">
        读取已持久化的探针样本（约每分钟一条，保留 35 天）。浅色表示在线空载，斜线红区代表探针中断，点击机器行可进入对应时段流量诊断。
      </p>

      {loading && !ready ? (
        <div className="flex items-center justify-center py-8">
          <Spinner />
        </div>
      ) : ready && !machines.length ? (
        <div className="py-8 text-center text-xs text-muted">还没有机器健康采样</div>
      ) : (
        <div className="space-y-3">
          {plotted.length ? (
            <>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <i className="inline-block h-2.5 w-5 rounded-xs border border-emerald-500/30 bg-emerald-500/15" />
                  在报 · 低流量
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <i className="inline-block h-2.5 w-5 rounded-xs bg-emerald-600 dark:bg-emerald-500" />
                  在报 · 高流量
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <i className="inline-block h-2.5 w-5 rounded-xs border border-amber-500/30 bg-amber-500/20" />
                  间隔缺失（未判中断）
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <i className="inline-block h-2.5 w-5 rounded-xs border border-danger/40 bg-danger/20" />
                  探针中断
                </span>
              </div>

              <div className="flex items-start gap-2">
                <div className="w-32 shrink-0">
                  <div className="h-[22px]" />
                  {plotted.map((m) => (
                    <button
                      key={m.server_id}
                      type="button"
                      title={isAdmin ? `查看 ${m.name} 的流量状态` : m.name}
                      onClick={() => openMachine(m)}
                      className="flex h-[26px] w-full cursor-pointer items-center gap-1.5 text-left text-xs font-semibold text-foreground hover:text-accent"
                    >
                      <span className="truncate">{m.name}</span>
                      {m.local ? (
                        <span className="shrink-0 rounded border border-border px-1 text-[10px] font-normal text-muted">
                          本机
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>

                <div className="relative min-w-0 flex-1">
                  <canvas
                    ref={canvasRef}
                    className="block w-full cursor-pointer"
                    onMouseMove={(e) => {
                      const h = hitTest(e)
                      if (!h) {
                        setTip(null)
                        return
                      }
                      setTip({
                        x: e.clientX,
                        y: e.clientY,
                        name: h.machine.name,
                        when: fmtDateTime(h.cell.ts),
                        detail: h.detail,
                      })
                    }}
                    onMouseLeave={() => setTip(null)}
                    onClick={(e) => {
                      const h = hitTest(e)
                      if (h) openMachine(h.machine)
                    }}
                  />
                  {tip ? (
                    <div
                      className="pointer-events-none fixed z-50 w-56 rounded-xl border border-border bg-overlay px-3 py-2 text-xs text-overlay-foreground shadow-overlay"
                      style={{
                        left: Math.min(window.innerWidth - 236, Math.max(8, tip.x + 12)),
                        top: Math.max(8, tip.y - 68),
                      }}
                    >
                      <div className="font-semibold text-foreground">{tip.name}</div>
                      <div className="text-[11px] text-muted">{tip.when}</div>
                      <div className="mt-0.5 text-[11px] text-foreground">{tip.detail}</div>
                    </div>
                  ) : null}
                </div>
              </div>
            </>
          ) : null}

          {empties.length ? (
            <div className="flex flex-wrap gap-2 border-t border-separator pt-2.5 text-xs text-muted">
              {empties.map((m) => (
                <button
                  key={m.server_id}
                  type="button"
                  onClick={() => openMachine(m)}
                  className="cursor-pointer rounded-lg border border-border px-2 py-0.5 text-foreground hover:border-accent/50 hover:text-accent"
                >
                  {m.name}（暂无采样）
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </SectionCard>
  )
}
