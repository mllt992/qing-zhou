import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminContent } from '@/pages/admin/AdminContent'

const mount = (url: string) => render(<ToastProvider><MemoryRouter initialEntries={[url]}><AdminContent /></MemoryRouter></ToastProvider>)
const ok = (data: unknown = null) => Response.json({data})
const fail = (msg: string) => Response.json({msg}, {status: 503})
afterEach(() => vi.unstubAllGlobals())

it('管理员关闭/重开/回复工单：写入互斥，失败保留草稿，成功回显服务端', async () => {
  const ticket = {id: 42, user_id: 9, subject: '夹具工单', username: 'fixture', status: 'open', updated_at: 1760000000}
  let messages: unknown[] = []
  const writes: unknown[] = []
  let settle: ((r: Response) => void) | undefined
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const path = input.split('?')[0]
    if (path === '/api/admin/tickets') return ok({items:[ticket],counts:{open:1}})
    if (path === '/api/admin/tickets/42') return ok({ticket, messages})
    if (path.startsWith('/api/admin/tickets/42/')) {
      const body = JSON.parse(String(init?.body))
      writes.push([path, body])
      if (writes.length === 1) return new Promise<Response>(r => {settle = r})
      if (writes.length === 4) return fail('夹具回复失败')
      ticket.status = body.status
      if (body.body) messages=[{id:9, author_role:'admin', author_name:'fixture', body:body.body, created_at:1760000000}]
      return ok({status:ticket.status})
    }
    return ok([])
  }))
  mount('/admin/tickets')
  fireEvent.click(await screen.findByRole('button', {name:'处理'}))
  const dialog = within(await screen.findByRole('dialog'))
  const close = dialog.getByRole('button',{name:'关闭工单'})
  const draft = dialog.getByPlaceholderText('输入管理员回复（将自动推送站内通知给用户）')
  await waitFor(()=>expect(close).toBeEnabled())
  fireEvent.change(draft,{target:{value:'夹具回复草稿'}})
  fireEvent.click(close)
  expect(close).toBeDisabled()
  expect(dialog.getByRole('button',{name:'回复',exact:true})).toBeDisabled()
  fireEvent.click(close)
  expect(writes).toHaveLength(1)
  settle?.(fail('夹具状态失败'))
  await screen.findByText('夹具状态失败')
  expect(draft).toHaveValue('夹具回复草稿')
  fireEvent.click(close)
  fireEvent.click(await dialog.findByRole('button',{name:'重新打开'}))
  await waitFor(()=>expect(dialog.getByRole('button',{name:'关闭工单'})).toBeEnabled())
  fireEvent.click(dialog.getByRole('button',{name:'回复并关闭'}))
  await screen.findByText('夹具回复失败')
  expect(draft).toHaveValue('夹具回复草稿')
  fireEvent.click(dialog.getByRole('button',{name:'回复并关闭'}))
  await dialog.findByText('夹具回复草稿', {selector:'div'})
  expect(await dialog.findByRole('button',{name:'重新打开'})).toBeVisible()
  expect(writes.map(([,body]: any)=>body.status)).toEqual(['closed','closed','open','closed','closed'])
})

it('帮助编辑保存失败保留字段，重试后读取并回显持久化版本', async () => {
  let doc = {id:2, category:'夹具章节', title:'原文档', sort_order:83, published:true, content:'原正文'}
  let attempts = 0
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/admin/help' && init?.method === 'POST') {
      doc = {...doc, ...JSON.parse(String(init.body))}
      return ok(doc)
    }
    if (path === '/api/admin/help') return ok([doc])
    if (path === '/api/admin/help/2' && init?.method === 'PUT') {
      if (++attempts === 1) return fail('夹具文档写入失败')
      doc = {...doc, ...JSON.parse(String(init.body))}
      return ok(doc)
    }
    return ok([])
  }))
  mount('/admin/help')
  fireEvent.click(await screen.findByRole('button',{name:'编辑',exact:true}))
  fireEvent.change(screen.getByLabelText('标题'),{target:{value:'修改夹具文档'}})
  const field = screen.getByLabelText('正文（支持 Markdown）')
  fireEvent.change(field,{target:{value:'持久化夹具正文'}})
  fireEvent.click(screen.getByRole('button',{name:'保存并发布'}))
  await screen.findByText('夹具文档写入失败')
  expect(field).toHaveValue('持久化夹具正文')
  expect(screen.getByLabelText('排序')).toHaveValue(83)
  fireEvent.click(screen.getByRole('button',{name:'保存并发布'}))
  // Wait for the persisted reading view, not the textarea's transient text.
  await screen.findByRole('heading',{name:'修改夹具文档',exact:true})
  await screen.findByText('持久化夹具正文',{exact:true})
  expect(screen.queryByLabelText('标题')).not.toBeInTheDocument()
  fireEvent.click(await screen.findByRole('button',{name:'编辑',exact:true}))
  expect(screen.getByLabelText('标题')).toHaveValue('修改夹具文档')
  expect(screen.getByLabelText('正文（支持 Markdown）')).toHaveValue('持久化夹具正文')
  fireEvent.click(screen.getByRole('button',{name:'取消'}))
  fireEvent.click(screen.getByRole('button',{name:'新建文档',exact:true}))
  fireEvent.change(screen.getByLabelText('标题'),{target:{value:'新建夹具草稿'}})
  fireEvent.change(screen.getByLabelText('正文（支持 Markdown）'),{target:{value:'新草稿正文'}})
  fireEvent.click(screen.getByRole('button',{name:'保存草稿'}))
  await screen.findByRole('heading',{name:'新建夹具草稿',exact:true})
  await screen.findByText('新草稿正文',{exact:true})
  expect(screen.queryByLabelText('标题')).not.toBeInTheDocument()
  fireEvent.click(await screen.findByRole('button',{name:'编辑',exact:true}))
  expect(screen.getByLabelText('标题')).toHaveValue('新建夹具草稿')
  expect(screen.getByRole('switch',{name:'发布给用户'})).not.toBeChecked()
})

it('手动通知隔离失败后返回编辑保留正文与接收人，明确确认后才重试', async () => {
  const attempts: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    if (path.startsWith('/api/admin/manual-notifications/users')) return ok([{id:7,username:'夹具接收人'}])
    if (path === '/api/admin/manual-notifications' && init?.method === 'POST') {
      attempts.push(JSON.parse(String(init.body)))
      if (attempts.length === 1) return fail('夹具通知写入失败')
      return ok({id:19})
    }
    return ok([])
  }))
  mount('/admin/manual-notifications')
  fireEvent.click(await screen.findByRole('button',{name:'新建通知'}))
  fireEvent.change(screen.getByLabelText('标题'),{target:{value:'夹具通知'}})
  fireEvent.change(screen.getByLabelText('正文（支持 Markdown）'),{target:{value:'夹具正文'}})
  fireEvent.click(await screen.findByRole('checkbox',{name:'夹具接收人'}))
  fireEvent.click(screen.getByRole('button',{name:'核对接收范围'}))
  expect(attempts).toHaveLength(0)
  fireEvent.click(screen.getByRole('button',{name:'确认发送'}))
  await screen.findByText('夹具通知写入失败')
  fireEvent.click(screen.getByRole('button',{name:'返回编辑'}))
  expect(screen.getByLabelText('标题')).toHaveValue('夹具通知')
  expect(screen.getByLabelText('正文（支持 Markdown）')).toHaveValue('夹具正文')
  expect(screen.getByRole('checkbox',{name:'夹具接收人'})).toBeChecked()
  fireEvent.click(screen.getByRole('button',{name:'核对接收范围'}))
  expect(attempts).toHaveLength(1)
  fireEvent.click(screen.getByRole('button',{name:'确认发送'}))
  await screen.findByText('通知任务已提交')
  expect(attempts).toEqual(Array(2).fill({title:'夹具通知',content:'夹具正文',channel:'in_app',target_type:'selected',user_ids:[7]}))
})

it('帮助编辑工具保留选区、分栏实时预览与字数', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ok([])))
  mount('/admin/help')
  fireEvent.click(await screen.findByRole('button', {name:'新建文档',exact:true}))
  const body = screen.getByLabelText('正文（支持 Markdown）') as HTMLTextAreaElement
  fireEvent.change(body, {target:{value:'前关键字后'}})
  body.setSelectionRange(1, 4)
  fireEvent.click(screen.getByRole('button', {name:'粗体'}))
  expect(body).toHaveValue('前**关键字**后')
  expect(screen.getByLabelText('正文字数')).toHaveTextContent('9 字')
  fireEvent.click(screen.getByRole('button', {name:'分栏'}))
  const preview = screen.getByRole('region', {name:'Markdown 预览'})
  expect(within(preview).getByText('关键字').tagName).toBe('STRONG')
  fireEvent.change(body, {target:{value:'**实时**'}})
  expect(within(preview).getByText('实时')).toBeVisible()
  fireEvent.click(screen.getByRole('button', {name:'预览',exact:true}))
  expect(body).not.toBeInTheDocument()
})

it('通知变量按最后聚焦字段替换选区并立即显示计数', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string) => ok(path === '/api/admin/manual-notifications/vars' ? [{key:'username',desc:'用户名'}] : [])))
  mount('/admin/manual-notifications')
  fireEvent.click(await screen.findByRole('button', {name:'新建通知'}))
  const subject = screen.getByLabelText('标题') as HTMLInputElement
  const body = screen.getByLabelText('正文（支持 Markdown）') as HTMLTextAreaElement
  const variable = await screen.findByRole('button', {name:'username'})
  fireEvent.focus(subject)
  fireEvent.change(subject, {target:{value:'你好某人！'}})
  subject.setSelectionRange(2, 4)
  fireEvent.click(variable)
  expect(subject).toHaveValue('你好{{username}}！')
  expect(subject).toHaveAccessibleDescription('15/100')
  fireEvent.focus(body)
  fireEvent.change(body, {target:{value:'[原]'}})
  body.setSelectionRange(1, 2)
  fireEvent.click(variable)
  expect(body).toHaveValue('[{{username}}]')
  expect(body).toHaveAccessibleDescription('14/3000')
})
