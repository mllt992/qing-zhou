export type UpgradeState = 'queued' | 'running' | 'completed' | 'failed' | 'unknown' | 'skipped'
export type UpgradeJob = { running: boolean; finishedAt?: number; failed?: boolean; eligible?: boolean }
export type UpgradeTarget = { id: number; name: string }

export function compareCoreRelease(version?: string, release?: string): -1 | 0 | 1 | null {
  // Compare canonical release versions; qz build metadata is not ordering.
  const parse = (v?: string) => v?.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:\+[\w.-]+)?$/)?.slice(1).map(Number)
  const a = parse(version), b = parse(release)
  if (!a || !b) return null
  for (let i=0;i<3;i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  return 0
}

// A different build marker on the same upstream version is still a different
// kernel: the standard core and the bandwidth-enabled release share 1.14.11,
// but only the exact target build has the qz_bandwidth extension.
export function coreNeedsUpgrade(version?: string, release?: string): boolean {
  const cmp = compareCoreRelease(version, release)
  if (cmp === null) return false
  const normalize = (v?: string) => v?.trim().replace(/^v/, '')
  if (cmp !== 0) return cmp < 0
  return normalize(version) !== normalize(release)
}

export async function runMachineUpgrades<T extends UpgradeTarget>(options: {
  rows: T[]; signal: AbortSignal
  read: () => Promise<ReadonlyMap<number, UpgradeJob>>
  start: (entry: T) => Promise<boolean>
  wait: () => Promise<void>
  report: (id: number, state: UpgradeState) => void
  attempts?: number
}) {
  const { rows, signal, read, start, wait, report, attempts = 140 } = options
  for (const [index, row] of rows.entries()) {
    if (signal.aborted) return
    try {
      const before = await read()
      if (signal.aborted) return
      const original = before.get(row.id)
      if (!original?.eligible) { report(row.id,'skipped'); continue }
      // Do not overlap a job already running, even if started outside this queue.
      if ([...before.values()].some(job => job.running)) throw new Error('another job is still running')
      report(row.id,'running')
      if (!await start(row)) throw new Error('start not confirmed')
      let finished = false
      for (let i=0;i<attempts && !signal.aborted;i++) {
        await wait()
        if (signal.aborted) return
        const current = (await read()).get(row.id)
        if (!current?.running && current?.finishedAt && current.finishedAt !== original.finishedAt) {
          if (current.failed) {
            report(row.id, 'failed')
            for (const rest of rows.slice(index + 1)) report(rest.id, 'skipped')
            return
          }
          report(row.id, 'completed')
          finished = true
          break
        }
      }
      if (!finished) throw new Error('completion not confirmed')
    } catch {
      if (signal.aborted) return
      // A failed request may already have started a job. Stop instead of
      // moving on and potentially restarting the next machine in parallel.
      report(row.id,'unknown')
      for (const rest of rows.slice(index+1)) report(rest.id,'skipped')
      return
    }
  }
}
