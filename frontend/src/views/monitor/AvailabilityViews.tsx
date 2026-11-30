/**
 * [INPUT]: depends on react, echarts, SectionCard from ReuiBlocks, EChartBox, useThemeStore, and HeatmapData type
 * [OUTPUT]: exports HEAT_RANGES, HeatRange type, and ClusterHealthStream component
 * [POS]: sole availability visualization on MonitorView rendering glowing cluster health stream bars
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useMemo } from 'react'
import type { EChartsOption } from 'echarts'
import * as echarts from 'echarts'
import { SectionCard } from '@/components/ui/ReuiBlocks'
import { EChartBox } from '@/hooks/useECharts'
import { useThemeStore } from '@/stores/theme'
import type { HeatmapData } from './mockData'

export const HEAT_RANGES = ['1h', '6h', '24h', '7d'] as const
export type HeatRange = (typeof HEAT_RANGES)[number]

function fmtBucketTime(ts: number, range: string): string {
  if (!ts) return ''
  const d = new Date(ts * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  if (range === '7d' || range === '24h') {
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function ClusterHealthStream({
  heatData,
  heatRange,
  onRangeChange,
  isDemo = false,
}: {
  heatData: HeatmapData | null
  heatRange: HeatRange
  onRangeChange: (r: HeatRange) => void
  isDemo?: boolean
}) {
  const colorMode = useThemeStore((s) => s.colorMode)
  const accent = useThemeStore((s) => s.accent)

  const servers = heatData?.servers || []
  const buckets = heatData?.buckets || []
  const matrix = heatData?.matrix || []

  const { overallSla, bucketScores, knownSlots } = useMemo(() => {
    if (!servers.length || !buckets.length) {
      return { overallSla: null as number | null, bucketScores: [] as number[], knownSlots: 0 }
    }
    let okSlots = 0
    let known = 0
    const scores = buckets.map((_, x) => {
      let sum = 0
      let cnt = 0
      for (let y = 0; y < servers.length; y++) {
        const v = matrix[y]?.[x] ?? 3
        if (v !== 3) {
          cnt++
          known++
          if (v === 0 || v === 1) okSlots++
          sum += v === 0 ? 98 : v === 1 ? 68 : 28
        }
      }
      return cnt ? Math.round(sum / cnt) : 0
    })
    const sla = known ? Math.round((okSlots / known) * 1000) / 10 : null
    return { overallSla: sla, bucketScores: scores, knownSlots: known }
  }, [servers.length, buckets, matrix])

  const streamOption = useMemo<EChartsOption | null>(() => {
    if (!servers.length || !buckets.length || knownSlots === 0) return null
    const isDark = colorMode === 'dark'
    const labelColor = isDark ? '#94a3b8' : '#64748b'
    const gridColor = isDark ? 'rgba(255,255,255,0.06)' : '#f1f5f9'

    return {
      grid: { left: 8, right: 8, top: 20, bottom: 24, containLabel: true },
      tooltip: {
        trigger: 'axis',
        backgroundColor: isDark ? '#161923' : '#ffffff',
        borderColor: isDark ? 'rgba(255,255,255,0.1)' : '#e2e8f0',
        textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 12 },
        axisPointer: { type: 'shadow', shadowStyle: { color: accent + '12' } },
        formatter: (params: any) => {
          const item = Array.isArray(params) ? params[0] : params
          const ts = buckets[item.dataIndex]
          return `${fmtBucketTime(ts, heatRange)}<br/>集群健康指数：<b>${item.value}%</b>`
        },
      },
      xAxis: {
        type: 'category',
        data: buckets.map((t) => fmtBucketTime(t, heatRange).slice(-5)),
        axisLabel: { color: labelColor, fontSize: 10, hideOverlap: true },
        axisTick: { show: false },
        axisLine: { show: false },
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: 100,
        splitLine: { lineStyle: { color: gridColor } },
        axisLabel: { color: labelColor, fontSize: 10, formatter: '{value}%' },
      },
      series: [
        {
          name: '健康脉冲',
          type: 'bar',
          barMaxWidth: 12,
          data: bucketScores,
          itemStyle: {
            borderRadius: [6, 6, 2, 2],
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: accent },
              { offset: 1, color: accent + '24' },
            ]),
          },
        },
        {
          name: '平滑趋势',
          type: 'line',
          smooth: 0.4,
          showSymbol: false,
          lineStyle: { width: 1.5, color: accent, opacity: 0.55 },
          data: bucketScores,
        },
      ],
    }
  }, [servers.length, buckets, bucketScores, knownSlots, colorMode, accent, heatRange])

  return (
    <SectionCard
      title="服务器可用性"
      subtitle={
        servers.length ? (
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>{servers.length} 台节点</span>
            {overallSla === null ? (
              <span className="rounded-full bg-surface-secondary px-2 py-0.5 text-[11px] font-semibold text-muted">
                暂无有效采样
              </span>
            ) : (
              <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-semibold text-success tabular-nums">
                综合可用率 {overallSla.toFixed(1)}%
              </span>
            )}
            {isDemo ? (
              <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning">
                演示数据
              </span>
            ) : null}
          </span>
        ) : (
          '暂无历史采样'
        )
      }
      extra={
        <div role="group" aria-label="时间范围" className="flex items-center gap-1 rounded-full bg-surface-secondary p-0.5">
          {HEAT_RANGES.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={heatRange === r}
              onClick={() => onRangeChange(r)}
              className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                heatRange === r ? 'bg-segment text-segment-foreground shadow-xs' : 'text-muted hover:text-foreground'
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      }
    >
      {streamOption ? (
        <EChartBox option={streamOption} style={{ height: 195 }} />
      ) : (
        <div className="py-8 text-center text-xs text-muted">
          {servers.length > 0 && knownSlots === 0
            ? '暂无有效采样，待探针上报后自动计算可用率'
            : '暂无探针历史数据（可开启右上角「演示数据预览」查看效果）'}
        </div>
      )}
    </SectionCard>
  )
}
