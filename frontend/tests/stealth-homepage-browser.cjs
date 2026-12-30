// Build first (npm run build). Every request is answered by local Chromium routing,
// so this never contacts a running panel and never changes a real configuration.
// Walks the visitor-facing disguised homepage (issue #265) at 320 / 390 / 1440 px:
// no overflow, no panel wording, no monitor requests while disguised, working login door.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const path = require('node:path')
const dist = path.resolve(__dirname, '../dist')
const ORIGIN = 'http://127.0.0.1:13799'

const stealthConfig = (over = {}) => ({
  oauth2_enabled: false, oauth2_name: '', register_mode: 'closed', registration_open: false,
  email_verify_required: false, email_enabled: false, telegram_enabled: false, points_per_cny: 100,
  site_name: '某某工作室', site_description: '', homepage_mode: 'stealth', homepage_url: '',
  homepage_machine_health: false, homepage_network_monitor: false, homepage_server_cards: false,
  help_docs_mode: 'builtin', help_docs_url: '', brand_icon_data_uri: '', app_version: '0.0.0-test',
  sidebar_show_unread: false, sidebar_show_tickets: false, sidebar_show_updates: false,
  site_layout: null,
  stealth_homepage: {
    enabled: true,
    title: '某某工作室',
    message: '本站正在整理内容，稍后回来。\n<img src=x onerror=alert(1)> 这段尖括号只是文字。',
    footer: '© 2026 某某工作室 · 联系 hello@example.com',
    show_login: false,
    login_path: '/portal-8f3a',
    ...over,
  },
})

async function open(page, cfg, { loggedIn = false } = {}) {
  const reads = [], errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== ORIGIN) return route.abort()
    const p = url.pathname
    if (p === '/' || p.startsWith('/assets/')) {
      const file = path.resolve(dist, p === '/' ? 'index.html' : p.slice(1))
      assert.ok(file.startsWith(dist + path.sep))
      return route.fulfill({ path: file })
    }
    reads.push(p)
    if (p === '/api/config') return route.fulfill({ json: { ok: true, data: cfg } })
    if (p === '/api/auth/me') {
      return loggedIn
        ? route.fulfill({ json: { ok: true, data: { id: 1, username: 'demo', role: 'user', status: 'active' } } })
        : route.fulfill({ status: 401, json: { ok: false, msg: '未登录' } })
    }
    return route.fulfill({ json: { ok: true, data: {} } })
  })
  return { reads, errors }
}

const noOverflow = async (page, width) => {
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth)
  assert.ok(scroll <= width, `横向溢出 ${scroll}/${width}`)
}

const leaks = /订阅|节点|线路|机场|sing-box|Clash|v2ray|singbox|面板/

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  try {
    for (const width of [320, 390, 1440]) {
      for (const [name, opts, hash, extra] of [
        ['伪装页', {}, '/', async (page) => {
          await page.getByRole('heading', { name: '某某工作室' }).waitFor()
          const text = await page.locator('body').innerText()
          assert.ok(!leaks.test(text), '访客可见文案泄露代理属性: ' + text.slice(0, 200))
          assert.equal(await page.locator('img').count(), 0, '正文被当成 HTML 渲染')
          assert.equal(await page.getByRole('button', { name: /登录/ }).count(), 0, '未开启却出现登录按钮')
        }],
        ['伪装页+登录按钮', { cfg: stealthConfig({ show_login: true }) }, '/', async (page) => {
          await page.getByRole('button', { name: /登录/ }).click()
          await page.getByLabel('用户名或邮箱').waitFor()
        }],
        ['暗门路径', {}, '/#/portal-8f3a', async (page) => {
          await page.getByLabel('用户名或邮箱').waitFor()
        }],
        ['登录深链', {}, '/#/?login=1', async (page) => {
          await page.getByLabel('用户名或邮箱').waitFor()
          await page.waitForTimeout(200)
          assert.ok(await page.getByLabel('用户名或邮箱').isVisible(), '登录框被伪装页顶掉')
        }],
        ['登录深链（无 #）', {}, '/?login=1', async (page) => {
          await page.getByLabel('用户名或邮箱').waitFor()
        }],
        ['未知路径仍回伪装页', {}, '/#/admin', async (page) => {
          await page.getByRole('heading', { name: '某某工作室' }).waitFor()
          assert.equal(await page.getByLabel('用户名或邮箱').count(), 0)
        }],
      ]) {
        const page = await browser.newPage({ viewport: { width, height: 880 }, reducedMotion: 'reduce' })
        page.setDefaultTimeout(10000)
        const { reads, errors } = await open(page, opts.cfg || stealthConfig(), opts)
        await page.goto(ORIGIN + hash)
        await extra(page)
        await noOverflow(page, width)
        if (name === '伪装页' || name === '未知路径仍回伪装页') {
          assert.ok(!reads.some(p => p.startsWith('/api/monitor/public')), `伪装页不应请求公开监控接口: ${reads}`)
        }
        assert.deepEqual(errors, [])
        console.log('PASS', width, name, reads.filter(p => p.startsWith('/api')).join(','))
        await page.close()
      }

      // Logged-in operator still sees the real panel home, disguise must not apply.
      const page = await browser.newPage({ viewport: { width, height: 880 }, reducedMotion: 'reduce' })
      page.setDefaultTimeout(10000)
      const { errors } = await open(page, { ...stealthConfig(), site_name: '轻舟代理面板', homepage_mode: 'monitor' }, { loggedIn: true })
      await page.goto(ORIGIN + '/#/')
      await page.getByRole('button', { name: /进入工作台/ }).waitFor()
      assert.equal(await page.getByRole('heading', { name: '某某工作室' }).count(), 0)
      await noOverflow(page, width)
      assert.deepEqual(errors, [])
      console.log('PASS', width, '已登录仍见真实首页')
      await page.close()
    }
  } finally {
    await browser.close()
  }
}

run().catch(e => { console.error(e); process.exitCode = 1 })
