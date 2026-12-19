import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AuthDialog } from '@/components/shared/AuthDialog'

const mocks=vi.hoisted(()=>({
  login:vi.fn(),register:vi.fn(),apiPost:vi.fn(),
  config:{registration_open:true,register_mode:'code',email_enabled:false}
}))
vi.mock('@/contexts/AuthContext',()=>({useAuth:()=>mocks}))
vi.mock('@/contexts/ConfigContext',()=>({useConfig:()=>({config:mocks.config})}))
vi.mock('@/contexts/ToastContext',()=>({useToast:()=>({success:vi.fn()})}))
vi.mock('@/api',()=>({apiPost:mocks.apiPost}))
afterEach(()=>{cleanup();vi.clearAllMocks()})
const selectTab=(name:string)=>fireEvent.mouseDown(screen.getByRole('tab',{name}),{button:0,ctrlKey:false})
it('保留关闭邮件时的找回入口，但不发起无效请求',()=>{
  render(<MemoryRouter><AuthDialog open onOpenChange={()=>{}}/></MemoryRouter>)
  selectTab('找回密码')
  expect(screen.getByText(/请联系管理员/)).toBeVisible()
  expect(screen.queryByRole('button',{name:'发送重置链接'})).not.toBeInTheDocument()
  expect(mocks.apiPost).not.toHaveBeenCalled()
})
it('注册保留邀请码和邮箱，验证分支不把注册密码带入登录',async()=>{
  mocks.register.mockResolvedValue({need_verify:true})
  render(<MemoryRouter><AuthDialog open defaultTab="register" onOpenChange={()=>{}}/></MemoryRouter>)
  fireEvent.change(screen.getByLabelText('用户名'),{target:{value:'demo-registration'}})
  fireEvent.change(screen.getByLabelText('密码'),{target:{value:'example-123'}})
  fireEvent.change(screen.getByLabelText(/邮箱/),{target:{value:'demo@example.invalid'}})
  fireEvent.change(screen.getByLabelText('注册邀请码'),{target:{value:'invite-fixture'}})
  fireEvent.click(screen.getByRole('button',{name:'创建账户'}))
  await waitFor(()=>expect(mocks.register).toHaveBeenCalledWith('demo-registration','example-123','invite-fixture','demo@example.invalid'))
  expect(await screen.findByLabelText('用户名或邮箱')).toHaveValue('demo-registration')
  expect(screen.getByLabelText('密码')).toHaveValue('')
})
