import { afterEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastProvider } from '@/contexts/ToastContext'
import { AdminRouting } from '@/pages/admin/AdminRouting'

function setup({readFails=false,refreshRejects=false}={}){
  const manual={id:31,name:'手工规则',source_kind:'manual',ref_count:1,entry_count:1,text:'domain:demo.invalid'}
  const standalone={id:32,name:'独立网址规则',source_kind:'url',ref_count:0,entry_count:5,fetch_error:'下载失败 example.invalid?a=secret-example'}
  const shared={id:33,name:'共享规则',source_kind:'url',ref_count:2,entry_count:3}
  const row={id:11,rule_set_id:31,name:'手工规则',action:'direct',user_control:'optional_on',enabled:true}
  const json=(data:unknown)=>new Response(JSON.stringify({code:0,data}),{status:200})
  const calls=vi.fn(async (url:RequestInfo|URL,init?:RequestInit)=>{
    const path=String(url).replace('/api/admin/routing','')
    if(path==='/policies')return json({version:9,items:[row]})
    if(path==='/presets')return json({items:[]})
    if(path==='/rule-sets')return json({items:[manual,standalone,shared]})
    if(path==='/rule-sets/31')return readFails?new Response('{}',{status:500}):json(manual)
    if(path==='/rule-sets/32')return json({...standalone,fetch_error:refreshRejects?'内容解析失败':''})
    if(path==='/rule-sets/32/refresh')return json({id:32})
    if(path==='/policies/11'&&init?.method==='PUT')return json({id:11,version:10})
    return json({})
  })
  vi.stubGlobal('fetch',calls)
  render(<ToastProvider><AdminRouting/></ToastProvider>)
  return {user:userEvent.setup(),calls,get:(tail:string,method:string)=>calls.mock.calls.find(([url,req])=>String(url)==='/api/admin/routing'+tail&&req?.method===method)?.[1]}
}
afterEach(()=>vi.unstubAllGlobals())

it('restores standalone/shared library entries, confirms URL refresh and does not report a server-side parse rejection as success',async()=>{
  const {user,get}=setup({refreshRejects:true})
  await user.click(await screen.findByRole('tab',{name:'规则集库 (3)'}))
  expect(screen.getByText('共享规则')).toBeVisible()
  expect(screen.getByText(/2 个策略引用/)).toBeVisible()
  expect(screen.getByText('上次刷新失败')).toBeVisible()
  expect(screen.queryByText(/secret-example/)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button',{name:'刷新来源 独立网址规则'}))
  expect(get('/rule-sets/32/refresh','POST')).toBeUndefined()
  const dialog=within(screen.getByRole('dialog'))
  await user.click(dialog.getByRole('button',{name:'确认刷新来源'}))
  expect(await screen.findByText('来源内容未通过检查，保留上次有效规则。')).toBeVisible()
  expect(JSON.parse(String(get('/rule-sets/32/refresh','POST')?.body))).toEqual({})
})
it.each([false,true])('a metadata-only policy edit never resubmits rule text (detail failed: %s)',async(readFails)=>{
  const {user,get,calls}=setup({readFails})
  await user.click(await screen.findByRole('button',{name:'编辑'}))
  const dialog=within(screen.getByRole('dialog'))
  if(readFails)expect(await dialog.findByRole('alert')).toHaveTextContent('条目读取失败')
  else await waitFor(()=>expect(dialog.getByLabelText(/规则条目/)).toHaveValue('domain:demo.invalid'))
  await user.selectOptions(dialog.getByLabelText('策略默认动作'),'block')
  await user.click(dialog.getByRole('button',{name:'保存策略'}))
  await waitFor(()=>expect(get('/policies/11','PUT')).toBeDefined())
  expect(calls.mock.calls.some(([url])=>String(url).endsWith('/rule-sets/31'))).toBe(true)
  const payload=JSON.parse(String(get('/policies/11','PUT')?.body))
  expect(payload).toMatchObject({version:9,action:'block'})
  expect(payload).not.toHaveProperty('text')
  if(readFails)expect(payload).not.toHaveProperty('name')
})
