import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { RoutingTrace } from '@/components/shared/RoutingTrace'

afterEach(() => vi.unstubAllGlobals())
it.each([true,false])('tests the selected scope, surfaces client-only conditions and clears stale results (admin %s)', async admin => {
  const fetch = vi.fn(async (_url:string, _request:RequestInit) => new Response(JSON.stringify({data:{
    name:'办公', tier:'user', policy_id:12, rule:4, action:'route', outbound:'direct',
    reason:'域名后缀匹配 example.org', unresolved:admin ? ['需客户端规则集 geosite-ads'] : [],
  }})))
  vi.stubGlobal('fetch', fetch)
  render(<RoutingTrace admin={admin} />)
  fireEvent.click(screen.getByRole('button',{name:'规则测试'}))
  const domain = screen.getByLabelText('目标域名')
  if (admin) fireEvent.change(screen.getByLabelText('用户编号'),{target:{value:'7'}})
  else expect(screen.queryByLabelText('用户编号')).toBeNull()
  fireEvent.click(screen.getByRole('button',{name:'开始测试'}))
  expect(fetch).not.toHaveBeenCalled()
  fireEvent.change(domain,{target:{value:'docs.example.org'}})
  fireEvent.change(screen.getByLabelText('目标端口'),{target:{value:'443'}})
  fireEvent.click(screen.getByRole('button',{name:'开始测试'}))
  const result = await screen.findByRole('status')
  expect(result).toHaveTextContent(admin ? /预计动作.*直连.*客户端规则集/ : /最终动作.*直连/)
  expect(result).toHaveTextContent(/个人规则.*办公 #12.*第 4 条.*example.org/)
  const [path,request] = fetch.mock.calls[0]
  expect(path).toBe(admin ? '/api/admin/routing/trace' : '/api/user/routing/trace')
  expect(JSON.parse(String(request.body))).toEqual({domain:'docs.example.org',ip:'',port:443,network:'tcp',profile:'cn-direct',...(admin?{user_id:7}:{})})
  fireEvent.change(domain,{target:{value:'new.example.org'}})
  expect(screen.queryByRole('status')).toBeNull()
},20000)
