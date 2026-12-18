import { describe, expect, it } from 'vitest'
import { formatBytes, formatDate } from '@/utils/format'
import { renderMarkdown } from '@/utils/markdown'
import { validateSiteTheme } from '@/contexts/ThemeContext'
import { withRequestDeadline } from '@/api/network'

describe('V8.8.1 core utilities', () => {
  it('formats bytes and dates consistently', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1024 ** 3)).toBe('1.00 GB')
    expect(formatDate(0)).toBe('永久')
  })

  it('escapes unsafe XSS links in markdown', () => {
    const html = renderMarkdown('[click](javascript:alert(1)) **safe**')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('<strong>safe</strong>')
  })

  it('validates v1 site theme contract and rejects invalid versions', () => {
    const valid = validateSiteTheme({
      version: 1,
      name: '清透演示',
      base: 'mint',
      layout: { nav: 'top', density: 'compact', width: 'wide', cards: '3' },
    })
    expect(valid.base).toBe('mint')
    expect(valid.layout.nav).toBe('top')
    expect(() => validateSiteTheme({ version: 2 })).toThrow()
  })

  it('enforces request deadline and rejects invalid timeout', async () => {
    const ok = await withRequestDeadline({ timeoutMs: 2000 }, async (signal) => {
      expect(signal.aborted).toBe(false)
      return 'ok'
    })
    expect(ok).toBe('ok')

    await expect(
      withRequestDeadline(
        { timeoutMs: 20 },
        (signal) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason))
          }),
      ),
    ).rejects.toMatchObject({ name: 'TimeoutError' })

    await expect(withRequestDeadline({ timeoutMs: -1 }, async () => 'nope')).rejects.toThrow(
      RangeError,
    )
  })
})
