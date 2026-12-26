// Build first. Every network request is handled by local Chromium routing,
// including the admin console, so these tests never contact a running panel.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const path = require('node:path')
const dist = path.resolve(__dirname, '../dist')

async function check(browser, width, role) {
  const page = await browser.newPage({ viewport: { width, height: 880 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(12000)
  const writes = [], errors = [], reads = []
  let grant = '', enabled = true, read = false
  let reject = true
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== 'http://127.0.0.1:13768') return route.abort()
    const p = url.pathname
    if (p === '/' || p.startsWith('/assets/')) {
      const file = path.resolve(dist, p === '/' ? 'index.html' : p.slice(1))
      assert.ok(file.startsWith(dist + path.sep))
      return route.fulfill({ path: file })
    }
    const account = { id: 3, username: 'demo', status: 'active', role: grant }
    const data = {
      '/api/config': { site_name: '轻舟', registration_enabled: false },
      '/api/auth/me': { id: 1, username: 'sample', role: role === 'admin' ? 'admin' : 'user', is_admin: role === 'admin', staff_role: role === 'admin' ? '' : role, status: 'active' },
      '/api/admin/settings': { site_name: '轻舟' },
      '/api/admin/backups/config': { config: {} },
      '/api/admin/backups': { items: [] },
      '/api/admin/ops-recipients': { candidates: [] },
      '/api/admin/tokens': [],
      '/api/admin/node-groups': [],
      '/api/admin/staff': { rows: grant || url.searchParams.get('q') === 'demo' ? [account] : [], more: false },
      '/api/admin/monitor/dashboard': { total_servers: 5, online: 3, offline: 2, alerts_unread: read ? 0 : 1 },
      '/api/admin/monitor/alerts': [{ id: 2, server_id: 17, type: 'offline', read, ts: 1785798000 }],
      '/api/admin/nodes': [{ id: 41, name: '本地演示节点' + 'long'.repeat(19), enabled, protocol: 'any' }],
      '/api/admin/mcp/audit-logs': { total: 1, rows: [{ id: 20, auth_kind: 'jwt', actor_id: 1, actor_role: 'admin', tool_name: 'PUT /api/admin/nodes/{id}/enabled', target_id: 41, http_status: 200, status: 'ok', created_at: 1785798000 }] },
    }
    if (req.method() !== 'GET') {
      const body = req.postData() ? req.postDataJSON() : null
      writes.push({ p, body })
      if (p === '/api/admin/staff/3') grant = body.role
      if (p === '/api/admin/monitor/alerts/2/read') read = true
      if (p === '/api/admin/nodes/41/enabled') {
        if (reject) {
          reject = false
          return route.fulfill({ status: 409, json: { msg: '演示写入失败' } })
        }
        enabled = body.enabled
      }
    } else reads.push(p)
    return route.fulfill({ json: { ok: true, data: data[p] || {} } })
  })
  const btn = (name, root = page) => root.getByRole('button', { name, exact: true })
  const confirm = () => btn('确认', page.getByRole('dialog')).click()
  const consolePath = role === 'admin' ? '/admin/api-tokens' : '/admin'
  const checkWidth = async () => {
    const result = await page.evaluate(() => document.documentElement.scrollWidth)
    assert.ok(result <= width, role + ' overflow ' + result + '/' + width)
  }
  try {
    await page.goto('http://127.0.0.1:13768/#' + consolePath)
    if (role === 'admin') {
      await page.getByText('HTTP 200', { exact: true }).waitFor()
      await page.getByText('受限管理权限', { exact: true }).press('Enter')
      await page.getByLabel('完整用户名或用户 ID').fill('demo')
      await btn('查找用户').click()
      await btn('授予只读审计').waitFor()
      await checkWidth()
      await btn('授予只读审计').press('Enter')
      assert.equal(writes.length, 0)
      await confirm()
      await btn('撤销权限').waitFor()
      assert.deepEqual(writes.at(-1), { p: '/api/admin/staff/3', body: { role: 'auditor', expected_role: '' } })
      await btn('授予节点运维').click()
      await confirm()
      await btn('授予只读审计').waitFor()
      await btn('撤销权限').click()
      await confirm()
      await btn('授予节点运维').waitFor()
      assert.deepEqual(writes.at(-1).body, { role: '', expected_role: 'operator' })
    } else {
      await page.getByText(/本地演示节点/).first().waitFor()
      assert.ok(page.url().endsWith('#/operations'))
      assert.ok(!reads.includes('/api/admin/settings'))
      await checkWidth()
      if (role === 'auditor') {
        await page.getByText('PUT /api/admin/nodes/{id}/enabled', { exact: true }).waitFor()
        assert.equal(await btn('停用节点').count(), 0)
        assert.equal(await btn('标记已读').count(), 0)
        assert.equal(writes.length, 0)
      } else {
        assert.ok(!reads.includes('/api/admin/mcp/audit-logs'))
        await btn('停用节点').click()
        await btn('取消', page.getByRole('dialog')).click()
        assert.equal(writes.length, 0)
        await btn('停用节点').click()
        await confirm()
        await page.getByText('演示写入失败').first().waitFor()
        await confirm()
        await btn('启用节点').waitFor()
        assert.deepEqual(writes.at(-1), { p: '/api/admin/nodes/41/enabled', body: { enabled: false } })
        await btn('标记已读').click()
        await confirm()
        await page.getByText(/未读告警 0 条/).waitFor()
        assert.equal(writes.at(-1).p, '/api/admin/monitor/alerts/2/read')
      }
    }
    await checkWidth()
    assert.deepEqual(errors, [])
    console.log('PASS', width, role)
  } catch (e) {
    console.error(role, width, errors, (await page.locator('body').innerText()).slice(-420))
    throw e
  } finally {
    await page.close()
  }
}

;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  try {
    for (const width of [320, 390, 1440]) for (const role of ['auditor', 'operator', 'admin']) await check(browser, width, role)
  } finally {
    await browser.close()
  }
})().catch(e => { console.error(e); process.exitCode = 1 })
