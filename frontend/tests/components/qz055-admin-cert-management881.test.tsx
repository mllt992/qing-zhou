import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AdminCerts } from '@/pages/admin/AdminCerts'

const api=vi.hoisted(()=>({apiDelete:vi.fn(),apiList:vi.fn(),apiPost:vi.fn(),apiPut:vi.fn(),apiDownload:vi.fn(),toast:{success:vi.fn(),error:vi.fn()}}))
vi.mock('@/api',()=>api)
vi.mock('@/contexts/ToastContext',()=>({useToast:()=>api.toast}))
afterEach(()=>{cleanup();vi.resetAllMocks()})
const cert={id:5,name:'旧证书',domain:'demo.example.invalid',source:'acme',auto_renew:false,acme_method:'webroot',acme_profile:'compatible'}
const setup=()=>{api.apiList.mockResolvedValue([cert]);render(<AdminCerts/>)}
it('updates ACME metadata without resending certificate material',async()=>{
  setup()
  const updated={...cert,name:'新备注',auto_renew:true}
  api.apiPut.mockResolvedValue(updated)
  fireEvent.click(await screen.findByRole('button',{name:'编辑设置'}))
  const form=within(await screen.findByRole('dialog'))
  fireEvent.change(form.getByLabelText('备注名'),{target:{value:updated.name}})
  fireEvent.click(form.getByRole('switch',{name:'自动续期'}))
  expect(api.apiPut).not.toHaveBeenCalled()
  fireEvent.click(form.getByRole('button',{name:'保存设置'}))
  expect(await screen.findByText('自动续期：开启')).toBeVisible()
  expect(api.apiPut).toHaveBeenCalledExactlyOnceWith('/api/admin/certs/5',{name:updated.name,auto_renew:true})
})
it('preloads settings, requires fresh Webroot, and confirms only the original certificate ID',async()=>{
  setup()
  api.apiPost.mockResolvedValueOnce({id:6}).mockResolvedValueOnce(cert)
  fireEvent.click(await screen.findByRole('button',{name:'重新签发'}))
  const form=within(await screen.findByRole('dialog'))
  expect(form.getByLabelText('验证方式')).toHaveValue('webroot')
  expect(form.getByLabelText('证书兼容策略')).toHaveValue('compatible')
  expect(form.getByLabelText('站点根目录')).toHaveValue('')
  fireEvent.click(form.getByRole('button',{name:'确认重新签发'}))
  expect(api.apiPost).not.toHaveBeenCalled()
  fireEvent.change(form.getByLabelText('站点根目录'),{target:{value:'/srv/site'}})
  fireEvent.click(form.getByRole('button',{name:'确认重新签发'}))
  await waitFor(()=>expect(api.toast.error).toHaveBeenCalledWith('未能确认结果，请返回列表刷新核对。'))
  expect(api.toast.success).not.toHaveBeenCalled()
  fireEvent.click(form.getByRole('button',{name:'确认重新签发'}))
  await waitFor(()=>expect(api.toast.success).toHaveBeenCalledWith('证书已重新签发'))
  expect(api.apiPost).toHaveBeenLastCalledWith('/api/admin/certs/5/reissue',{method:'webroot',acme_profile:'compatible',webroot:'/srv/site'},{timeoutMs:300000})
})

it('uses the actual paste API field names with only the explicitly entered material',async()=>{
  setup()
  fireEvent.click(await screen.findByRole('button',{name:/新建.*导入证书/}))
  const form=within(await screen.findByRole('dialog'))
  fireEvent.mouseDown(form.getByRole('tab',{name:'粘贴 PEM'}),{button:0,ctrlKey:false})
  fireEvent.change(form.getByLabelText('备注名'),{target:{value:'占位证书'}})
  fireEvent.change(form.getByLabelText('证书链 PEM'),{target:{value:'placeholder-cert'}})
  fireEvent.change(form.getByLabelText('私钥 PEM'),{target:{value:'placeholder-key'}})
  fireEvent.click(form.getByRole('button',{name:'创建证书'}))
  await waitFor(()=>expect(api.apiPost).toHaveBeenCalledExactlyOnceWith('/api/admin/certs/paste',{name:'占位证书',certificate:'placeholder-cert',key:'placeholder-key'}))
})
