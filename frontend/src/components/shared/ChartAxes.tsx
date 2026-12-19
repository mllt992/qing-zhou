import { type ReactNode } from 'react'

export const DAY_MS = 86_400_000
export const chartDay = (day: string | null | undefined) => day ? Date.parse(`${day}T00:00:00Z`) : NaN
export type ChartUnit = 'bytes' | '积分' | '单' | '个' | '%'
export type ChartPoint = { x: number; value: number | null; title?: string }
export type ChartSeries = { name: string; color: string; points: ChartPoint[] }

const number = (value: number) => value.toLocaleString('zh-CN', { maximumFractionDigits: 2, notation: Math.abs(value) >= 100000 ? 'compact' : 'standard', useGrouping: false })
const numeric = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n)

export function chartScale(values: number[], unit: ChartUnit, fixed?: [number, number]) {
  const low = Math.min(0, ...values)
  const high = Math.max(0, ...values)
  const magnitude = Math.max(Math.abs(low), high)
  const index = unit === 'bytes' && magnitude > 0 ? Math.min(5, Math.max(0, Math.floor(Math.log(magnitude) / Math.log(1024)))) : 0
  const divisor = 1024 ** index
  const axisUnit = unit === 'bytes' ? ['B', 'KB', 'MB', 'GB', 'TB', 'PB'][index] : unit
  const raw = Math.max(1, (high - low) / divisor / 4)
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 2.5, 5, 10].find(n => n * power >= raw) ?? 10) * power
  const increment = (unit === 'bytes' ? step : Math.ceil(step)) * divisor
  const min = fixed?.[0] ?? Math.floor(low / increment) * increment
  const max = fixed?.[1] ?? (Math.ceil(high / increment) * increment || (min === 0 ? increment : 0))
  const divisions = fixed ? 4 : Math.round((max - min) / increment)
  const ticks = Array.from({ length: divisions + 1 }, (_, i) => min + (max - min) * i / divisions)
  return { min, max, ticks, unit: axisUnit, label: (value: number) => number(value / divisor) }
}

export function chartDateLabel(ts: number, span: number, utc = false) {
  const opts: Intl.DateTimeFormatOptions = span < DAY_MS
    ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
    : span >= DAY_MS * 365 ? { year: 'numeric', month: '2-digit' } : { month: '2-digit', day: '2-digit' }
  return new Intl.DateTimeFormat('zh-CN', { ...opts, ...(utc ? { timeZone: 'UTC' } : {}) }).format(ts)
}

export function ChartTimeTicks({ start, end, format, label = '日期' }: {
  start: number; end: number; format: (ts: number) => string; label?: string
}) {
  const middle = format((start+end)/2)
  const positions = end <= start || format(start) === format(end) ? [0.5]
    : middle === format(start) || middle === format(end) ? [0,1] : [0,0.5,1]
  return <div className="min-w-0 text-[11px] leading-snug text-muted-foreground">
    <div data-chart-axis="x" aria-label={`横轴：${label}`} className="relative flex min-h-5 justify-between gap-1 border-t border-foreground/30 tabular-nums">
      {positions.map((pos) => {
        const val = format(start + (end - start) * pos)
        return <span key={pos} data-axis-tick className={`relative min-w-0 whitespace-nowrap border-t-2 border-foreground/35 pt-1 ${positions.length === 1 ? 'mx-auto' : ''}`} style={positions.length > 1 && pos === 0.5 ? { position:'absolute', left:'50%', transform:'translateX(-50%)' } : undefined}>{val}</span>
      })}
    </div>
    <div className="pt-0.5 text-center">{label}</div>
  </div>
}

export function TimeChart({ label, xLabel = '日期', yLabel, unit, series, step = DAY_MS, domain, fixed, mode = 'line', formatX, compact = false, notes, bands = [] }: {
  label: string; xLabel?: string; yLabel: string; unit: ChartUnit; series: ChartSeries[]; step?: number;
  domain?: [number, number]; fixed?: [number, number]; mode?: 'line' | 'bars' | 'stacked';
  formatX?: (value: number, span: number) => string; compact?: boolean; notes?: ReactNode;
  bands?: { from: number; to: number; color: string }[];
}) {
  const prepared = series.map(s => ({ ...s, points: s.points.filter(p => numeric(p.x)).sort((a,b) => a.x - b.x) }))
  const points = prepared.flatMap(s => s.points)
  const valid = points.filter(p => numeric(p.value))
  const [start, end] = domain ?? (points.length ? [Math.min(...points.map(p => p.x)), Math.max(...points.map(p => p.x))] : [0, 0])
  const span = end - start
  const width = 1000
  const height = 100
  const times = new Map<number, number>()
  if (mode === 'stacked') valid.forEach(p => times.set(p.x, (times.get(p.x) ?? 0) + (p.value ?? 0)))
  const axis = chartScale(mode === 'stacked' ? [...times.values()] : valid.map(p => p.value!), unit, fixed)
  const x = (t: number) => span <= 0 ? width / 2 : 8 + (t - start) / span * (width - 16)
  const y = (n: number) => (1 - (Math.max(axis.min, Math.min(axis.max, n)) - axis.min) / (axis.max - axis.min)) * height
  const textX = (value: number) => formatX?.(value, span) ?? chartDateLabel(value, Math.max(span, step), true)
  const tickTitle = `${yLabel}（${axis.unit}）`
  const barWidth = Math.max(2, Math.min(52, span > 0 ? 680 * step / span : 52))
  const mark = mode === 'line' ? (p: ChartPoint, name: string) => p.title ?? `${name} · ${textX(p.x)} · ${axis.label(p.value!)} ${axis.unit}` : (p: ChartPoint, name: string) => p.title ?? `${textX(p.x)} · ${name} ${axis.label(p.value!)} ${axis.unit}`
  const stacked = new Map<number, number>()
  return <figure aria-label={label} className="m-0 min-w-0 space-y-1.5">
    <figcaption className="text-xs font-medium" data-chart-unit={axis.unit}>{tickTitle}</figcaption>
    <div className={`grid min-w-0 gap-x-2 gap-y-1 ${compact ? 'grid-cols-[2.25rem_minmax(0,1fr)]' : 'grid-cols-[3.15rem_minmax(0,1fr)]'}`}>
      <div data-chart-axis="y" aria-label={`纵轴：${tickTitle}`} className="relative text-right text-[10px] tabular-nums text-muted-foreground">
        {axis.ticks.map(tick => <span key={tick} data-axis-tick className="absolute right-0 -translate-y-1/2 whitespace-nowrap" style={{top:y(tick)+'%'}}>{axis.label(tick)}</span>)}
      </div>
      <svg data-chart-plot role="img" aria-label={label} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className={`mt-0 min-w-0 w-full overflow-visible border-l border-foreground/35 ${compact ? 'h-16' : 'h-32 sm:h-40'}`}>
        {bands.map((b,i) => <rect aria-hidden="true" key={i} x={x(b.from)} y={0} width={Math.max(0,x(b.to)-x(b.from))} height={height} fill={b.color} />)}
        {axis.ticks.map(tick => <line key={tick} x1={0} x2={width} y1={y(tick)} y2={y(tick)} stroke={tick===0 ? 'currentColor' : 'var(--border)'} opacity={tick===0 ? .4 : 1} vectorEffect="non-scaling-stroke" />)}
        {prepared.map((s, si) => <g key={si} aria-label={s.name}>
          {s.points.map((p, i) => {
            if (!numeric(p.value)) return null
            const previous = s.points[i-1]
            const title = mark(p,s.name)
            if (mode === 'line') return <g key={i}>
              {previous && numeric(previous.value) && Math.abs(p.x - previous.x - step) <= 1 && <line data-chart-segment x1={x(previous.x)} y1={y(previous.value)} x2={x(p.x)} y2={y(p.value)}
                stroke={s.color} strokeWidth="1.8" vectorEffect="non-scaling-stroke"/>}
              <line data-chart-sample x1={x(p.x)} x2={x(p.x)+.01} y1={y(p.value)} y2={y(p.value)} stroke={s.color} strokeWidth="4" strokeLinecap="round" vectorEffect="non-scaling-stroke"><title>{title}</title></line>
            </g>
            const base = mode === 'stacked' ? stacked.get(p.x) ?? 0 : 0
            const top = base + p.value
            if (mode === 'stacked') stacked.set(p.x,top)
            const left = Math.max(0, Math.min(width-barWidth,x(p.x)-barWidth/2))
            return p.value === 0
              ? <line key={i} data-chart-zero x1={left} x2={left+barWidth} y1={y(base)} y2={y(base)} stroke={s.color} strokeWidth="1.5" vectorEffect="non-scaling-stroke"><title>{title}</title></line>
              : <rect key={i} data-chart-bar x={left} y={Math.min(y(base),y(top))} width={barWidth} height={Math.abs(y(base)-y(top))} fill={s.color}><title>{title}</title></rect>
          })}
        </g>)}
      </svg>
      <div aria-hidden="true" />
      <ChartTimeTicks start={start} end={end} format={textX} label={xLabel} />
    </div>
    {series.length > 1 && <ul aria-label="图例" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">{series.map((item,i) => <li key={i} className="inline-flex items-center gap-1"><span aria-hidden="true" className="size-2 rounded-sm" style={{background:item.color}} />{item.name}</li>)}</ul>}
    {notes}
  </figure>
}

export function CategoryBars({ label, category, valueLabel, unit, rows }: {
  label: string; category: string; valueLabel: string; unit: ChartUnit;
  rows: { name: string; value: number; text: string }[];
}) {
  const axis = chartScale(rows.map(row=>row.value),unit)
  const labels = [axis.min, (axis.min+axis.max)/2, axis.max]
  return <figure aria-label={label} className="m-0 min-w-0 space-y-2">
    <div className="grid min-w-0 grid-cols-[minmax(4rem,33%)_minmax(0,1fr)] gap-x-2 gap-y-2 text-xs">
      <span data-chart-axis="y" className="text-muted-foreground">{category}</span>
      <div data-chart-axis="x" data-chart-unit={axis.unit} aria-label={`横轴：${valueLabel}（${axis.unit}）`} className="min-w-0 text-muted-foreground">
        <div>{valueLabel}（{axis.unit}）</div>
        <div className="flex justify-between gap-1 border-b border-foreground/40 tabular-nums">{labels.map(v=><span key={v} data-axis-tick>{axis.label(v)}</span>)}</div>
      </div>
    </div>
    <ol aria-label={label} className="space-y-2">
      {rows.map((row,i) => <li key={i} className="grid min-w-0 grid-cols-[minmax(4rem,33%)_minmax(0,1fr)] items-center gap-x-2 text-xs">
        <span title={row.name} className="min-w-0 truncate font-medium">{row.name}</span>
        <div className="min-w-0 space-y-1 border-l border-foreground/35 pl-1">
          <div className="text-right font-medium tabular-nums">{row.text}</div>
          <div className="relative h-2 overflow-hidden rounded-r bg-muted" aria-hidden="true" data-chart-bar>
            <div className="absolute top-0 bottom-0 left-1/2 border-l border-foreground/25" />
            <div className="relative h-full rounded-r bg-primary/85" style={{width:`${100*row.value/axis.max}%`}} />
          </div>
        </div>
      </li>)}
    </ol>
  </figure>
}

export function HeatTimeAxis({ times, rowAxis = '服务器' }: { times: number[]; rowAxis?: string }) {
  const valid = times.filter(Number.isFinite)
  if (!valid.length) return null
  const start = Math.min(...valid)
  const end = Math.max(...valid)
  return <div className="qzmon-timeline-row mt-2 text-xs">
    <span data-chart-axis="y" className="text-muted-foreground">{rowAxis}</span>
    <ChartTimeTicks start={start} end={end} label="时间（本地时区）" format={(t)=>chartDateLabel(t,end-start)} />
  </div>
}
