/**
 * [INPUT]: depends on no external runtime dependencies
 * [OUTPUT]: exports MonitorServer, MonitorSpark, MonitorHeatmap types and getDemoMonitorSnapshot helper
 * [POS]: shared types and optional empty-DB preview dataset for MonitorView and ServerProbeCard
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
export interface ServerMetrics {
  cpu_percent: number
  mem_used: number
  mem_total: number
  swap_used: number
  swap_total: number
  disk_used: number
  disk_total: number
  net_up: number
  net_down: number
  load1: number
  load5: number
  load15: number
  tcp_connections?: number
  process_count?: number
  uptime: number
  platform?: string
  arch?: string
}

export interface Spark {
  name: string
  cpu: number[]
  net_up: number[]
  net_down: number[]
}

export interface PublicTraffic {
  used_bytes: number
  limit_bytes: number
  cycle_start: number
  next_reset: number
  accounting_mode: string
  sample_count: number
  coverage_start: number
  calibrated: boolean
}

export interface MonitorServer {
  name: string
  status: 'online' | 'offline'
  location: string
  provider: string
  spec: string
  days_left?: number | null
  price?: number
  traffic?: PublicTraffic
  metrics: ServerMetrics | null
  last_seen: number
  spark?: Spark | null
}

export interface HeatmapData {
  servers: { name: string }[]
  buckets: number[]
  matrix: number[][]
  range: string
  state_count?: number
}

export function getDemoMonitorSnapshot(): { servers: MonitorServer[]; heatmap: HeatmapData } {
  const now = Math.floor(Date.now() / 1000)
  const mkCpu = (base: number) =>
    Array.from({ length: 24 }, (_, i) => Math.max(2, Math.min(96, base + Math.sin(i * 0.5) * 9 + ((i * 7) % 11) - 5)))

  const servers: MonitorServer[] = [
    {
      name: 'JP-Tokyo-Edge-01',
      status: 'online',
      location: '东京 · JP',
      provider: 'Oracle Cloud',
      spec: '4C · 24G',
      days_left: 28,
      price: 0,
      last_seen: now - 8,
      spark: { name: 'JP-Tokyo-Edge-01', cpu: mkCpu(24), net_up: [], net_down: [] },
      traffic: {
        used_bytes: 1.42 * 1024 ** 4,
        limit_bytes: 10 * 1024 ** 4,
        cycle_start: now - 15 * 86400,
        next_reset: now + 15 * 86400,
        accounting_mode: 'tx',
        sample_count: 120,
        coverage_start: now - 15 * 86400,
        calibrated: true,
      },
      metrics: {
        cpu_percent: 23.4,
        mem_used: 8.6 * 1024 ** 3,
        mem_total: 24 * 1024 ** 3,
        swap_used: 120 * 1024 ** 2,
        swap_total: 2 * 1024 ** 3,
        disk_used: 38 * 1024 ** 3,
        disk_total: 100 * 1024 ** 3,
        net_up: 42.5 * 1024 ** 2,
        net_down: 38.1 * 1024 ** 2,
        load1: 0.62,
        load5: 0.58,
        load15: 0.51,
        tcp_connections: 318,
        process_count: 112,
        uptime: 41 * 86400 + 3 * 3600,
        platform: 'Debian 12',
        arch: 'arm64',
      },
    },
    {
      name: 'HK-BGP-Relay-02',
      status: 'online',
      location: '香港 · HK',
      provider: 'DMIT',
      spec: '2C · 4G',
      days_left: 5,
      price: 98,
      last_seen: now - 5,
      spark: { name: 'HK-BGP-Relay-02', cpu: mkCpu(61), net_up: [], net_down: [] },
      traffic: {
        used_bytes: 780 * 1024 ** 3,
        limit_bytes: 1024 ** 4,
        cycle_start: now - 25 * 86400,
        next_reset: now + 5 * 86400,
        accounting_mode: 'sum',
        sample_count: 200,
        coverage_start: now - 25 * 86400,
        calibrated: true,
      },
      metrics: {
        cpu_percent: 72.1,
        mem_used: 2.9 * 1024 ** 3,
        mem_total: 4 * 1024 ** 3,
        swap_used: 0,
        swap_total: 0,
        disk_used: 19 * 1024 ** 3,
        disk_total: 40 * 1024 ** 3,
        net_up: 88.2 * 1024 ** 2,
        net_down: 91.7 * 1024 ** 2,
        load1: 1.84,
        load5: 1.62,
        load15: 1.45,
        tcp_connections: 642,
        process_count: 96,
        uptime: 18 * 86400 + 9 * 3600,
        platform: 'Ubuntu 24.04',
        arch: 'amd64',
      },
    },
    {
      name: 'SG-Landing-03',
      status: 'online',
      location: '新加坡 · SG',
      provider: 'AWS Lightsail',
      spec: '2C · 2G',
      days_left: 19,
      price: 68,
      last_seen: now - 12,
      spark: { name: 'SG-Landing-03', cpu: mkCpu(17), net_up: [], net_down: [] },
      traffic: {
        used_bytes: 620 * 1024 ** 3,
        limit_bytes: 3 * 1024 ** 4,
        cycle_start: now - 11 * 86400,
        next_reset: now + 19 * 86400,
        accounting_mode: 'max',
        sample_count: 88,
        coverage_start: now - 11 * 86400,
        calibrated: false,
      },
      metrics: {
        cpu_percent: 16.8,
        mem_used: 1.1 * 1024 ** 3,
        mem_total: 2 * 1024 ** 3,
        swap_used: 64 * 1024 ** 2,
        swap_total: 1024 ** 3,
        disk_used: 22 * 1024 ** 3,
        disk_total: 60 * 1024 ** 3,
        net_up: 14.3 * 1024 ** 2,
        net_down: 19.6 * 1024 ** 2,
        load1: 0.24,
        load5: 0.28,
        load15: 0.25,
        tcp_connections: 145,
        process_count: 84,
        uptime: 64 * 86400,
        platform: 'Debian 12',
        arch: 'amd64',
      },
    },
  ]

  const buckets = Array.from({ length: 24 }, (_, i) => now - (23 - i) * 3600)
  const matrix = [
    buckets.map(() => 0),
    buckets.map((_, i) => (i >= 18 && i <= 21 ? 1 : 0)),
    buckets.map((_, i) => (i === 10 ? 3 : 0)),
  ]

  return {
    servers,
    heatmap: {
      servers: servers.map((s) => ({ name: s.name })),
      buckets,
      matrix,
      range: '24h',
      state_count: 4,
    },
  }
}
