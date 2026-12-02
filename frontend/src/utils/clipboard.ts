/**
 * [INPUT]: depends on browser navigator.clipboard and DOM document.execCommand fallback
 * [OUTPUT]: exports copyText clipboard utility returning honest boolean success
 * [POS]: shared clipboard helper supporting plain HTTP self-hosted origins
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Secure-context copy blocked on plain HTTP; fall through to legacy textarea selection
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}
