import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const srcDir = fileURLToPath(new URL('../src/', import.meta.url))
const frontendDir = fileURLToPath(new URL('../', import.meta.url))
const repoDir = path.dirname(frontendDir.replace(/[\\/]$/, ''))
const triangleGlyph = /[\u25B2-\u25C5\u25EC-\u25EF]/
const approvedSummary = 'components/shared/DisclosureSummary.tsx'
const iconGlyph = /[▲△▴▵▶▷▸▹►▼▽▾▿◀◁◂◃◄⏷⏶⌄⌃✓✔✗✘✕✖↗↖↻↺⟳⟲↑↓]/
const standalone = /^(?:[+×−←→↔⇧⇩›‹]+|[:;][\-^]?[)(DP])$/
const emojiIcon = /^\p{Extended_Pictographic}(?:\uFE0F)?(?=\s|$)/u
const numericEntity = /&#(x[0-9a-f]+|\d+);/gi

function visualText(value) {
  return value.replace(numericEntity, (raw, entity) => {
    const number = /^x/i.test(entity) ? Number.parseInt(entity.slice(1), 16) : Number(entity)
    return number <= 0x10ffff ? String.fromCodePoint(number) : raw
  }).trim()
}

function isFakeIcon(value, checkStandalone) {
  const text = visualText(value)
  return iconGlyph.test(text) || (checkStandalone && standalone.test(text)) || emojiIcon.test(text)
}

function structuredJsxLabel(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isJsxAttribute(current)) {
      return ['aria-label', 'title', 'alt'].includes(current.name.getText())
    }
    if (ts.isJsxExpression(current)) {
      if (!ts.isJsxAttribute(current.parent)) return true
    }
    if (ts.isJsxElement(current) || ts.isJsxSelfClosingElement(current) || ts.isSourceFile(current)) return false
  }
  return false
}

function rendersStandaloneText(node) {
  // A prefix or separator alongside interpolated data is not a pictogram,
  // e.g. +{count}, −{points}, or a version range written in a template literal.
  if (ts.isJsxText(node)) {
    return ts.isJsxElement(node.parent) && node.parent.children.every(
      sibling => sibling === node || (ts.isJsxText(sibling) && !sibling.text.trim()),
    )
  }
  return !ts.isTemplateHead(node) && !ts.isTemplateMiddle(node) && !ts.isTemplateTail(node)
}

function violations(filename, source) {
  const ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const errors = []
  const at = node => ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1
  const walk = node => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        node.tagName.getText(ast) === 'summary' && filename !== approvedSummary) {
      errors.push([at(node), 'Use DisclosureSummary instead of a default triangle.'])
    }
    if ((ts.isJsxText(node) ||
        ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) ||
          ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && structuredJsxLabel(node))) &&
        isFakeIcon(node.text, rendersStandaloneText(node))) {
      errors.push([at(node), 'Use a standard icon component instead of a character.'])
    }
    ts.forEachChild(node, walk)
  }
  walk(ast)
  return errors
}

function filesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const filename = path.join(dir, entry.name)
    return entry.isDirectory() ? filesUnder(filename) : [filename]
  })
}

test('product UI does not render raw disclosure triangles or text icons', () => {
  const errors = filesUnder(srcDir).filter(filename => filename.endsWith('.tsx')).flatMap(filename => {
    const relative = path.relative(srcDir, filename).split(path.sep).join('/')
    return violations(relative, fs.readFileSync(filename, 'utf8')).map(
      ([line, reason]) => relative + ':' + line + ' ' + reason,
    )
  })
  assert.deepEqual(errors, [])
})

function triangleViolations(file, source) {
  const css = file.endsWith('.css')
  return source.split(/\r?\n/).flatMap((line, index) => {
    // Catch static/generated text outside TSX expressions too: entities, JS escapes and CSS content.
    const markup = visualText(line)
      .replace(/\\u(?:\{([0-9a-f]{1,6})\}|([0-9a-f]{4}))/gi, (raw, a, b) => {
        const code = Number.parseInt(a || b, 16)
        return code <= 0x10ffff ? String.fromCodePoint(code) : raw
      })
    const rendered = css ? markup.replace(/\\([0-9a-f]{4,6})\s?/gi, (raw, digits) => {
      const code = Number.parseInt(digits, 16)
      return code <= 0x10ffff ? String.fromCodePoint(code) : raw
    }) : markup
    return triangleGlyph.test(rendered) || /\blist-style(?:-type)?\s*:\s*disclosure-(?:open|closed)/i.test(rendered) ||
      (/\.html?$/i.test(file) && /<summary\b/i.test(rendered))
      ? [`${file}:${index + 1} 禁止原生三角或文字三角图标`] : []
  })
}

test('release red line: no triangle glyphs or default disclosure markers in shipped UI and demos', () => {
  const files = [
    ...filesUnder(srcDir), ...filesUnder(path.join(frontendDir, 'public')),
    path.join(frontendDir, 'index.html'), ...filesUnder(path.join(repoDir, '演示教程')),
  ].filter(filename => /\.(?:[cm]?[jt]sx?|css|html?)$/.test(filename))
  assert.deepEqual(files.flatMap(file => triangleViolations(path.relative(repoDir, file), fs.readFileSync(file, 'utf8'))), [])
})

test('red line catches escaped, encoded and browser-generated triangles', () => {
  assert.equal(triangleViolations('example.js', String.raw`button.textContent = '\u25B8'`).length, 1)
  assert.equal(triangleViolations('example.html', '<button>&#x25bc; 展开</button>').length, 1)
  assert.equal(triangleViolations('example.html', '<details><summary>详情</summary></details>').length, 1)
  assert.equal(triangleViolations('example.css', String.raw`summary::before {content: "\25B6"}`).length, 1)
  assert.equal(triangleViolations('example.css', 'summary {list-style-type: disclosure-closed}').length, 1)
  assert.deepEqual(triangleViolations('example.js', 'status = "已到期"; const ratio = 2 / 3'), [])
})

test('recognizes bogus icons without banning data, normal punctuation or body copy', () => {
  const bad = '<main><details><summary>More</summary></details><button>&#9660; 更多</button><button>{open ? "▴" : "▾"}</button><a>外链 ↗</a><span>🔄 刷新</span></main>'
  assert.equal(violations('pages/Sample.tsx', bad).length, 6)
  assert.deepEqual(violations('pages/Sample.tsx', '<div>累计 2 × 3 · +3 … A → B {user.description}<span>+{count}</span><span>−{points}</span><button aria-label="复制账号"><Copy /></button><DisclosureSummary>历史套餐</DisclosureSummary></div>'), [])
  assert.deepEqual(violations(approvedSummary, '<summary><Plus aria-hidden="true" /><Minus aria-hidden="true" />历史套餐</summary>'), [])
})

