import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

async function importTS(relPath) {
  const raw = await readFile(new URL(relPath, import.meta.url), 'utf8')
  const js = ts.transpileModule(raw, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))
}

const { mdToHtml } = await importTS('../src/utils/markdown.ts')
const { externalHelpURL } = await importTS('../src/utils/help.ts')
const { sniForCert } = await importTS('../src/utils/certSni.ts')
const { formatFingerprint, httpsProxyHints } = await importTS('../src/utils/proxyTls.ts')
const { applyInboundToggle } = await importTS('../src/utils/inboundBatch.ts')

test('mdToHtml escapes HTML payloads and blocks javascript links', () => {
  const out = mdToHtml('<script>alert(1)</script>\n\n[bad](javascript:alert(1))\n\n[ok](https://example.com)')
  assert.equal(out.includes('<script>'), false)
  assert.equal(out.includes('&lt;script&gt;'), true)
  assert.equal(out.includes('javascript:alert'), false)
  assert.equal(out.includes('href="https://example.com"'), true)
})

test('externalHelpURL allows only http/https in external mode', () => {
  assert.equal(externalHelpURL({ help_docs_mode: 'local', help_docs_url: 'https://docs.example.com' }), '')
  assert.equal(externalHelpURL({ help_docs_mode: 'external', help_docs_url: 'javascript:alert(1)' }), '')
  assert.equal(externalHelpURL({ help_docs_mode: 'external', help_docs_url: 'https://docs.example.com/guide' }), 'https://docs.example.com/guide')
})

test('sniForCert preserves matching single-level subdomain for wildcard certs', () => {
  assert.equal(sniForCert('hk01.example.com', '*.example.com'), 'hk01.example.com')
  assert.equal(sniForCert('a.b.example.com', '*.example.com'), '*.example.com')
  assert.equal(sniForCert('other.domain.com', '*.example.com'), '*.example.com')
})

test('httpsProxyHints reports host mismatch and self-signed warnings cleanly', () => {
  assert.equal(formatFingerprint('aa:bb:cc'), 'AA:BB:CC')
  const hints = httpsProxyHints({ tls: true, host: '1.2.3.4', cert_domain: 'proxy.example.com', sni: 'proxy.example.com', host_mismatch: true, self_signed: true })
  assert.equal(hints.length, 2)
  assert.equal(hints[0].level, 'warning')
  assert.equal(hints[1].level, 'info')
})

test('applyInboundToggle reports updated, unchanged, and per-row failures', async () => {
  const targets = [
    { id: 1, tag: 'vless-1', enabled: true },
    { id: 2, tag: 'vless-2', enabled: false },
    { id: 3, tag: 'vless-3', enabled: false },
  ]
  const res = await applyInboundToggle(targets, true, async (item) => {
    if (item.id === 3) throw new Error('port in use')
  })
  assert.equal(res.unchanged, 1)
  assert.equal(res.updated, 1)
  assert.equal(res.failures.length, 1)
  assert.equal(res.failures[0].name, 'vless-3')
})
