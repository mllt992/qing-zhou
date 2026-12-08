import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const settings = await readFile(new URL('../src/components/ThemeSettings.vue', import.meta.url), 'utf8')
const app = await readFile(new URL('../src/App.vue', import.meta.url), 'utf8')
const docs = await readFile(new URL('../../docs/theme-development.md', import.meta.url), 'utf8')
const readme = await readFile(new URL('../../README.md', import.meta.url), 'utf8')

test('admin theme page warns that a theme runs with full admin privileges', () => {
  assert.match(settings, /第三方前端代码/)
  assert.match(settings, /完整管理权限/)
  assert.match(settings, /只从你信任的来源安装/)
  assert.match(settings, /confirm: unverified/)
  assert.match(settings, /再次确认未验证主题/)
  assert.match(settings, /QZ_THEME=builtin/)
  assert.match(settings, /qingzhou theme reset/)
})

test('built-in trial banner confirms unverified themes before making them the default', () => {
  assert.match(app, /__QZ_THEME__/)
  assert.match(app, /未经官方目录签名校验/)
  assert.match(app, /confirm: !trialTheme\.verified/)
  assert.match(app, /退出试用/)
  assert.match(app, /_qz\/recovery/)
})

test('docs state the trust warning, catalog signing, CSP, and the trial-banner contract', () => {
  assert.match(docs, /第三方代码/)
  assert.match(docs, /catalog\.json\.sig/)
  assert.match(docs, /Content-Security-Policy/)
  assert.match(docs, /connect-src 'self'/)
  assert.match(docs, /qz_theme_trial/)
  assert.match(readme, /QZ_THEME/)
  assert.match(readme, /QZ_THEME_CATALOG_URL/)
  assert.match(readme, /第三方前端代码/)
})
