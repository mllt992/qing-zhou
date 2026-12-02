import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

async function importTS(relPath, transform = (s) => s) {
  const raw = await readFile(new URL(relPath, import.meta.url), 'utf8')
  const js = ts.transpileModule(transform(raw), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))
}

const fmt = await importTS('../src/utils/format.ts', (src) =>
  src.replace(
    "import { useConfigStore } from '@/stores/config'",
    'const useConfigStore = { getState: () => ({ config: { points_per_cny: 20 } }) }',
  ),
)
const plan = await importTS('../src/utils/plan.ts')

test('queued plans keep queue status even when quota or expiry fields look exhausted', () => {
  const queued = { status: 'queued', expiry_at: 1, traffic_limit: 100, used: 100 }
  assert.deepEqual(plan.planStatusMeta(queued), { label: '排队中', tone: 'info' })
  assert.equal(plan.planSortKey(queued), 1)
  assert.equal(plan.planTimeText(queued, String), '前一份用完后生效')
  assert.equal(plan.planTimeText({ ...queued, activate_by: 100 }, String), '预计 100 前生效')
})

test('plan state distinguishes active, exhausted, unlimited, and expired buckets', () => {
  assert.equal(plan.planStatusMeta({ status: 'active', traffic_limit: 0, used: 100 }).label, '使用中')
  assert.equal(plan.planStatusMeta({ status: 'active', traffic_limit: 100, used: 100 }).label, '已用尽')
  assert.equal(plan.planStatusMeta({ status: 'active', expiry_at: 1 }).label, '已过期')
  assert.equal(plan.planTimeText({ status: 'active', expiry_at: 0 }, String), '不过期')
  assert.equal(plan.planUsageText({ status: 'active', periodic: true, used: 1024, traffic_limit: 2048, remaining: 1024 }, fmt.fmtBytes, fmt.fmtTotal, String).includes('本月已用'), true)
})

test('formatters respect boundaries and configured exchange rate', () => {
  assert.equal(fmt.fmtBytes(undefined), '0 B')
  assert.equal(fmt.fmtBytes(1024), '1.00 KB')
  assert.equal(fmt.fmtBytes(1024 ** 3), '1.00 GB')
  assert.equal(fmt.pct(120, 100), 100)
  assert.equal(fmt.pct(120, 0), 0)
  assert.equal(fmt.yuan(100), '≈¥5')
  assert.equal(fmt.yuan(100, 10), '≈¥10')
  assert.equal(fmt.fmtDate(0), '永久')
  assert.equal(fmt.fmtDateTime(0), '—')
})
