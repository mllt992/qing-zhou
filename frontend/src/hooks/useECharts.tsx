/**
 * [INPUT]: depends on react, echarts, and useThemeStore from @/stores/theme
 * [OUTPUT]: exports EChartBox component with ResizeObserver, zero-width guard, and theme reactivity
 * [POS]: declarative ECharts wrapper preventing 0-width hidden-tab canvases and reacting to style/mode/accent changes
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'
import { useThemeStore } from '@/stores/theme'

export interface EChartBoxProps {
  option: echarts.EChartsOption | null
  className?: string
  style?: React.CSSProperties
}

export function EChartBox({ option, className = 'w-full', style }: EChartBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<echarts.ECharts | null>(null)
  const themeStyle = useThemeStore((s) => s.style)
  const colorMode = useThemeStore((s) => s.colorMode)
  const accent = useThemeStore((s) => s.accent)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const ensureAndRender = () => {
      if (!el.clientWidth || !el.clientHeight) return
      if (!chartRef.current) {
        chartRef.current = echarts.init(el)
      }
      if (option) {
        chartRef.current.setOption(option, true)
      }
      chartRef.current.resize()
    }

    ensureAndRender()

    const observer = new ResizeObserver(() => {
      ensureAndRender()
    })
    observer.observe(el)

    return () => {
      observer.disconnect()
    }
  }, [option, themeStyle, colorMode, accent])

  useEffect(() => {
    return () => {
      chartRef.current?.dispose()
      chartRef.current = null
    }
  }, [])

  return <div ref={containerRef} className={className} style={style} />
}
