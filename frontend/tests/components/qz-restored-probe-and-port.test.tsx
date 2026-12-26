import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AdminPortCheck } from '@/components/shared/AdminPortCheck'
import { CustomMachineTrafficHistory, MachineProbeHistory } from '@/pages/admin/MachineProbeHistory'
const mocked=vi.hoisted(()=>({apiGet:vi.fn(),success:vi.fn(),error:vi.fn()}))
vi.mock('@/api',()=>mocked)
vi.mock('@/contexts/ToastContext',()=>({useToast:()=>mocked}))
afterEach(()=>{cleanup();vi.resetAllMocks()})

it('checks only the configured port on the clicked machine',async()=>{
  mocked.apiGet.mockResolvedValue({reachable:true,ms:18})
  render(<AdminPortCheck serverId={4} port={2222} label="SSH 端口检查" target="示例机" />)
  expect(mocked.apiGet).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:'SSH 端口检查：示例机'}))
  await waitFor(()=>expect(mocked.success).toHaveBeenCalledWith('示例机：TCP 端口 2222 可连接（18 毫秒）'))
  expect(mocked.apiGet).toHaveBeenCalledExactlyOnceWith('/api/admin/sb/port-check?server_id=4&port=2222')
})

it('loads actual probe samples for the selected duration and can show disk history',async()=>{
  mocked.apiGet.mockResolvedValue({data:[{ts:1766460000,cpu_percent:11,disk_used:2,disk_total:4}]})
  render(<MachineProbeHistory serverId={9} />)
  await waitFor(()=>expect(mocked.apiGet).toHaveBeenCalledWith('/api/admin/monitor/servers/9/metrics?range=24h',expect.anything()))
  fireEvent.change(screen.getByLabelText('指标时段'),{target:{value:'7d'}})
  await waitFor(()=>expect(mocked.apiGet).toHaveBeenCalledWith('/api/admin/monitor/servers/9/metrics?range=7d',expect.anything()))
  fireEvent.click(screen.getByRole('checkbox',{name:'磁盘'}))
  expect(await screen.findByRole('img',{name:'磁盘'})).toBeVisible()
})

it('sends custom traffic time locally converted to unix seconds',async()=>{
  mocked.apiGet.mockResolvedValue({points:[],gaps:[],sample_count:0})
  render(<CustomMachineTrafficHistory serverId={3} />)
  const from='2026-12-20T08:00',to='2026-12-20T12:00'
  fireEvent.change(screen.getByLabelText('开始时间'),{target:{value:from}})
  fireEvent.change(screen.getByLabelText('结束时间'),{target:{value:to}})
  fireEvent.click(screen.getByRole('button',{name:'查询指定时段'}))
  await waitFor(()=>expect(mocked.apiGet).toHaveBeenCalledWith('/api/admin/monitor/servers/3/traffic-status?from='+Date.parse(from)/1000+'&to='+Date.parse(to)/1000,expect.anything()))
  expect(await screen.findByText('所选时段暂无探针采样')).toBeVisible()
})
