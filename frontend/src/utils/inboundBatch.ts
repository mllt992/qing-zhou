/**
 * [INPUT]: none (pure async batch runner preserving per-row save errors)
 * [OUTPUT]: exports BatchInbound, BatchToggleFailure, and applyInboundToggle
 * [POS]: non-atomic batch enable/disable executor used by AdminSingbox InboundsTab
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */

export interface BatchInbound {
  id: number
  tag: string
  enabled: boolean
}

export interface BatchToggleFailure {
  id: number
  name: string
  error: string
}

export async function applyInboundToggle<T extends BatchInbound>(
  targets: T[],
  enabled: boolean,
  save: (target: T) => Promise<unknown>,
) {
  let updated = 0
  let unchanged = 0
  const failures: BatchToggleFailure[] = []
  for (const target of targets) {
    if (target.enabled === enabled) {
      unchanged++
      continue
    }
    try {
      await save(target)
      target.enabled = enabled
      updated++
    } catch (error) {
      failures.push({
        id: target.id,
        name: target.tag || `入站 #${target.id}`,
        error: error instanceof Error ? error.message : '保存失败，请刷新核对',
      })
    }
  }
  return { updated, unchanged, failures }
}
