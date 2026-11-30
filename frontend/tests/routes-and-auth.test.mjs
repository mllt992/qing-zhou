import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const EXPECTED_ROUTES = [
  '/oauth2/callback',
  '/',
  '/dashboard',
  '/sub',
  '/shop',
  '/orders',
  '/points',
  '/notices',
  '/help',
  '/account',
  '/admin',
  '/admin/packages',
  '/admin/user-groups',
  '/admin/orders',
  '/admin/point-codes',
  '/admin/reg-codes',
  '/admin/announcements',
  '/admin/upstreams',
  '/admin/users',
  '/admin/api-tokens',
  '/admin/setup',
  '/admin/nodes',
  '/admin/singbox',
  '/admin/certs',
  '/admin/servers',
  '/admin/monitor',
  '/admin/monitor/:id',
  '/admin/manual-notifications',
  '/admin/help',
  '/admin/settings',
  '/admin/update',
]

test('App router defines all 31 expected user and admin routes', async () => {
  const src = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  for (const route of EXPECTED_ROUTES) {
    assert.equal(src.includes(`path="${route}"`), true, `Missing route: ${route}`)
  }
})

test('PR #146 OIDC and password-verified email rebind contract is present', async () => {
  const authStore = await readFile(new URL('../src/stores/auth.ts', import.meta.url), 'utf8')
  const callbackView = await readFile(new URL('../src/views/OAuthCallbackView.tsx', import.meta.url), 'utf8')
  const accountView = await readFile(new URL('../src/views/user/UserAccountView.tsx', import.meta.url), 'utf8')

  assert.equal(authStore.includes('email_change_via_oidc'), true)
  assert.equal(callbackView.includes('email_sent'), true)
  assert.equal(callbackView.includes('email_change'), true)
  assert.equal(accountView.includes('email_change_via_oidc'), true)
  assert.equal(accountView.includes('/api/user/email'), true)
})

test('PR #150 Codex review regressions stay resolved', async () => {
  const inboundsTab = await readFile(new URL('../src/views/admin/singbox/InboundsTab.tsx', import.meta.url), 'utf8')
  const inboundModal = await readFile(new URL('../src/views/admin/singbox/InboundEditModal.tsx', import.meta.url), 'utf8')
  const setupView = await readFile(new URL('../src/views/admin/AdminSetupView.tsx', import.meta.url), 'utf8')
  const monitorDetail = await readFile(new URL('../src/views/admin/AdminMonitorDetailView.tsx', import.meta.url), 'utf8')
  const subNodes = await readFile(new URL('../src/views/user/sub/SubNodesSection.tsx', import.meta.url), 'utf8')

  assert.equal(/useEffect\(\(\)\s*=>\s*\{\s*if\s*\(!externalOpenRequest\)/.test(inboundsTab), true)
  assert.equal(inboundModal.includes('ie.obfs_password'), true)
  assert.equal(inboundsTab.includes('!ie.obfs_password.trim()'), true)
  assert.equal(setupView.includes('autoTlsAttemptedKeyRef'), true)
  assert.equal(/reconcileBindings\(updatedServer/.test(setupView), true)
  assert.equal(monitorDetail.includes('Number.isInteger(sid) && sid >= 0'), true)
  assert.equal(/onNodesChange\(\(prev\)\s*=>/.test(subNodes), true)

  const subPlans = await readFile(new URL('../src/views/user/sub/SubPlansSection.tsx', import.meta.url), 'utf8')
  const singboxView = await readFile(new URL('../src/views/admin/AdminSingboxView.tsx', import.meta.url), 'utf8')
  const upstreamsView = await readFile(new URL('../src/views/admin/AdminUpstreamsView.tsx', import.meta.url), 'utf8')
  const serversView = await readFile(new URL('../src/views/admin/AdminServersView.tsx', import.meta.url), 'utf8')
  assert.equal(/onPlansChange\(\(prev\)\s*=>/.test(subPlans), true)
  assert.equal(singboxView.includes("setPreviewJson('')"), true)
  assert.equal(/if\s*\(k\s*===\s*'preview'\)/.test(singboxView), true)
  assert.equal(/setChainSourceId\(0\)/.test(inboundsTab), true)
  assert.equal(/useEffect\(\(\)\s*=>\s*\{\s*void load\(\)\s*\},\s*\[load\]\)/.test(upstreamsView), true)
  assert.equal(upstreamsView.includes('limitsRef.current.oci'), true)
  assert.equal(/zone:\s*prev\.zone\s*\|\|\s*nextZone/.test(serversView), true)
})
