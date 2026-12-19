import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AdminSingbox } from '@/pages/admin/AdminSingbox'

const api=vi.hoisted(()=>({apiGet:vi.fn(),apiList:vi.fn(),apiPost:vi.fn(),apiPut:vi.fn(),apiDelete:vi.fn(),apiGetRaw:vi.fn(),toast:{success:vi.fn(),error:vi.fn()}}))
vi.mock('@/api',()=>api)
vi.mock('@/contexts/ToastContext',()=>({useToast:()=>api.toast}))
afterEach(()=>{cleanup();vi.resetAllMocks()})
const base={type:'vless',listen_port:10000,enabled:true}
const launch=async()=>{
  api.apiList.mockImplementation(async (url:string)=>url.endsWith('/inbounds')?[{...base,id:1,tag:'first'},{...base,id:2,tag:'second'}]:url.endsWith('/egresses')?[{id:7,name:'existing',type:'http'}]:[])
  api.apiGet.mockResolvedValue({nodes:[]})
  render(<MemoryRouter><AdminSingbox/></MemoryRouter>)
  await screen.findByRole('textbox',{name:'搜索入站'})
}
it('filters select-all, confirms, and only writes the requested inbound boolean',async()=>{
  await launch()
  fireEvent.change(screen.getByRole('textbox',{name:'搜索入站'}),{target:{value:'first'}})
  fireEvent.click(screen.getByText('全选当前结果'))
  fireEvent.keyDown(screen.getByRole('button',{name:'批量操作（1）'}),{key:'Enter'})
  fireEvent.click(await screen.findByRole('menuitem',{name:'批量停用'}))
  expect(api.apiPut).not.toHaveBeenCalled()
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'确认'}))
  await waitFor(()=>expect(api.apiPut).toHaveBeenCalledExactlyOnceWith('/api/admin/sb/inbounds/1',{enabled:false}))
})
it('uses a read-only preview before create, does not render source secrets or carried errors, and forces TLS verification',async()=>{
  await launch()
  const item={name:'confirmed',host:'example.invalid',port:443,type:'http',tls_enabled:true,password:'fake-pw'}
  api.apiPost.mockImplementation(async (url:string)=>url.endsWith('/parse')?{items:[item],errors:[{line:2,text:'sensitive-line'}],truncated:0}:{id:8})
  fireEvent.mouseDown(screen.getByRole('tab',{name:/出口链路拓扑/}),{button:0,ctrlKey:false})
  fireEvent.click(screen.getByRole('button',{name:'粘贴批量导入'}))
  const pane=within(await screen.findByRole('dialog'))
  fireEvent.change(pane.getByLabelText('代理出口链接或地址列表'),{target:{value:'https://demo:fake-pw@example.invalid:443'}})
  fireEvent.click(pane.getByRole('button',{name:'解析'}))
  expect(await pane.findByText('第 2 行：无法解析')).toBeVisible()
  expect(pane.getByLabelText('代理出口链接或地址列表')).toHaveValue('')
  expect(pane.queryByText('sensitive-line')).not.toBeInTheDocument()
  expect(api.apiPost).toHaveBeenCalledTimes(1)
  fireEvent.click(pane.getByRole('button',{name:'确认导入 1 条'}))
  await waitFor(()=>expect(api.apiPost).toHaveBeenNthCalledWith(2,'/api/admin/sb/egresses',expect.objectContaining({...item,tls_insecure:false})))
})
