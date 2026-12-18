import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const page = await readFile(new URL('../../internal/api/routing_page.go', import.meta.url), 'utf8')
const start = page.indexOf('const matchTypes = [')
const end = page.indexOf('function renderUser(')
const helpers = page.slice(start, end)
const { composedText } = new Function(`${helpers}\nreturn { composedText };`)()

test('fallback page stores bare IP and CIDR lines as IP-CIDR under the default suffix type', () => {
  assert.equal(composedText('domain_suffix', '1.2.3.4'), 'IP-CIDR,1.2.3.4')
  assert.equal(composedText('domain_suffix', '91.108.4.0/22'), 'IP-CIDR,91.108.4.0/22')
  assert.equal(composedText('domain_suffix', '2001:db8::1'), 'IP-CIDR,2001:db8::1')
  assert.equal(
    composedText('domain_suffix', '1.2.3.4\n91.108.4.0/22\n2001:db8::1'),
    'IP-CIDR,1.2.3.4\nIP-CIDR,91.108.4.0/22\nIP-CIDR,2001:db8::1',
  )
})

test('fallback page leaves mixed bare domain and IP lines unprefixed', () => {
  assert.equal(composedText('domain_suffix', 'openai.com\n1.2.3.4'), 'openai.com\n1.2.3.4')
  assert.equal(composedText('domain_suffix', '1.2.3.4\nopenai.com'), '1.2.3.4\nopenai.com')
})

test('fallback page still prefixes a bare domain and an explicit non-default type', () => {
  assert.equal(composedText('domain_suffix', 'openai.com'), 'DOMAIN-SUFFIX,openai.com')
  assert.equal(composedText('domain', 'www.openai.com'), 'DOMAIN,www.openai.com')
  assert.equal(composedText('ip_cidr', '1.2.3.4'), 'IP-CIDR,1.2.3.4')
})
