import { Input } from '@/components/ui/input'

export type Rate = { upload_mbps: number; download_mbps: number }
export type RateDraft = { up: string; down: string }

export function rateDraft(r?: Partial<Rate>): RateDraft {
  return { up: String(r?.upload_mbps ?? 0), down: String(r?.download_mbps ?? 0) }
}

export function rateSummary(r?: Partial<Rate>) {
  const show = (n?: number) => n ? n.toLocaleString() + ' Mbps' : '不限速'
  return !r?.upload_mbps && !r?.download_mbps ? '不限速' : '下载 ' + show(r.download_mbps) + '，上传 ' + show(r.upload_mbps)
}

export function parseRate(draft: RateDraft, admin?: Rate): Rate | null {
  const valid = (v: string, max?: number) => /^\d+$/.test(v) && Number(v) <= (max || 1000000)
  return valid(draft.up, admin?.upload_mbps) && valid(draft.down, admin?.download_mbps)
    ? { upload_mbps: Number(draft.up), download_mbps: Number(draft.down) } : null
}

export function RateFields({ value, onChange, admin }: {
  value: RateDraft
  onChange: (draft: RateDraft) => void
  admin?: Rate
}) {
  return <fieldset className="min-w-0 space-y-2 rounded-md border border-border p-3 text-xs">
    <legend className="px-1 font-medium">{admin ? '个人限速' : '套餐限速'}</legend>
    {admin && <p>管理员上限为{rateSummary(admin)}</p>}
    <div className="grid min-w-0 gap-2 sm:grid-cols-2">
      <label className="grid min-w-0 gap-1">下载限速（Mbps）
        <Input type="number" inputMode="numeric" min={0} max={admin?.download_mbps || 1000000} step={1} value={value.down} onChange={e => onChange({ ...value, down: e.target.value })} />
      </label>
      <label className="grid min-w-0 gap-1">上传限速（Mbps）
        <Input type="number" inputMode="numeric" min={0} max={admin?.upload_mbps || 1000000} step={1} value={value.up} onChange={e => onChange({ ...value, up: e.target.value })} />
      </label>
    </div>
    <p className="leading-relaxed text-muted-foreground">{admin ? '填 0 跟随管理员上限，个人限速只能调低。' : '填 0 不限速。调整后也适用于已购买的用户。'}每台自建入口服务器分别限速，同一套餐的连接共享上限。第三方直连节点不受此设置限制。</p>
  </fieldset>
}
