// changedFields returns only the keys whose values differ, so a settings page
// left open cannot write another admin's newer values back.
export function changedFields<T extends Record<string, unknown>>(
  current: T | null | undefined,
  saved?: Record<string, unknown> | null,
): Partial<T> {
  const out: Partial<T> = {}
  if (!current) return out
  const base = saved ?? {}
  for (const key of Object.keys(current) as (keyof T)[]) {
    if (JSON.stringify(current[key]) !== JSON.stringify(base[key as string])) out[key] = current[key]
  }
  return out
}
