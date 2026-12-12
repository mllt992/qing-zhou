// changedFields returns only the keys whose values differ, so a settings page
// left open cannot write another admin's newer values back.
export function changedFields(current, saved) {
  const out = {}
  if (!current) return out
  const base = saved || {}
  for (const key of Object.keys(current)) {
    if (JSON.stringify(current[key]) !== JSON.stringify(base[key])) out[key] = current[key]
  }
  return out
}
