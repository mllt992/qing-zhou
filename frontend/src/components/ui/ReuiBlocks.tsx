/**
 * [INPUT]: depends on react, Card/Chip from @heroui/react, and lucide-react icons
 * [OUTPUT]: exports BentoMetricCard, SectionCard, StatusPill, RadialGauge, SparklineSvg
 * [POS]: ReUI-inspired dense SaaS layout primitives harmonized with HeroUI v3 Mouve/Glass/Light tokens
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import type { ReactNode } from 'react'
import { Card } from '@heroui/react'

export interface BentoMetricCardProps {
  label: string
  value: string
  sub?: ReactNode
  delta?: number | null
  goodUp?: boolean
  badge?: string
  badgeTone?: 'accent' | 'success' | 'warning' | 'danger' | 'neutral'
  spark?: number[]
  sparkColor?: string
  footer?: ReactNode
  icon?: ReactNode
  onClick?: () => void
  className?: string
}

const TONE_CLS: Record<NonNullable<BentoMetricCardProps['badgeTone']>, string> = {
  accent: 'bg-accent-soft text-accent-soft-foreground',
  success: 'bg-success/15 text-success',
  warning: 'bg-warning/18 text-warning',
  danger: 'bg-danger/15 text-danger',
  neutral: 'bg-surface-secondary text-muted',
}

export function BentoMetricCard({
  label,
  value,
  sub,
  delta = null,
  goodUp = true,
  badge,
  badgeTone = 'neutral',
  spark,
  sparkColor = 'var(--accent)',
  footer,
  icon,
  onClick,
  className = '',
}: BentoMetricCardProps) {
  let deltaTone = 'bg-surface-secondary text-muted'
  let deltaPrefix = '–'
  if (delta !== null && Number.isFinite(delta)) {
    if (Math.abs(delta) >= 0.5) {
      const isGood = (delta > 0) === goodUp
      deltaTone = isGood ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger'
      deltaPrefix = delta > 0 ? '↑' : '↓'
    }
  }

  const interactiveCls = onClick
    ? 'cursor-pointer transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/40'
    : ''

  return (
    <Card
      className={`relative overflow-hidden rounded-[20px] border border-border bg-surface p-0 shadow-surface ${interactiveCls} ${className}`}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onClick()
              }
            }
          : undefined
      }
    >
      <div className="flex flex-col gap-1.5 px-4 pt-4 pb-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-medium text-muted">
            {icon}
            {label}
          </span>
          {badge && delta === null ? (
            <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE_CLS[badgeTone]}`}>
              {badge}
            </span>
          ) : null}
        </div>

        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[26px] leading-tight font-bold tracking-tight text-foreground tabular-nums">
            {value}
          </span>
          {delta !== null && Number.isFinite(delta) ? (
            <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${deltaTone}`}>
              {deltaPrefix} {Math.abs(delta).toFixed(1)}%
            </span>
          ) : null}
        </div>

        {sub ? <div className="truncate text-xs text-muted">{sub}</div> : null}
        {footer ? <div className="mt-1">{footer}</div> : null}
      </div>
      {spark && spark.length >= 2 ? (
        <div className="h-7 w-full">
          <SparklineSvg data={spark} color={sparkColor} height={28} />
        </div>
      ) : null}
    </Card>
  )
}

export interface SectionCardProps {
  title: ReactNode
  subtitle?: ReactNode
  extra?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
}

export function SectionCard({
  title,
  subtitle,
  extra,
  children,
  className = '',
  bodyClassName = 'p-4',
}: SectionCardProps) {
  return (
    <Card className={`flex flex-col rounded-[20px] border border-border bg-surface p-0 shadow-surface ${className}`}>
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-separator px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-baseline gap-2.5">
          <h3 className="text-sm font-semibold tracking-tight text-foreground">{title}</h3>
          {subtitle ? <span className="text-xs text-muted">{subtitle}</span> : null}
        </div>
        {extra ? <div className="flex items-center gap-2">{extra}</div> : null}
      </div>
      <div className={`flex-1 ${bodyClassName}`}>{children}</div>
    </Card>
  )
}

export function StatusPill({
  status,
  label,
}: {
  status: 'online' | 'offline' | 'warning' | 'info'
  label: string
}) {
  const styles: Record<typeof status, { pill: string; dot: string }> = {
    online: { pill: 'bg-success/15 text-success', dot: 'bg-success' },
    offline: { pill: 'bg-danger/15 text-danger', dot: 'bg-danger' },
    warning: { pill: 'bg-warning/18 text-warning', dot: 'bg-warning' },
    info: { pill: 'bg-accent-soft text-accent-soft-foreground', dot: 'bg-accent' },
  }
  const s = styles[status]
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${s.pill}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
      {label}
    </span>
  )
}

export function SparklineSvg({
  data,
  color = 'var(--accent)',
  height = 32,
}: {
  data: number[]
  color?: string
  height?: number
}) {
  const clean = data.filter((n) => Number.isFinite(n))
  if (clean.length < 2) return null
  const max = Math.max(...clean, 1)
  const w = 100
  const h = height
  const step = w / (clean.length - 1)
  const pts = clean.map((v, i) => `${(i * step).toFixed(1)},${(h - 2 - (v / max) * (h - 5)).toFixed(1)}`)
  const line = pts.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt}`).join(' ')
  const area = `${line} L${w},${h} L0,${h} Z`

  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="block h-full w-full">
      <path d={area} fill={color} opacity={0.14} />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth={1.6}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

export function RadialGauge({
  label,
  value,
  sub,
}: {
  label: string
  value: number
  sub?: string
}) {
  const clamped = Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0))
  const r = 25
  const c = 2 * Math.PI * r
  const offset = c * (1 - clamped / 100)
  const strokeColor =
    clamped >= 90 ? 'var(--danger)' : clamped >= 70 ? 'var(--warning)' : 'var(--success)'

  return (
    <div className="flex flex-col items-center gap-1 rounded-2xl bg-surface-secondary/70 px-2 py-2.5">
      <div className="relative h-14 w-14">
        <svg viewBox="0 0 60 60" className="h-full w-full -rotate-90">
          <circle cx="30" cy="30" r={r} fill="none" stroke="var(--border)" strokeWidth="5" />
          <circle
            cx="30"
            cy="30"
            r={r}
            fill="none"
            stroke={strokeColor}
            strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={offset}
            className="transition-all duration-500 ease-out"
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center text-xs font-bold text-foreground tabular-nums">
          {clamped.toFixed(0)}
          <span className="ml-0.5 text-[10px] font-medium text-muted">%</span>
        </div>
      </div>
      <span className="text-[11px] font-semibold text-foreground">{label}</span>
      {sub ? <span className="max-w-full truncate text-[10px] text-muted">{sub}</span> : null}
    </div>
  )
}
