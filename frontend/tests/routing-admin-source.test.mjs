import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const page = await readFile(new URL('../src/views/AdminRouting.vue', import.meta.url), 'utf8')
const match = await readFile(new URL('../src/components/RoutingMatchField.vue', import.meta.url), 'utf8')
const util = await readFile(new URL('../src/utils/routingMatch.ts', import.meta.url), 'utf8')
const layout = await readFile(new URL('../src/components/DashboardLayout.vue', import.meta.url), 'utf8')
const router = await readFile(new URL('../src/router/index.ts', import.meta.url), 'utf8')
const settings = await readFile(new URL('../src/views/AdminSettings.vue', import.meta.url), 'utf8')
const config = await readFile(new URL('../src/stores/config.ts', import.meta.url), 'utf8')

test('admin routing page uses tokens and no color literals', () => {
  assert.doesNotMatch(page, /#[0-9a-fA-F]{3,8}\b/)
  assert.doesNotMatch(page, /rgb\(/)
  assert.doesNotMatch(page, /hsl\(/)
  assert.doesNotMatch(page, /!important/)
  assert.match(page, /var\(--/)
  assert.match(page, /max-width:\s*768px/)
  assert.doesNotMatch(page, /v-html/)
})

test('rule editor offers one Chinese match type and keeps themed tokens', () => {
  assert.match(page, /RoutingMatchField/)
  assert.match(match, /匹配类型/)
  assert.match(match, /匹配内容/)
  assert.match(match, /aria-label="匹配类型"/)
  assert.doesNotMatch(match, /#[0-9a-fA-F]{3,8}\b/)
  assert.doesNotMatch(match, /rgb\(/)
  assert.doesNotMatch(match, /!important/)
  assert.match(match, /var\(--/)
  for (const label of ['域名后缀', '完整域名', '域名关键字', 'IP / 网段', 'GeoSite', 'GeoIP']) {
    assert.ok(util.includes(label), label)
  }
})

test('routing is a node-service route gated on capabilities', () => {
  assert.match(router, /admin\/routing/)
  assert.match(layout, /分流规则/)
  assert.match(layout, /capabilities\?\.routing_rules/)
  assert.match(layout, /\/admin\/routing/)
  assert.match(config, /capabilities\?:/)
  assert.match(settings, /分流规则/)
  assert.match(settings, /订阅模板/)
})
