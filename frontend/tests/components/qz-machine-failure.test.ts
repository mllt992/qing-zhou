import { describe, expect, it } from 'vitest'
import { safeMachineFailure } from '@/pages/admin/machineFailure'

describe('safeMachineFailure', () => {
  it('回退复验保留安全根因与入站编号，且不泄露远端路径/IP', () => {
    const msg = safeMachineFailure(
      'push',
      'SSH 下发失败: 候选配置业务验收失败: 入站 4: SSH 端口转发被禁止（请检查 sshd AllowTcpForwarding）；已恢复原配置，但当前登记入站未通过回退复验: 入站 4: SSH 端口转发被禁止（请检查 sshd AllowTcpForwarding） /etc/sing-box/secret 203.0.113.9',
    )
    expect(msg).toContain('已恢复原配置')
    expect(msg).toContain('入站 #4')
    expect(msg).toContain('AllowTcpForwarding')
    expect(msg).not.toContain('/etc/sing-box')
    expect(msg).not.toContain('203.0.113.9')
  })

  it('TLS 域名不匹配与超时给出对应友好提示', () => {
    expect(safeMachineFailure('push', '已恢复原配置，但当前登记入站未通过回退复验: 入站 12: TLS 证书域名（SNI）不匹配')).toContain('SNI')
    expect(safeMachineFailure('push', '候选配置业务验收失败: 入站 7: 回环连接超时')).toContain('入站 #7')
  })
})
