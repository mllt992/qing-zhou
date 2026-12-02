/**
 * [INPUT]: depends on react, react-router-dom, Button from @heroui/react, SectionCard, apiGet, useAuthStore
 * [OUTPUT]: exports AdminOnboardingCard deployment checklist widget
 * [POS]: live onboarding status widget surfaced inside AdminSettingsView onboarding section
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@heroui/react'
import { ArrowRight, CheckCircle2, RefreshCw } from 'lucide-react'
import { apiGet } from '@/api/client'
import { SectionCard } from '@/components/ui/ReuiBlocks'
import { useAuthStore } from '@/stores/auth'

interface OnboardingStep {
  id: string
  title: string
  detail: string
  path: string
  done: boolean
  optional: boolean
  severity: 'success' | 'warning' | 'error'
}

interface OnboardingChecklist {
  complete: boolean
  steps: OnboardingStep[]
  checked_at: number
}

export function AdminOnboardingCard() {
  const navigate = useNavigate()
  const isAdmin = useAuthStore((s) => s.user?.is_admin)
  const [state, setState] = useState<OnboardingChecklist | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(async () => {
    if (!isAdmin) return
    setLoading(true)
    try {
      const result = await apiGet<OnboardingChecklist>('/api/admin/onboarding')
      setState(result)
      setError('')
    } catch {
      setError('暂时无法读取部署状态，请稍后刷新；其他功能可以正常使用。')
    } finally {
      setLoading(false)
    }
  }, [isAdmin])

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        void refresh()
      }
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [refresh])

  return (
    <SectionCard
      title="部署检查清单"
      subtitle="可选引导，不会阻断操作"
      extra={
        <Button size="sm" variant="outline" isPending={loading} onPress={() => void refresh()}>
          <RefreshCw className="h-3.5 w-3.5" />
          刷新
        </Button>
      }
    >
      <p className="mb-3 text-xs leading-relaxed text-muted">
        状态来自现有配置和最近检测；前往「服务器管理」页面可主动重新检测或安装 sing-box 内核。
      </p>

      {error ? (
        <div className="mb-3 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
          {error}
        </div>
      ) : null}

      {state?.complete ? (
        <div className="mb-3 flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 px-3 py-2 text-xs font-medium text-success">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          关键步骤已完成，可随时在此检查最新部署状态。
        </div>
      ) : null}

      {state?.steps?.length ? (
        <ol className="space-y-3">
          {state.steps.map((step, idx) => {
            const badgeCls =
              step.severity === 'success'
                ? 'bg-success/15 text-success'
                : step.severity === 'error'
                  ? 'bg-danger/15 text-danger'
                  : 'bg-warning/18 text-warning'
            return (
              <li
                key={step.id}
                className="flex flex-col gap-2 rounded-2xl border border-border bg-surface-secondary/50 p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono text-muted">#{idx + 1}</span>
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${badgeCls}`}>
                      {step.done ? '已完成' : step.optional ? '可选' : '待完成'}
                    </span>
                    <strong className="text-sm font-semibold text-foreground">{step.title}</strong>
                  </div>
                  <p className={`text-xs leading-relaxed ${step.severity === 'error' ? 'text-danger' : 'text-muted'}`}>
                    {step.detail}
                  </p>
                </div>
                <Button size="sm" variant="secondary" className="shrink-0" onPress={() => navigate(step.path)}>
                  {step.id === 'metering' && !step.done ? '去检测 / 安装' : '去配置'}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </li>
            )
          })}
        </ol>
      ) : null}
    </SectionCard>
  )
}
