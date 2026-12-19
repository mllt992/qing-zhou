import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const srcDir = path.resolve('src')

function walk(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

test('no legacy .vue files remain in src/', () => {
  const vueFiles = walk(srcDir).filter((f) => f.endsWith('.vue'))
  assert.deepEqual(vueFiles, [])
})

test('V8.8.1 theme system defines neutral default and clear-light palette', () => {
  const css = fs.readFileSync(path.join(srcDir, 'styles/index.css'), 'utf8')
  const protoCss = fs.readFileSync(path.join(srcDir, 'styles/prototype.css'), 'utf8')
  assert.match(css, /@import\s+"\.\/prototype\.css"/)
  assert.match(protoCss, /:root\[data-theme=neutral\]/)
  assert.match(protoCss, /data-theme=clear-light/)
  assert.match(protoCss, /prefers-reduced-motion:\s*reduce/)
})

test('WorkspaceShell keeps exact V8.8.1 admin menu order and logout confirmation', () => {
  const shell = fs.readFileSync(
    path.join(srcDir, 'components/shared/WorkspaceShell.tsx'),
    'utf8',
  )
  const expected = [
    '用户管理',
    '商品管理',
    '码管理',
    '订单管理',
    '退款审批',
    '分流规则',
    '服务器',
    '入站配置',
    '节点与分组',
    '证书中心',
    '配置向导',
    '内容通知',
    '系统管理',
    '版本更新',
  ]
  const adminPart = shell.slice(shell.indexOf('getAdminNavGroups'))
  assert.ok(shell.includes("to: '/admin', label: '工作台'"))
  assert.ok(adminPart.indexOf('to={ADMIN_WORKSPACE_NAV.to}') < adminPart.indexOf('{adminGroups.map'))
  assert.ok(!adminPart.includes("title: '工作台'"))
  let lastIdx = -1
  for (const label of expected) {
    const idx = adminPart.indexOf(`label: '${label}'`)
    assert.ok(idx > lastIdx, `Expected menu item "${label}" in order`)
    lastIdx = idx
  }
  assert.ok(shell.includes('是否退出登录？'))
})
