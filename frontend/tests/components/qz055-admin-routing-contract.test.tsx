import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminRouting } from '@/pages/admin/AdminRouting'

function setup() {
  const policies = [
    { id: 1, audience: { kind: 'user_group', id: 12, name: '办公组' }, creator_name: 'ops（ops@example.invalid）', name: '锁定', action: 'block', tier: 'admin_locked', user_control: 'locked_on', enabled: true },
    { id: 2, creator_name: '系统', name: '规则甲', rule_set_id: 32, action: 'ai', tier: 'admin_optional', user_control: 'optional_off', enabled: true },
    { id: 3, name: '规则乙', action: 'proxy', tier: 'admin_optional', user_control: 'optional_on', enabled: true },
  ]
  const preset = { key: 'base', name: '示例预设', enabled: false, description: '说明' }
  const quota = { max_rule_sets: 20, max_entries: 100, max_import_bytes: 2000, url_imports_per_hour: 10 }
  const settings = { version: 42, overlay_enabled: true, user_rules_enabled: true, user_import_enabled: false, user_url_import_enabled: false, limits: { user: quota, admin: quota } }
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace('/api/admin/routing', '')
    if (!init?.method && path === '/policies') return json({ items: policies, version: 42, audience_options: [{ kind: 'user_group', id: 12, name: '办公组' }, { kind: 'package', id: 4, name: '流媒体套餐' }] })
    if (!init?.method && path === '/presets') return json({ items: [preset], note: '内置直连说明' })
    if (!init?.method && path === '/settings') return json(settings)
    if (!init?.method && path === '/rule-sets/32/entries?offset=0&limit=50') return json({ items: [{ type: 'domain', value: 'example.test' }], total: 1 })
    if (!init?.method && path === '/rule-sets/32') return json({ id:32, ref_count:1, source_kind:'text', text:'DOMAIN,example.test' })
    if (path === '/parse') return json({ stats: {accepted: 1, skipped: 1}, issues: [{line:2,message:'格式无效'}] })
    if (path === '/preview') return json({ effective: [{policy_id:1, name:'放行列表', tier:'admin_locked', action:'direct', match:'domain login.example', before_block:true, status:'applied'}], snippet: '编译结果', applies: true, truncated: false })
    if (path === '/rule-sets/import' && JSON.parse(String(init?.body)).dry_run)
      return json({ preview_id: 'p-1', rejected: false, sample: [{ type: 'domain', value: 'custom.test' }], stats: { accepted: 1 } })
    return json({ version: 43 })
  })
  function json(data: unknown) { return new Response(JSON.stringify({ code: 0, data }), { status: 200 }) }
  vi.stubGlobal('fetch', mock)
  const sent = (path: string, method: string) => mock.mock.calls.find(([url, init]) => String(url) === '/api/admin/routing' + path && init?.method === method)?.[1]
  render(<ToastProvider><AdminRouting /></ToastProvider>)
  return { user: userEvent.setup(), sent }
}

afterEach(() => vi.unstubAllGlobals())

describe('AdminRouting matches versioned Go API contracts', () => {
  it('uses creator identity from the administrator response, not from source kind', async () => {
    setup()
    expect(await screen.findByText('创建人：ops（ops@example.invalid）')).toBeVisible()
    expect(screen.getByText('创建人：系统')).toBeVisible()
    expect(screen.getByText('创建人：未记录')).toBeVisible()
  })
  it('previews a specific user and reads paginated entries', async () => {
    const { user, sent } = setup()
    await user.click(await screen.findByRole('button', { name: '订阅预览' }))
    const preview = screen.getByRole('dialog')
    await user.type(within(preview).getByLabelText('用户编号'), '7')
    await user.click(within(preview).getByRole('button', { name: '生成预览' }))
    expect(await within(preview).findByText(/编译结果/, {selector:'pre'})).toHaveTextContent(/管理员强制.*模板拦截前放行.*完整域名 login.example.*直连.*生效/)
    expect(JSON.parse(String(sent('/preview', 'POST')?.body))).toEqual({ user_id: 7, format: 'singbox', profile: 'cn-direct' })
    await user.keyboard('{Escape}')
    await user.click(screen.getAllByRole('button', { name: '查看条目' })[1])
    await screen.findByText('domain: example.test')
  })

  it('only reorders the current tier and requires explicit versioned deletion', async () => {
    const { user, sent } = setup()
    const down = await screen.findAllByRole('button', { name: '下移' })
    expect(down[0]).toBeDisabled()
    await user.click(down[1])
    await waitFor(() => expect(JSON.parse(String(sent('/policies/reorder', 'POST')?.body))).toEqual({ ids: [3, 2], tier: 'admin_optional', version: 42 }))
    await waitFor(() => expect(screen.getByRole('button', { name: '删除 规则甲' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: '删除 规则甲' }))
    expect(sent('/policies/2?version=42', 'DELETE')).toBeUndefined()
    await user.click(screen.getByRole('button', { name: '确认删除' }))
    await waitFor(() => expect(sent('/policies/2?version=42', 'DELETE')).toBeDefined())
  })

  it('labels group targets and sends a plan audience without trusting client-side names', async () => {
    const { user, sent } = setup()
    expect(await screen.findByText('适用范围 · 用户组 · 办公组 (#12)')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '新建策略' }))
    const editor = within(screen.getByRole('dialog'))
    await user.type(editor.getByLabelText('策略名称'), '定向代理')
    await user.selectOptions(editor.getByLabelText('适用范围'), 'package:4')
    await user.click(editor.getByRole('button', { name: '批量粘贴' }))
    await user.type(editor.getByLabelText(/规则条目/), 'video.example')
    await user.click(editor.getByRole('button', { name: '保存策略' }))
    await waitFor(() => expect(JSON.parse(String(sent('/policies', 'POST')?.body)).audience).toEqual({ kind: 'package', id: 4 }))
  })

  it('shows presets, sends policy enum values, and forwards version and quotas', async () => {
    const { user, sent } = setup()
    await user.click(await screen.findByRole('button', { name: '新建策略' }))
    const editor = screen.getByRole('dialog')
    await user.type(within(editor).getByLabelText('策略名称'), '真实规则')
    await user.selectOptions(within(editor).getByLabelText('策略默认动作'), 'block')
    await user.selectOptions(within(editor).getByLabelText('用户控制'), 'locked_off')
    await user.click(within(editor).getByRole('button', { name: '批量粘贴' }))
    await user.type(within(editor).getByLabelText(/规则条目/), 'example.test')
    await user.click(within(editor).getByRole('button', { name: '保存策略' }))
    await waitFor(() => expect(JSON.parse(String(sent('/policies', 'POST')?.body))).toMatchObject({ version: 42, action: 'block', user_control: 'locked_off', text: 'example.test' }))
    await user.click(await screen.findByRole('tab', { name: '预设 (1)' }))
    expect(screen.getByText('示例预设')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '一键启用' }))
    await waitFor(() => expect(JSON.parse(String(sent('/presets/base/enable', 'POST')?.body))).toEqual({ version: 42 }))
    await user.click(screen.getByRole('tab', { name: '权限与限额' }))
    await user.click(screen.getByRole('switch', { name: '允许用户导入规则' }))
    await user.click(screen.getByRole('button', { name: '保存配置' }))
    await waitFor(() => expect(JSON.parse(String(sent('/settings', 'PUT')?.body))).toMatchObject({ version: 42, user_import_enabled: true, limits: { user: { max_entries: 100 } } }))
  })

  it('submits mixed structured rules in visible priority order and validates incomplete rows', async () => {
    const {user,sent}=setup()
    await user.click(await screen.findByRole('button',{name:'新建策略'}))
    const editor=within(screen.getByRole('dialog'))
    await user.type(editor.getByLabelText('策略名称'),'分场景路由')
    const domain = editor.getByLabelText('规则 1 匹配值')
    await user.click(domain)
    await user.paste('docs.example.test')
    expect(domain).toHaveValue('docs.example.test')
    await user.selectOptions(editor.getByLabelText('规则 1 动作'),'direct')
    await user.click(editor.getByRole('button',{name:'添加匹配规则'}))
    await user.selectOptions(editor.getByLabelText('规则 2 匹配类型'),'ip_cidr')
    await user.click(editor.getByRole('button',{name:'保存策略'}))
    expect(sent('/policies','POST')).toBeUndefined()
    const network = editor.getByLabelText('规则 2 匹配值')
    await user.click(network)
    await user.paste('192.0.2.0/24')
    expect(network).toHaveValue('192.0.2.0/24')
    await user.selectOptions(editor.getByLabelText('规则 2 动作'),'proxy')
    await user.click(editor.getByRole('button',{name:'上移规则 2'}))
    expect(editor.getByLabelText('规则 1 匹配值')).toHaveValue('192.0.2.0/24')
    expect(editor.getByLabelText('规则 2 匹配值')).toHaveValue('docs.example.test')
    await user.click(editor.getByRole('button',{name:'添加匹配规则'}))
    await user.selectOptions(editor.getByLabelText('规则 3 匹配类型'),'geoip')
    expect(editor.getByLabelText('规则 3 匹配值')).toHaveValue('')
    await user.click(editor.getByRole('button',{name:'保存策略'}))
    expect(sent('/policies','POST')).toBeUndefined()
    await user.selectOptions(editor.getByLabelText('规则 3 匹配值'),'jp')
    await user.click(editor.getByRole('button',{name:'保存策略'}))
    await waitFor(()=>expect(JSON.parse(String(sent('/policies','POST')?.body))).toMatchObject({version:42,entries:[
      {type:'ip_cidr',value:'192.0.2.0/24',action:'proxy'},
      {type:'domain',value:'docs.example.test',action:'direct'},
      {type:'geoip',value:'jp',action:'inherit'},
    ]}))
    expect(JSON.parse(String(sent('/policies','POST')?.body))).not.toHaveProperty('text')
  })

  it('只给强制策略中的直连和代理条目提供模板拦截前放行', async () => {
    const {user,sent}=setup()
    await user.click(await screen.findByRole('button',{name:'新建策略'}))
    const editor=within(screen.getByRole('dialog'))
    await user.type(editor.getByLabelText('策略名称'),'放行列表')
    await user.click(editor.getByLabelText('规则 1 匹配值'))
    await user.paste('pass.example')
    const findSwitch = () => editor.queryByRole('switch',{name:'规则 1 模板拦截前放行'})
    expect(findSwitch()).toBeNull()
    await user.selectOptions(editor.getByLabelText('规则 1 动作'),'direct')
    expect(findSwitch()).toBeDisabled()
    await user.selectOptions(editor.getByLabelText('用户控制'),'locked_on')
    await user.click(findSwitch()!)
    expect(findSwitch()).toBeChecked()
    await user.selectOptions(editor.getByLabelText('规则 1 动作'),'block')
    expect(findSwitch()).toBeNull()
    await user.selectOptions(editor.getByLabelText('规则 1 动作'),'proxy')
    expect(findSwitch()).not.toBeChecked()
    await user.click(findSwitch()!)
    await user.click(editor.getByRole('button',{name:'保存策略'}))
    await waitFor(() => expect(JSON.parse(String(sent('/policies','POST')?.body))).toMatchObject({
      user_control:'locked_on', entries:[{type:'domain', value:'pass.example', action:'proxy', before_block:true}]
    }))
  }, 30000)

  it('requires a server-parsed preview before saving an import', async () => {
    const { user, sent } = setup()
    await user.click(await screen.findByRole('button', { name: '导入规则' }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText('规则内容'), 'custom.test')
    await user.click(within(dialog).getByRole('button', { name: '解析并预览' }))
    expect(JSON.parse(String(sent('/rule-sets/import', 'POST')?.body))).toMatchObject({ dry_run: true, text: 'custom.test' })
    await user.type(await within(dialog).findByLabelText('规则集名称'), '导入后的规则')
    await user.click(within(dialog).getByRole('button', { name: '确认导入' }))
    await waitFor(() => expect(within(dialog).queryByRole('button', { name: '确认导入' })).not.toBeInTheDocument())
  })
})

it('parses existing policy draft with the server without saving or showing stale results', async () => {
  const { user, sent } = setup()
  await user.click((await screen.findAllByRole('button',{name:'编辑'}))[1])
  const edit=within(await screen.findByRole('dialog'))
  const draft=await edit.findByLabelText('规则条目（每行一条）')
  await waitFor(()=>expect(draft).toHaveValue('DOMAIN,example.test'))
  await user.click(edit.getByRole('button',{name:'解析规则'}))
  expect(await edit.findByText('第 2 行：格式无效')).toBeVisible()
  expect(JSON.parse(String(sent('/parse','POST')?.body))).toEqual({text:'DOMAIN,example.test'})
  expect(sent('/policies/2','PUT')).toBeUndefined()
  await user.type(draft,'x')
  expect(edit.queryByText('第 2 行：格式无效')).not.toBeInTheDocument()
})
