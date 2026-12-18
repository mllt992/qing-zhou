import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const page = await readFile(new URL('../src/views/UserRouting.vue', import.meta.url), 'utf8')
const match = await readFile(new URL('../src/components/RoutingMatchField.vue', import.meta.url), 'utf8')
const sub = await readFile(new URL('../src/views/UserSub.vue', import.meta.url), 'utf8')
const layout = await readFile(new URL('../src/components/DashboardLayout.vue', import.meta.url), 'utf8')
const router = await readFile(new URL('../src/router/index.ts', import.meta.url), 'utf8')

test('user routing page uses tokens and no color literals', () => {
  assert.doesNotMatch(page, /#[0-9a-fA-F]{3,8}\b/)
  assert.doesNotMatch(page, /rgb\(/)
  assert.doesNotMatch(page, /hsl\(/)
  assert.doesNotMatch(page, /!important/)
  assert.doesNotMatch(page, /v-html/)
  assert.match(page, /var\(--/)
  assert.match(page, /max-width:\s*768px/)
  assert.match(page, /管理员已关闭自建规则/)
  assert.match(page, /aria-label/)
})

test('user rule editor uses the same match-type field', () => {
  assert.match(page, /RoutingMatchField/)
  assert.match(page, /appearance="plain"/)
  assert.match(match, /匹配类型/)
  assert.match(match, /匹配内容/)
})

test('subscription page explains proxy-all and links to routing when capable', () => {
  assert.match(sub, /全部代理不应用任何分流规则/)
  assert.match(sub, /当前所选链接不应用/)
  assert.match(sub, /管理员规则与你的自建规则在此模式下生效/)
  assert.match(sub, /通用（base64）格式不携带分流规则/)
  assert.match(sub, /capabilities\?\.routing_rules/)
  assert.match(sub, /\/routing/)
  assert.match(sub, /管理员暂未配置分流规则/)
})

test('user routing stays under the subscription menu', () => {
  assert.match(router, /path: 'routing'/)
  assert.match(router, /menuKey: '\/sub'/)
  assert.match(layout, /route\.meta\.menuKey/)
  assert.match(layout, /'\/routing': '分流规则'/)
  assert.doesNotMatch(layout, /label: '分流规则', key: '\/routing'/)
})
