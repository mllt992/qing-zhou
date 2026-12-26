import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { ConfigProvider } from '@/contexts/ConfigContext'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminContent } from '@/pages/admin/AdminContent'
import { AdminSettings } from '@/pages/admin/AdminSettings'
import { AdminUpdate } from '@/pages/admin/AdminUpdate'
import { AdminUpstreams } from '@/pages/admin/AdminUpstreams'

const wrap = (ui: React.ReactNode, path = '/admin/settings') => render(<ThemeProvider><ConfigProvider><ToastProvider><MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter></ToastProvider></ConfigProvider></ThemeProvider>)

const tickets = [
  { id: 2, username: '第二个用户', subject: '第二条工单', status: 'open' },
  { id: 1, username: '第一个用户', subject: '第一条工单', status: 'open' },
]
const settings = { homepage_mode: 'custom', homepage_url: 'https://fixture.invalid/start', monitor_probe_interval_seconds: '180' }
const config = { endpoint: 'https://storage.fixture.invalid', bucket: 'local-fixture', access_key_id: 'fixture-access', region: 'auto' }
const provider = { provider: 'cloudflare', configured: true, account_id: 'fixture-account', limit: 500, analytics_token_set: true }
const route = (path: string) => {
  if (path === '/api/admin/settings') return settings
  if (path === '/api/admin/backups/config') return { config, configured: true }
  if (path === '/api/admin/backups/schedule') return { enabled: true, cron_expr: '10 2 * * *', retain_count: 9, retain_days: 15 }
  if (path === '/api/admin/backups') return { items: [{ id: 'fixture-snap', file_name: 'local-snapshot.db', status: 'success' }] }
  if (path === '/api/admin/backups/config/test') return { ok: false, message: '连接失败：模拟存储无响应' }
  if (path === '/api/admin/ops-recipients') return { candidates: [{ user_id: 72, username: '运维测试账号', tg_name: 'fixture', on: false }], effective: 0 }
  if (path === '/api/admin/ops-recipients/72') return { on: true }
  if (path === '/api/admin/mcp/audit-logs') return { rows: [{ id: 4, tool_name: 'fixture_read', status: 'ok', created_at: 1765222222 }] }
  if (path === '/api/admin/tickets') return { items: tickets }
  if (path === '/api/admin/update/check') return { current: 'v0.5.5', latest: 'v0.5.6', update_available: true, downloadable: true }
  if (path === '/api/admin/update/status') return { status: 'idle', current: 'v0.5.5' }
  if (path === '/api/admin/upstreams') return [provider]
  return []
}

function fixture(override?: (path: string) => Promise<Response> | Response | undefined) {
  const calls: { path: string; method: string; body?: any }[] = []
  vi.stubGlobal('fetch', vi.fn(async (key: string, init?: RequestInit) => {
    const path = new URL(String(key), 'https://fixture.invalid').pathname
    const method = init?.method || 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    calls.push({ path, method, body })
    return override?.(path) ?? response(method === 'PUT' && path === '/api/admin/settings' ? { ...settings, ...body } : route(path))
  }))
  return calls
}
const response = (data: unknown, status = 200) => new Response(JSON.stringify({ code: status === 200 ? 0 : 1, msg: 'fixture', data }), { status })
afterEach(() => vi.unstubAllGlobals())

describe('v0.5.6 管理端系统与内容契约', () => {
  it('加载旧版内嵌首页模式；切换模式不清空原 URL', async () => {
    const calls = fixture()
    wrap(<AdminSettings />)
    fireEvent.click(await screen.findByRole('button', { name: '首页设置' }))
    expect(screen.getByLabelText('首页模式')).toHaveValue('custom')
    expect(screen.getByLabelText('自定义首页 URL')).toHaveValue(settings.homepage_url)
    fireEvent.change(screen.getByLabelText('首页模式'), { target: { value: 'monitor' } })
    fireEvent.click(screen.getByRole('button', { name: '保存设置', exact: true }))
    await waitFor(() => expect(calls.find(x => x.path === '/api/admin/settings' && x.method === 'PUT')?.body).toEqual({ homepage_mode: 'monitor' }))
  })

  it('使用 SMTP 收件邮箱与真实运维接收人契约', async () => {
    const calls = fixture()
    wrap(<AdminSettings />)
    fireEvent.click(await screen.findByRole('button', { name: 'SMTP 邮件' }))
    expect(screen.getByRole('button', { name: '测试发信' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('测试收件邮箱'), { target: { value: 'fixture@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: '测试发信' }))
    await waitFor(() => expect(calls.find(x => x.path.endsWith('/test-smtp'))?.body).toEqual({ to: 'fixture@example.com' }))
    fireEvent.click(screen.getByRole('button', { name: '采集与同步' }))
    expect(screen.getByLabelText('探针采集间隔（秒）')).toHaveValue(180)
    fireEvent.click(screen.getByRole('switch', { name: '接收告警：运维测试账号' }))
    await waitFor(() => expect(calls.find(x => x.path.endsWith('/ops-recipients/72'))?.body).toEqual({ on: true }))
  })

  it('读取真实备份包裹并处理测试失败，确认前不删除', async () => {
    const calls = fixture()
    wrap(<AdminSettings />)
    fireEvent.click(await screen.findByRole('button', { name: '备份与恢复' }))
    expect(screen.getByLabelText('Access Key ID')).toHaveValue('fixture-access')
    expect(screen.getByLabelText('Cron 表达式（UTC）')).toHaveValue('10 2 * * *')
    expect(screen.getByText('local-snapshot.db')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }))
    expect(await screen.findByText('连接失败：模拟存储无响应')).toBeVisible()
    expect(screen.queryByText('远程存储连接正常')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '删除备份' }))
    expect(calls.some(x => x.method === 'DELETE')).toBe(false)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }))
    expect(calls.some(x => x.method === 'DELETE')).toBe(false)
  })

  it('签发时明确提交所选权限与有效期并读取审计记录', async () => {
    const calls = fixture()
    wrap(<AdminSettings />, '/admin/api-tokens')
    expect(await screen.findByText('fixture_read')).toBeVisible()
    fireEvent.change(screen.getByLabelText('令牌名称'), { target: { value: 'fixture-reader' } })
    fireEvent.click(screen.getByRole('button', { name: '创建', exact: true }))
    await waitFor(() => expect(calls.find(x => x.path === '/api/admin/tokens' && x.method === 'POST')?.body).toEqual({
      name: 'fixture-reader', scopes: ['mcp:read'], expires_in: 30 * 86400,
    }))
  })

  it('只编辑有效 MCP 令牌的权限，保留 REST 权限', async () => {
    const active = {id: 81, name: 'active fixture', scopes: ['mcp:read', 'stats:read'], created_at: 1765222222}
    const calls = fixture(path => path === '/api/admin/tokens' ? response([
      active, {...active, id: 82, name: 'revoked fixture', revoked_at: 1},
      {...active, id: 83, name: 'expired fixture', expires_at: 1},
      {...active, id: 84, name: 'REST fixture', scopes: ['stats:read']},
    ]) : path.endsWith('/mcp-scopes') ? response({id: 81, scopes: ['mcp:routing:read', 'stats:read']}) : undefined)
    wrap(<AdminSettings />, '/admin/api-tokens')
    const edit = await screen.findByRole('button', {name: '编辑 MCP 权限'})
    expect(screen.getAllByRole('button', {name: '编辑 MCP 权限'})).toHaveLength(1)
    expect(screen.getByRole('button', {name: '复制配置模板（不含令牌）'})).toBeVisible()
    fireEvent.click(edit)
    const editor = within(screen.getByRole('region', {name: '编辑 MCP 权限'}))
    fireEvent.click(editor.getByRole('checkbox', {name: 'mcp:read'}))
    expect(editor.getByRole('button', {name: '保存权限'})).toBeDisabled()
    fireEvent.click(editor.getByRole('checkbox', {name: 'mcp:routing:read'}))
    fireEvent.click(editor.getByRole('button', {name: '保存权限'}))
    await screen.findByText(/mcp:routing:read、stats:read/)
    expect(calls.find(x => x.path === '/api/admin/tokens/81/mcp-scopes')).toEqual({
      path: '/api/admin/tokens/81/mcp-scopes', method: 'PUT', body: { scopes: ['mcp:routing:read'], expected_mcp_scopes: ['mcp:read'] },
    })
  })

  it('版本资料读取失败时显示失败；取消确认不启动更新/回滚', async () => {
    const calls = fixture(path => ['/api/admin/update/snapshots', '/api/admin/update/rollback', '/api/admin/update/releases'].includes(path) ? response(null, 503) : undefined)
    wrap(<AdminUpdate />)
    fireEvent.click(await screen.findByRole('button', { name: '立即更新' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }))
    expect(calls.some(x => x.method === 'POST')).toBe(false)
    fireEvent.mouseDown(screen.getByRole('tab', { name: /版本与回滚/ }), { button: 0, ctrlKey: false })
    expect(screen.getByText(/无法读取回滚状态/)).toBeVisible()
    expect(screen.getByText(/无法读取升级快照/)).toBeVisible()
    expect(screen.getByRole('button', { name: '回滚上一版本' })).toBeDisabled()
  })

  it('上游页面默认不对外查询；清除前确认', async () => {
    const calls = fixture()
    wrap(<AdminUpstreams />, '/admin/upstreams')
    expect(await screen.findByDisplayValue('fixture-account')).toBeVisible()
    expect(calls.some(x => x.method === 'POST')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '清除配置' }))
    expect(screen.getByRole('dialog', { name: /清除 Cloudflare/ })).toBeVisible()
    expect(calls.some(x => x.method === 'DELETE')).toBe(false)
  })

  it('模板设置读取失败不能覆盖服务端现有模板', async () => {
    const calls = fixture(path => path === '/api/admin/settings' ? response(null, 503) : path === '/api/admin/settings/default-templates' ? response({ email: [{ key: 'email_test', label: '测试模板', subject: '默认标题', body: '默认正文' }] }) : undefined)
    wrap(<AdminContent />, '/admin/content')
    const tab = await screen.findByRole('tab', { name: /邮件提醒/ })
    fireEvent.mouseDown(tab, { button: 0, ctrlKey: false })
    expect(screen.getByRole('button', { name: '保存模板' })).toBeDisabled()
    expect(screen.getByLabelText('邮件标题')).toBeDisabled()
    expect(calls.some(x => x.method === 'PUT')).toBe(false)
  })

  it('切换工单后不显示上一单的用户或消息，详情未就绪时禁用回复', async () => {
    let second: (value: Response) => void = () => {}
    fixture(path => {
      if (path.endsWith('/tickets/1')) return response({ ticket: tickets[1], messages: [{ id: 99, body: '第一单私有消息' }], user: { username: tickets[1].username } })
      if (path.endsWith('/tickets/2')) return new Promise<Response>(resolve => { second = resolve })
    })
    wrap(<AdminContent />, '/admin/tickets')
    fireEvent.click(within((await screen.findByText('第一条工单')).closest<HTMLElement>('.qz881-content-row')!).getByRole('button', { name: '处理' }))
    expect(await screen.findByText('第一单私有消息')).toBeVisible()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭抽屉', exact: true }))
    fireEvent.click(within(screen.getByText('第二条工单').closest<HTMLElement>('.qz881-content-row')!).getByRole('button', { name: '处理' }))
    expect(screen.queryByText('第一单私有消息')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '回复', exact: true })).toBeDisabled()
    await waitFor(() => expect(screen.getByText('读取工单详情…')).toBeVisible())
    second(response({ ticket: tickets[0], messages: [{ id: 100, body: '第二单私有消息' }] }))
    expect(await screen.findByText('第二单私有消息')).toBeVisible()
  })
})

it('MCP 操作日志保持后端分页、刷新与脱敏返回字段', async () => {
  const calls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (key: string) => {
    const url = new URL(key, 'https://fixture.invalid')
    if (url.pathname !== '/api/admin/mcp/audit-logs') return response(route(url.pathname))
    const offset = url.searchParams.get('offset') || '0'
    calls.push(offset)
    return response({ total:21, rows:[{
      id:Number(offset)+1, tool_name:'工具 '+offset, token_name:'只读令牌', duration_ms:0, args_summary:'{masked}', error_msg:'已脱敏诊断', created_at:1765222222,
    }] })
  }))
  wrap(<AdminSettings />, '/admin/api-tokens')
  const ops = within(await screen.findByRole('region',{name:'管理与 MCP 操作审计'}))
  expect(await ops.findByText('工具 0')).toBeVisible()
  expect(ops.getByText('令牌：只读令牌')).toBeVisible()
  expect(ops.getByText('耗时：0 ms')).toBeVisible()
  expect(ops.getByText('参数摘要：{masked}')).toBeVisible()
  expect(ops.getByText('错误：已脱敏诊断')).toBeVisible()
  fireEvent.click(ops.getByRole('button',{name:'下一页'}))
  expect(await ops.findByText('工具 20')).toBeVisible()
  expect(ops.getByRole('button',{name:'下一页'})).toBeDisabled()
  fireEvent.click(ops.getByRole('button',{name:'刷新日志'}))
  await waitFor(() => expect(calls).toEqual(['0','20','20']))
})

it('合并后审计清空保留设置控制并同步分页，忽略清空前旧请求', async () => {
  let total = 21
  let requests = 0
  let deletes = 0
  let finishRead: (r: Response) => void = () => {}
  let stale: (r: Response) => void = () => {}
  const offsets: number[] = []
  vi.stubGlobal('fetch', vi.fn(async (key: string, init?: RequestInit) => {
    const url = new URL(String(key), 'https://fixture.invalid')
    if (url.pathname !== '/api/admin/mcp/audit-logs') return response(route(url.pathname))
    if (init?.method === 'DELETE') { deletes++; total = 0; return response(null) }
    const offset = Number(url.searchParams.get('offset') || 0)
    offsets.push(offset)
    requests++
    if (requests === 3) return new Promise<Response>(resolve => { stale = resolve })
    if (requests === 4) return new Promise<Response>(resolve => { finishRead = resolve })
    return response({ total, rows: total ? [{ id: offset + 1, tool_name: '旧日志 '+offset, status:'ok', created_at:1765222222 }] : [] })
  }))
  wrap(<AdminSettings />, '/admin/api-tokens')
  const ops = within(await screen.findByRole('region', {name:'管理与 MCP 操作审计'}))
  expect(await ops.findByText('旧日志 0')).toBeVisible()
  expect(ops.getByRole('switch', {name:'记录管理与 MCP 审计日志'})).toBeChecked()
  expect(ops.getByRole('spinbutton')).toHaveValue(30)
  fireEvent.click(ops.getByRole('button',{name:'下一页'}))
  expect(await ops.findByText('旧日志 20')).toBeVisible()
  const refreshBeforeDialog = ops.getByRole('button',{name:'刷新日志'})
  fireEvent.click(ops.getByRole('button',{name:'清空日志'}))
  expect(deletes).toBe(0)
  // Simulate an in-flight refresh at the boundary of opening the dialog.
  fireEvent.click(refreshBeforeDialog)
  await waitFor(() => expect(requests).toBe(3))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'确认清空'}))
  await waitFor(() => expect(deletes).toBe(1))
  await waitFor(() => expect(requests).toBe(4))
  expect(ops.getByText('正在读取管理与 MCP 审计记录…')).toBeVisible()
  expect(ops.queryByText('暂无近期管理与 MCP 操作')).not.toBeInTheDocument()
  await act(async () => finishRead(response({ total: 0, rows: [] })))
  expect(await ops.findByText('暂无近期管理与 MCP 操作')).toBeVisible()
  await act(async () => stale(response({total:21, rows:[{id:99, tool_name:'迟到旧日志',created_at:1765222222}]})))
  await waitFor(() => expect(offsets).toEqual([0,20,20,0]))
  expect(ops.queryByText('迟到旧日志')).not.toBeInTheDocument()
  expect(ops.queryByText(/共 21 条/)).not.toBeInTheDocument()
  expect(ops.getByRole('button',{name:'清空日志'})).toBeDisabled()
})
