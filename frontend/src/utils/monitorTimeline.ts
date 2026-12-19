export interface HealthCell {
  ts: number
  state: 'online' | 'bridge' | 'gap'
  known?: boolean
  bytes?: number
}

export interface HealthTimeline {
  machines: { server_id: number; name: string; empty: boolean; max_bytes?: number; cells?: HealthCell[] }[]
}

export interface PublicHealthTimeline {
  from: number
  to: number
  bucket_sec: number
  machines: { key: string; name: string; empty: boolean; max_bytes: number; cells?: HealthCell[] | null }[]
}

export interface AvailabilityHeatmap {
  servers: { id: number; name: string }[]
  buckets: number[]
  matrix: number[][]
}

export const healthCellLabel = (cell: HealthCell): string => {
  if (cell.state === 'gap') return '探针中断'
  if (cell.state !== 'online') return '该时段缺采样'
  if (cell.known !== true) return '探针在报，流量未知'
  return cell.bytes === 0 || cell.bytes == null ? '探针在报，无明显流量' : '探针在报'
}

export const availabilityLabel = (code: number | undefined): string =>
  ['正常', '高负载', '严重负载', '离线或无数据'][code ?? 3] ?? '离线或无数据'

export const rangeSeconds = { '1h': 3600, '6h': 21600, '24h': 86400, '7d': 604800, '30d': 2592000 } as const

export type HealthDisplayCell = HealthCell & { first: number; last: number; partial: boolean; hasGap: boolean; hasMissing: boolean }

// Common timeline packs the same time ranges across all rows. Never use
// unknown or interrupted probe cells as zero-volume measurements.
export function groupHealthCells(cells: HealthCell[], limit = 48): HealthDisplayCell[] {
  const size = Math.max(1, Math.ceil(cells.length / Math.max(1, limit)))
  const result: HealthDisplayCell[] = []
  for (let i = 0; i < cells.length; i += size) {
    const group = cells.slice(i, i + size)
    const hasGap = group.some((cell) => cell.state === 'gap')
    const hasMissing = group.some((cell) => cell.state === 'bridge')
    const reports = group.filter((cell) => cell.state === 'online')
    const known = reports.filter((cell) => cell.known === true)
    const first = group[0].ts
    const last = group[group.length - 1].ts
    result.push({
      ts: first, first, last, hasGap, hasMissing,
      state: hasGap ? 'gap' : reports.length ? 'online' : 'bridge',
      known: known.length > 0,
      bytes: known.length ? known.reduce((sum, cell) => sum + (cell.bytes ?? 0), 0) : undefined,
      partial: known.length > 0 && known.length < group.length,
    })
  }
  return result
}
