import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, CheckCircle2, Circle, RefreshCw, ShieldCheck } from 'lucide-react'
import { apiGet, apiPost } from '@/api'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { fmtDateTime } from '@/utils/format'
import { LoadingState } from '@/components/shared/EmptyState'

interface CheckStep { id: string; title: string; detail: string; path?: string; done: boolean; optional?: boolean; severity?: string }
interface Onboarding { complete: boolean; checked_at: number; steps: CheckStep[] }
interface ConfigCheck { ok: boolean; stage?: string; output?: string; warnings?: string[] }
const safePaths = new Set(['/admin/settings','/admin/servers','/admin/singbox','/admin/packages','/admin/certs','/admin/content','/admin/codes'])

export function AdminSetup() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const toast = useToast()

  const from = searchParams.get('from')
  const backInfo =
    from === 'servers'
      ? { label: '返回服务器', to: '/admin/servers' }
      : from === 'singbox'
        ? { label: '返回入站配置', to: '/admin/singbox' }
        : null

  const [onboarding, setOnboarding] = useState<Onboarding | null>(null)
  const [sbCheck, setSbCheck] = useState<ConfigCheck | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [applying, setApplying] = useState(false)

  const load = async () => {
    setLoading(true)
    setError('')
    const [obRes, chkRes] = await Promise.allSettled([
      apiGet<Onboarding>('/api/admin/onboarding'),
      apiGet<ConfigCheck>('/api/admin/sb/check'),
    ])
    setOnboarding(obRes.status === 'fulfilled' && Array.isArray(obRes.value?.steps) ? obRes.value : null)
    setSbCheck(chkRes.status === 'fulfilled' && typeof chkRes.value?.ok === 'boolean' ? chkRes.value : null)
    if (obRes.status === 'rejected' || chkRes.status === 'rejected') setError('部分配置检查未能完成，请重新检查。')
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [])

  if (loading && !onboarding && !sbCheck) return <LoadingState text="正在检查站点部署状态…" />

  const steps = onboarding?.steps ?? []

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {backInfo && (
            <button
              type="button"
              onClick={() => navigate(backInfo.to)}
              className="mb-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {backInfo.label}
            </button>
          )}
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">配置向导</h1>
          <p className="text-xs text-muted-foreground">按顺序完成站点初始化检查、入站校验与配置下发</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-3.5 w-3.5" /> 重新检查
          </Button>
          <Button
            size="sm"
            disabled={loading || applying || !onboarding || !sbCheck?.ok}
            onClick={() => setConfirm(true)}
          >
            <ShieldCheck className="h-3.5 w-3.5" /> 立即下发配置
          </Button>
        </div>
      </div>

      {error && <p role="alert" className="text-xs text-[var(--status-danger)]">{error}</p>}
      {onboarding?.checked_at ? <p className="text-xs text-muted-foreground">{onboarding.complete ? '必选检查均已通过' : '还有必选检查待完成'} · {fmtDateTime(onboarding.checked_at)}</p> : null}
      <Card className="divide-y divide-border">
        {steps.map((step) => (
          <div
            key={step.id}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
          >
            <div className="flex min-w-0 items-start gap-3">
              {step.done ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-ok)]" />
              ) : (
                <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              )}
              <div>
                <div className="flex items-center gap-2 text-sm font-medium">
                  <span>{step.title}</span>
                  <Badge variant={step.done ? 'ok' : 'default'}>
                    {step.done ? '已就绪' : step.optional ? '可选' : '待完成'}
                  </Badge>
                </div>
                {step.detail && <p className="mt-0.5 text-xs text-muted-foreground">{step.detail}</p>}
              </div>
            </div>
            {step.path && safePaths.has(step.path) && (
              <Button variant="outline" size="sm" onClick={() => navigate(step.path!)}>
                前往配置 <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        ))}
      </Card>

      {sbCheck && (
        <Card className="p-4 text-xs space-y-2">
          <div className="font-semibold text-sm">sing-box 配置自检结果</div>
          <pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs">
            {sbCheck.output || (sbCheck.ok ? '当前配置检查通过' : '当前配置未通过校验')}
          </pre>
          {sbCheck.warnings?.length ? <ul className="list-disc pl-4">{sbCheck.warnings.map(msg => <li key={msg}>{msg}</li>)}</ul> : null}
        </Card>
      )}
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} loading={applying} title="确认重建并下发当前配置？" description="该操作会更新节点上的实际配置，可能短暂影响连接。" confirmText="确认下发" onConfirm={async () => {
        if (!sbCheck?.ok || applying) return
        setApplying(true)
        try {
          await apiPost('/api/admin/rebuild')
          toast.success('已触发配置重建与下发')
          setConfirm(false)
          load()
        } catch (e: any) { toast.error(e?.message || '下发失败') }
        finally { setApplying(false) }
      }} />
    </div>
  )
}
