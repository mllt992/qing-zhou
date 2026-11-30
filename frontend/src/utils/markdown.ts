/**
 * [INPUT]: depends on raw markdown string
 * [OUTPUT]: exports XSS-safe mdToHtml converter supporting GFM tables and fenced code
 * [POS]: announcement and help center content sanitizer/renderer
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const safeUrl = (u: string) => /^(https?:\/\/|mailto:|\/)/i.test(u.replace(/&amp;/g, '&'))

export function mdToHtml(src: string): string {
  if (!src) return ''
  src = String(src).replace(/\r\n?/g, '\n')

  const holds: string[] = []
  const hold = (html: string) => {
    holds.push(html)
    return '\x00' + (holds.length - 1) + '\x00'
  }

  src = src.replace(/```[ \t]*[\w-]*\n?([\s\S]*?)```/g, (_, code) =>
    hold('<pre class="md-pre"><code>' + esc(code.replace(/\n$/, '')) + '</code></pre>'),
  )
  src = esc(src)
  src = src.replace(/`([^`\n]+)`/g, (_, c) => hold('<code class="md-code">' + c + '</code>'))
  src = src.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, u) =>
    safeUrl(u) ? hold('<img src="' + u + '" alt="' + alt + '">') : _,
  )
  src = src.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, u) =>
    safeUrl(u) ? hold('<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + t + '</a>') : t,
  )
  src = src.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, pre, u) => {
    const trail = (u.match(/[.,;:!?)]+$/) || [''])[0]
    const link = u.slice(0, u.length - trail.length)
    return pre + hold('<a href="' + link + '" target="_blank" rel="noopener noreferrer">' + link + '</a>') + trail
  })
  src = src.replace(/^(#{1,6})[ \t]+(.*)$/gm, (_, h, t) => '<h' + h.length + ' class="md-h">' + t + '</h' + h.length + '>')
  src = src.replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, '<hr>')
  src = src.replace(/(?:^&gt;[ \t]?.*(?:\n|$))+/gm, (m) =>
    '<blockquote>' + m.replace(/^&gt;[ \t]?/gm, '').trim().replace(/\n/g, '<br>') + '</blockquote>\n',
  )
  src = src.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  src = src.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  src = mdTables(src, hold)
  src = src.replace(/(?:^[ \t]*[-*+][ \t]+.*(?:\n|$))+/gm, (m) =>
    '<ul class="md-ul">' +
    m
      .trimEnd()
      .split('\n')
      .map((l) => {
        const item = l.replace(/^[ \t]*[-*+][ \t]+/, '')
        const t = item.match(/^\[([ xX])\][ \t]+(.*)$/)
        if (t) {
          return (
            '<li class="md-task"><input type="checkbox" disabled' +
            (t[1] === ' ' ? '' : ' checked') +
            '><span>' +
            t[2] +
            '</span></li>'
          )
        }
        return '<li>' + item + '</li>'
      })
      .join('') +
    '</ul>\n',
  )
  src = src.replace(/(?:^[ \t]*\d+\.[ \t]+.*(?:\n|$))+/gm, (m) =>
    '<ol class="md-ol">' +
    m
      .trimEnd()
      .split('\n')
      .map((l) => '<li>' + l.replace(/^[ \t]*\d+\.[ \t]+/, '') + '</li>')
      .join('') +
    '</ol>\n',
  )

  let html = src
    .split(/\n{2,}/)
    .map((p) => {
      p = p.trim()
      if (!p) return ''
      if (/^<[a-z]/.test(p)) return p
      return '<p>' + p.replace(/\n/g, '<br>') + '</p>'
    })
    .join('\n')

  for (let pass = 0; pass < 5 && /\x00\d+\x00/.test(html); pass++) {
    html = html.replace(/\x00(\d+)\x00/g, (_, i) => holds[parseInt(i, 10)] || '')
  }
  return html
}

function mdTables(src: string, hold: (h: string) => string): string {
  return src.replace(/(?:^[ \t]*\|.+\|[ \t]*(?:\n|$))+/gm, (block) => {
    const rows = block.trimEnd().split('\n')
    if (rows.length < 2) return block
    const parseRow = (row: string) =>
      row.replace(/^\|[ \t]*/, '').replace(/[ \t]*\|$/, '').split(/\s*\|\s*/)
    const headers = parseRow(rows[0])
    if (!/^\|?[\s\-:|]+\|?$/.test(rows[1])) return block

    let html = '<div class="md-table-wrap"><table class="md-table"><thead><tr>'
    headers.forEach((h) => {
      html += '<th>' + h + '</th>'
    })
    html += '</tr></thead><tbody>'
    for (let i = 2; i < rows.length; i++) {
      const cells = parseRow(rows[i])
      html += '<tr>'
      cells.forEach((c) => {
        html += '<td>' + c + '</td>'
      })
      html += '</tr>'
    }
    html += '</tbody></table></div>'
    return hold(html)
  })
}
