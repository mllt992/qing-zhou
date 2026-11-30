/**
 * [INPUT]: depends on react, @heroui/react Button/Input/Modal/Spinner/Switch/TextArea, StatusPill, fmtDateTime
 * [OUTPUT]: exports UserAccountModals for user creation, account editing, points adjustment, and order history inspection
 * [POS]: modular user account dialog suite extracted from AdminUsersView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { Button, Input, Modal, Spinner, Switch, TextArea } from '@heroui/react'
import { StatusPill } from '@/components/ui/ReuiBlocks'
import { fmtDateTime } from '@/utils/format'

export interface UserAccountModalsProps {
  showCreate: boolean
  setShowCreate: (v: boolean) => void
  newUser: {
    username: string
    email: string
    password: string
    points: number
    group_ids: number[]
    remark: string
  }
  setNewUser: (v: any) => void
  handleCreate: () => Promise<void>
  userGroups: any[]
  saving: boolean

  editUser: any | null
  setEditUser: (v: any | null) => void
  editEmail: string
  setEditEmail: (v: string) => void
  editRemark: string
  setEditRemark: (v: string) => void
  manualEnabled: boolean
  setManualEnabled: (v: boolean) => void
  editTrafficGB: number
  setEditTrafficGB: (v: number) => void
  editExpiry: string
  setEditExpiry: (v: string) => void
  editGroupIDs: number[]
  setEditGroupIDs: (fn: (prev: number[]) => number[]) => void
  editBanned: boolean
  setEditBanned: (v: boolean) => void
  resetPw: string
  setResetPw: (v: string) => void
  resetTraffic: boolean
  setResetTraffic: (v: boolean) => void
  handleSaveEdit: () => Promise<void>

  rechargeUser: any | null
  setRechargeUser: (v: any | null) => void
  rechargeAmount: number
  setRechargeAmount: (v: number) => void
  rechargeNote: string
  setRechargeNote: (v: string) => void
  handleRecharge: () => Promise<void>

  ordersUser: any | null
  setOrdersUser: (v: any | null) => void
  loadingOrders: boolean
  userOrders: any[]
  onOpenRefund: (orderId: number) => void
}

export function UserAccountModals({
  showCreate,
  setShowCreate,
  newUser,
  setNewUser,
  handleCreate,
  userGroups,
  saving,
  editUser,
  setEditUser,
  editEmail,
  setEditEmail,
  editRemark,
  setEditRemark,
  manualEnabled,
  setManualEnabled,
  editTrafficGB,
  setEditTrafficGB,
  editExpiry,
  setEditExpiry,
  editGroupIDs,
  setEditGroupIDs,
  editBanned,
  setEditBanned,
  resetPw,
  setResetPw,
  resetTraffic,
  setResetTraffic,
  handleSaveEdit,
  rechargeUser,
  setRechargeUser,
  rechargeAmount,
  setRechargeAmount,
  rechargeNote,
  setRechargeNote,
  handleRecharge,
  ordersUser,
  setOrdersUser,
  loadingOrders,
  userOrders,
  onOpenRefund,
}: UserAccountModalsProps) {
  return (
    <>
      <Modal isOpen={showCreate} onOpenChange={setShowCreate}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="sm" placement="center">
            <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-separator pb-3">
                <Modal.Heading className="text-base font-semibold">创建用户</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 py-4 text-xs">
                <div>
                  <label className="mb-1 block font-medium text-muted">用户名 *</label>
                  <Input value={newUser.username} onChange={(e) => setNewUser({ ...newUser, username: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">邮箱</label>
                  <Input value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">密码 *</label>
                  <Input
                    type="password"
                    value={newUser.password}
                    onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">初始积分</label>
                  <Input
                    type="number"
                    min={0}
                    value={String(newUser.points)}
                    onChange={(e) => setNewUser({ ...newUser, points: Math.max(0, Number(e.target.value) || 0) })}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">用户组</label>
                  <div className="flex flex-wrap gap-1.5">
                    {userGroups.map((g) => (
                      <label key={g.id} className="flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2 py-1">
                        <input
                          type="checkbox"
                          checked={newUser.group_ids.includes(g.id)}
                          onChange={() =>
                            setNewUser({
                              ...newUser,
                              group_ids: newUser.group_ids.includes(g.id)
                                ? newUser.group_ids.filter((id: number) => id !== g.id)
                                : [...newUser.group_ids, g.id],
                            })
                          }
                        />
                        <span>{g.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">管理员备注</label>
                  <TextArea rows={2} value={newUser.remark} onChange={(e) => setNewUser({ ...newUser, remark: e.target.value })} />
                </div>
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
                <Button size="sm" variant="secondary" onPress={() => setShowCreate(false)}>
                  取消
                </Button>
                <Button size="sm" variant="primary" isPending={saving} onPress={() => void handleCreate()}>
                  创建
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      <Modal isOpen={Boolean(editUser)} onOpenChange={(v) => !v && setEditUser(null)}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="md" placement="center">
            <Modal.Dialog className="max-h-[88vh] overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-separator pb-3">
                <Modal.Heading className="text-base font-semibold">编辑用户 · {editUser?.username}</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 overflow-y-auto py-4 text-xs">
                <div>
                  <label className="mb-1 block font-medium text-muted">邮箱（留空则解绑，管理员修改免验证）</label>
                  <Input value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">管理员备注</label>
                  <TextArea rows={2} value={editRemark} onChange={(e) => setEditRemark(e.target.value)} />
                </div>
                <div className="flex items-center justify-between rounded-xl border border-border p-2.5">
                  <span>手动赠送通用流量额度</span>
                  <Switch isSelected={manualEnabled} onChange={setManualEnabled} aria-label="手动额度" />
                </div>
                {manualEnabled ? (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block font-medium text-muted">流量 (GB)</label>
                      <Input
                        type="number"
                        step="0.01"
                        value={String(editTrafficGB)}
                        onChange={(e) => setEditTrafficGB(Math.max(0, Number(e.target.value) || 0))}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-muted">到期时间</label>
                      <Input type="datetime-local" value={editExpiry} onChange={(e) => setEditExpiry(e.target.value)} />
                    </div>
                  </div>
                ) : null}
                <div>
                  <label className="mb-1 block font-medium text-muted">所属用户组</label>
                  <div className="flex flex-wrap gap-1.5">
                    {userGroups.map((g) => (
                      <label key={g.id} className="flex cursor-pointer items-center gap-1 rounded-lg border border-border px-2 py-1">
                        <input
                          type="checkbox"
                          checked={editGroupIDs.includes(g.id)}
                          onChange={() =>
                            setEditGroupIDs((prev) =>
                              prev.includes(g.id) ? prev.filter((id) => id !== g.id) : [...prev, g.id],
                            )
                          }
                        />
                        <span>{g.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span>封禁账号</span>
                  <Switch isSelected={editBanned} onChange={setEditBanned} aria-label="封禁" />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">重置密码（留空不变）</label>
                  <Input type="password" value={resetPw} onChange={(e) => setResetPw(e.target.value)} />
                </div>
                <div className="flex items-center justify-between">
                  <span>清零所有份已用流量</span>
                  <Switch isSelected={resetTraffic} onChange={setResetTraffic} aria-label="重置流量" />
                </div>
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
                <Button size="sm" variant="secondary" onPress={() => setEditUser(null)}>
                  取消
                </Button>
                <Button size="sm" variant="primary" isPending={saving} onPress={() => void handleSaveEdit()}>
                  保存
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      <Modal isOpen={Boolean(rechargeUser)} onOpenChange={(v) => !v && setRechargeUser(null)}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="sm" placement="center">
            <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-separator pb-3">
                <Modal.Heading className="text-base font-semibold">积分调整 · {rechargeUser?.username}</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="space-y-3 py-4 text-xs">
                <div className="text-muted">当前积分：{rechargeUser?.points ?? 0}</div>
                <div>
                  <label className="mb-1 block font-medium text-muted">变动积分（正数充值，负数扣除）</label>
                  <Input
                    type="number"
                    value={String(rechargeAmount)}
                    onChange={(e) => setRechargeAmount(Number(e.target.value) || 0)}
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-muted">备注说明</label>
                  <Input value={rechargeNote} onChange={(e) => setRechargeNote(e.target.value)} />
                </div>
              </Modal.Body>
              <Modal.Footer className="flex justify-end gap-2 border-t border-separator pt-3">
                <Button size="sm" variant="secondary" onPress={() => setRechargeUser(null)}>
                  取消
                </Button>
                <Button size="sm" variant="primary" isPending={saving} onPress={() => void handleRecharge()}>
                  确认提交
                </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      <Modal isOpen={Boolean(ordersUser)} onOpenChange={(v) => !v && setOrdersUser(null)}>
        <Modal.Backdrop variant="blur">
          <Modal.Container size="lg" placement="center">
            <Modal.Dialog className="max-h-[85vh] overflow-hidden border border-border bg-overlay text-overlay-foreground shadow-overlay">
              <Modal.CloseTrigger />
              <Modal.Header className="border-b border-separator pb-3">
                <Modal.Heading className="text-base font-semibold">用户订单 · {ordersUser?.username}</Modal.Heading>
              </Modal.Header>
              <Modal.Body className="overflow-y-auto py-4 text-xs">
                {loadingOrders ? (
                  <div className="flex justify-center py-8">
                    <Spinner />
                  </div>
                ) : userOrders.length === 0 ? (
                  <div className="py-8 text-center text-muted">暂无订单</div>
                ) : (
                  <div className="divide-y divide-separator">
                    {userOrders.map((o) => (
                      <div key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <div>
                          <div className="font-semibold text-foreground">{o.name || '—'}</div>
                          <div className="text-muted">
                            #{o.id} · {fmtDateTime(o.created_at)} · {o.price_points} 积分
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusPill
                            status={o.status === 'success' ? 'online' : 'warning'}
                            label={o.status === 'success' ? '成功' : '已退款'}
                          />
                          {o.status === 'success' ? (
                            <Button size="sm" variant="secondary" onPress={() => onOpenRefund(o.id)}>
                              退款
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Modal.Body>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </>
  )
}
