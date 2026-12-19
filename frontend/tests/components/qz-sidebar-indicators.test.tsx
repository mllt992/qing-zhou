import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { WorkspaceShell } from '@/components/shared/WorkspaceShell'
import { refreshSidebarIndicators } from '@/utils/sidebarIndicators'

const m=vi.hoisted(()=>({ apiGet:vi.fn(),admin:false,config:{} as Record<string,boolean> }))
vi.mock('@/api',()=>({apiGet:m.apiGet}))
vi.mock('@/contexts/AuthContext',()=>({useAuth:()=>({user:{id:42,username:'测试用户'},isAdmin:m.admin,logout:vi.fn()})}))
vi.mock('@/contexts/ThemeContext',()=>({PERSONAL_PALETTES:[],useTheme:()=>({effectiveSiteTheme:{layout:{}}})}))
vi.mock('@/contexts/ConfigContext',()=>({useConfig:()=>({config:m.config})}))
afterEach(()=>{m.apiGet.mockReset();m.admin=false;m.config={};document.title=''})
const mount=(mode:'admin'|'user')=>render(<MemoryRouter><WorkspaceShell mode={mode}><p>工作区</p></WorkspaceShell></MemoryRouter>)
it('shows scoped badges before navigating and refreshes after a confirmed read',async()=>{
  m.apiGet.mockResolvedValueOnce({unread:5,tickets:1}).mockResolvedValue({unread:0,tickets:0})
  document.title='轻舟站点标题'
  mount('user')
  expect(await screen.findByLabelText('未读通知和公告：5')).toBeInTheDocument()
  expect(screen.getByLabelText('有未读回复的工单：1')).toBeInTheDocument()
  expect(document.title).toBe('轻舟站点标题')
  expect(m.apiGet.mock.calls[0][0]).toBe('/api/user/sidebar-indicators')
  refreshSidebarIndicators()
  await waitFor(()=>expect(screen.queryByLabelText('未读通知和公告：5')).not.toBeInTheDocument())
  expect(screen.queryByLabelText('有未读回复的工单：1')).not.toBeInTheDocument()
  expect(document.title).toBe('轻舟站点标题')
})
it('shows admin pending tickets, and honors disabled panel-update indicator',async()=>{
  m.admin=true
  m.config={sidebar_show_updates:false}
  m.apiGet.mockResolvedValue({tickets:3})
  mount('admin')
  expect(await screen.findByLabelText('待回复工单：3')).toBeInTheDocument()
  expect(m.apiGet.mock.calls.map(c=>c[0])).toEqual(['/api/admin/sidebar-indicators'])
})
