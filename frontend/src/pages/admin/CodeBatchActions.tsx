import { useState } from 'react'
import { Ban, Download, Layers } from 'lucide-react'
import { apiDownload, apiPost } from '@/api'
import { useToast } from '@/contexts/ToastContext'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

interface BatchProps {
  kind: 'point' | 'reg'
  id: number
  onDisabled: () => void
}

export function BatchActions({ kind, id, onDisabled }: BatchProps) {
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const label = kind === 'point' ? '积分兑换码' : '注册码'
  const path = `/api/admin/code-batches/${kind}/${id}`

  const download = async () => {
    setBusy(true)
    try {
      await apiDownload(`${path}/export`, `${kind}-codes-${id}.csv`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '批次导出失败')
    } finally {
      setBusy(false)
    }
  }

  const disable = async () => {
    if (!confirm || busy) return
    setBusy(true)
    try {
      const res = await apiPost<{ disabled: number }>(`${path}/disable`, { confirm: true })
      if (!Number.isSafeInteger(res?.disabled)) throw new Error('未确认停用数量，请刷新核对')
      toast.success(`批次 #${id} 实际停用 ${res.disabled} 条${label}`)
      setOpen(false)
      onDisabled()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '批次停用失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-1">
      <Dialog open={open} onOpenChange={value => {
        if (busy) return
        setConfirm(false)
        setOpen(value)
      }}>
        <DialogTrigger asChild>
          <Button variant="outline" size="sm" aria-label={`管理${label}批次 #${id}`}>
            <Layers size={14} />批次 #{id}
          </Button>
        </DialogTrigger>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{confirm && '确认停用'}{label}批次 #{id}</DialogTitle>
            <DialogDescription>
              操作范围包括本批次所有页面的记录，不受搜索和状态筛选影响。
              {confirm
                ? kind === 'point'
                  ? '仅停用未核销且未过期的兑换码。已到账积分不变，停用后无法恢复。'
                  : '停用仍可注册的码，剩余次数将无法使用。已注册用户及其用户组不受影响。'
                : kind === 'point'
                  ? '导出文件仅含兑换码摘要。完整码仅能在签发时导出。'
                  : '导出文件含完整注册码，请妥善保管。'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            {confirm ? <>
              <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>取消</Button>
              <Button variant="destructive" disabled={busy} onClick={disable}>
                <Ban size={16} />确认停用此批次
              </Button>
            </> : <>
              <Button variant="outline" disabled={busy} onClick={download}>
                <Download size={16} />{kind === 'point' ? '导出摘要 CSV' : '导出注册码 CSV'}
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => setConfirm(true)}>
                <Ban size={16} />停用此批次
              </Button>
            </>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
