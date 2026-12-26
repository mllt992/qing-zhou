// Local Chromium regression for #68. No live panel, production tokens, HAR
// exports or certificate-verification bypass. See docs/validation/assignment-https.md.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { mkdirSync, mkdtempSync, readFileSync, rmSync } = require('node:fs')
const { createServer } = require('node:https')
const { createServer: createTCPServer } = require('node:net')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { chromium } = require('playwright-core')

const dist = join(__dirname, '../frontend/dist')
const assign = '/api/admin/users/1/assign-plan'
const plans = '/api/admin/users/1/plans'
const rights = '/api/admin/package-entitlements'
const member = { id: 1, username: 'FixtureUser', role: 'user', status: 'active', points: 1 }
const product = { id: 3, name: '模拟商品', type: 'plan', duration_days: 30, enabled: true, traffic_bytes: 1024 }
const grant = { id: 21, user_id: 1, username: member.username, name: '已发放的测试权益', package_id: 3,
  status: 'active', kind: 'plan', used: 0, traffic_limit: 1024, expiry_at: 1900000000 }

function credentials(home) {
  const run = (tool, ...args) => execFileSync(tool, args, { cwd: home, stdio: 'pipe' })
  run('openssl', 'req', '-new', '-newkey', 'rsa:2048', '-nodes', '-x509', '-days', '1',
    '-keyout', 'root.key', '-out', 'root.crt', '-subj', '/CN=QZ fixture CA',
    '-addext', 'basicConstraints=critical,CA:TRUE')
  run('openssl', 'req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'leaf.key',
    '-out', 'leaf.csr', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
    '-addext', 'extendedKeyUsage=serverAuth')
  run('openssl', 'x509', '-req', '-in', 'leaf.csr', '-CA', 'root.crt', '-CAkey', 'root.key',
    '-CAcreateserial', '-days', '1', '-out', 'leaf.crt', '-copy_extensions', 'copy')
  // Chromium versions on Linux use either of these per-user NSS locations.
  for (const sub of ['.pki/nssdb', '.local/share/pki/nssdb']) {
    const db = join(home, sub)
    mkdirSync(db, { recursive: true })
    run('certutil', '-N', '-d', 'sql:' + db, '--empty-password')
    run('certutil', '-A', '-d', 'sql:' + db, '-n', 'fixture', '-t', 'C,,', '-i', 'root.crt')
  }
  return { key: readFileSync(join(home, 'leaf.key')), cert: readFileSync(join(home, 'leaf.crt')) }
}

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'https://127.0.0.1:' + server.address().port
}

function respond(state, req, res) {
  const path = new URL(req.url, 'https://127.0.0.1').pathname
  if (!path.startsWith('/api/')) {
    const asset = /^\/assets\/[a-zA-Z0-9_.-]+\.(js|css|svg|woff2?)$/.exec(path)
    if (path !== '/' && !asset) return res.writeHead(404).end()
    const type = { js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', woff: 'font/woff', woff2: 'font/woff2' }
    res.setHeader('Content-Type', asset ? type[asset[1]] : 'text/html')
    return res.end(readFileSync(join(dist, asset ? path.slice(1) : 'index.html')))
  }
  let data = []
  if (path === '/api/config') data = { site_name: '测试面板' }
  if (path === '/api/auth/me') data = { id: 9, username: 'FixtureAdmin', role: 'admin', is_admin: true, status: 'active' }
  if (path === '/api/admin/users') data = [member]
  if (path === '/api/admin/packages') data = [product]
  if (path === assign && req.method === 'POST') {
    state.writes++
    data = { ok: true }
  }
  const items = state.writes ? [grant] : []
  if (path === plans) data = items
  if (path === rights) data = { items, total: items.length, page: 1, page_size: 20 }
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({ code: 0, data }))
}

async function exercise(browser, tls, pageName, inject) {
  const state = { writes: 0 }
  const server = createServer(tls, (req, res) => respond(state, req, res))
  // Deliberately speak HTTP on one disposable local socket. The browser still
  // expects TLS. Only the first matching refresh GET is routed here.
  const mismatch = createTCPServer(socket => {
    socket.on('error', () => {})
    socket.once('data', () => socket.end('HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n'))
  })
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 }, serviceWorkers: 'block' })
  const users = pageName === 'users'
  const refresh = users ? plans : rights
  const expected = users ? [plans, '/api/admin/users', '/api/admin/user-groups', '/api/admin/packages'] : [rights]
  const trace = []
  let phase = 'initial'
  let injected = false
  let external = false
  const redact = path => path.replace(/\/users\/\d+\//, '/users/:id/')
  try {
    const origin = await listen(server)
    const invalid = await listen(mismatch)
    page.setDefaultTimeout(30000)
    await page.addInitScript(() => localStorage.setItem('qz_token', 'local-fixture'))
    await page.route('**/*', route => {
      const request = route.request()
      const { origin: target, pathname } = new URL(request.url())
      if (target !== origin) {
        external = true
        return route.abort()
      }
      if (inject && !injected && state.writes === 1 && pathname === refresh && request.method() === 'GET') {
        injected = true
        return route.continue({ url: invalid + pathname })
      }
      return route.continue()
    })
    const record = (request, result) => {
      const path = new URL(request.url()).pathname
      if (phase === 'initial' || ![assign, ...expected].includes(path)) return
      // A fixed path allowlist, no query strings, headers, cookies, bodies or account IDs.
      trace.push({ phase, method: request.method(), path: redact(path), type: request.resourceType(), result })
    }
    page.on('response', response => {
      record(response.request(), response.status())
      if (response.request().method() === 'POST' && response.url() === origin + assign) phase = 'refresh'
    })
    page.on('requestfailed', request => {
      const reason = request.failure()?.errorText
      record(request, /^net::ERR_[A-Z_]+$/.test(reason) ? reason : 'failed')
    })
    await page.goto(origin + '/#/admin/' + pageName)
    const button = name => page.getByRole('button', { name, exact: true })
    if (users) {
      const row = page.getByRole('row', { name: /FixtureUser/ })
      await row.getByRole('button', { name: '套餐', exact: true }).click()
      await page.getByLabel('发放的商品套餐').selectOption('3')
    } else {
      await page.getByRole('tab', { name: '已开通权益' }).click()
      await page.getByLabel('开通 / 赠送给').selectOption('1')
      await button('开通 / 赠送').click()
      await page.getByLabel('选择商品').selectOption('3')
    }
    phase = 'write'
    const write = page.waitForResponse(response => response.url() === origin + assign && response.request().method() === 'POST')
    await button(users ? '确认发放' : '确认操作').click()
    const response = await write
    assert.equal(response.status(), 200)
    assert.ok(isDeepStrictEqual(response.request().postDataJSON(), { package_id: 3, duration_days: 30 }),
      'Unexpected assignment payload (details omitted)')
    await page.getByText(users ? '已发放套餐' : '权益已发放', { exact: true }).first().waitFor()
    if (inject) {
      const retry = page.getByRole('alert').getByRole('button', { name: '重试' })
      await retry.waitFor()
      assert.equal(state.writes, 1)
      assert.equal(injected, true)
      phase = 'retry'
      await retry.click()
    }
    await page.getByText(grant.name, { exact: true }).first().waitFor()
    await page.waitForLoadState('networkidle')
    assert.equal(external, false)
    assert.equal(state.writes, 1)
    assert.equal(trace.filter(row => row.method === 'POST').length, 1)
    assert.equal(trace[0]?.path, redact(assign))
    assert.equal(trace[0].phase, 'write')
    assert.equal(trace[0].result, 200)
    for (const path of expected) {
      assert.ok(trace.some(row => row.phase === 'refresh' && row.method === 'GET' && row.path === redact(path)))
      assert.ok(trace.some(row => row.method === 'GET' && row.path === redact(path) && row.result === 200))
    }
    const failures = trace.filter(row => row.result !== 200)
    assert.equal(failures.length, inject ? 1 : 0)
    if (inject) {
      assert.equal(failures[0].path, redact(refresh))
      assert.equal(failures[0].result, 'net::ERR_SSL_PROTOCOL_ERROR')
      assert.ok(trace.some(row => row.phase === 'retry' && row.path === redact(refresh) && row.result === 200))
    }
  } finally {
    console.log(JSON.stringify({ page: pageName, injected: inject, writes: state.writes, trace }))
    await page.close()
    server.close()
    mismatch.close()
  }
}

async function main() {
  const home = mkdtempSync(join(tmpdir(), 'qz-assignment-'))
  let browser
  try {
    const tls = credentials(home)
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
      args: ['--no-proxy-server', '--disable-background-networking'],
      env: { ...process.env, HOME: home, XDG_DATA_HOME: join(home, '.local/share'), XDG_CONFIG_HOME: join(home, '.config') },
    })
    for (const name of ['users', 'packages']) {
      for (const inject of [false, true]) await exercise(browser, tls, name, inject)
    }
  } finally {
    await browser?.close()
    rmSync(home, { recursive: true, force: true })
  }
}
main().catch(error => {
  // Browser errors can include full URLs or credentials. Report only the
  // failed local script line, never an exception body or a browser dump.
  const line = error.stack?.match(/check-assignment-https\.cjs:(\d+):/)?.[1]
  console.error('Assignment HTTPS regression failed at line', line || 'unknown')
  process.exitCode = 1
})
