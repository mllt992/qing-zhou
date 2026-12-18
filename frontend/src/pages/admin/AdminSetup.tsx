import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, CheckCircle2, Circle, RefreshCw, ShieldCheck } from 'lucide-react'
import { apiGet, apiPost } from '@/api'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { LoadingState } from '@/components/shared/EmptyState'

interface CheckStep {
  key: string
  title: string
  done: boolean
  hint?: string
  to?: string
}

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

  const [onboarding, setOnboarding] = useState<any>(null)
  const [sbCheck, setSbCheck] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  const load = async () => {
    setLoading(true)
    const [obRes, chkRes] = await Promise.allSettled([
      apiGet<any>('/api/admin/onboarding'),
      apiGet<any>('/api/admin/sb/check'),
    ])
    if (obRes.status === 'fulfilled') setOnboarding(obRes.value)
    if (chkRes.status === 'fulfilled') setSbCheck(chkRes.value)
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [])

  if (loading && !onboarding && !sbCheck) return <LoadingState text="正在检查站点部署状态…" />

  const steps: CheckStep[] = [
    {
      key: 'servers',
      title: '1. 添加并验证节点服务器',
      done: Boolean(onboarding?.has_servers || onboarding?.servers_count > 0),
      hint: '配置本机或远程服务器 SSH 连接与 sing-box 内核',
      to: '/admin/servers',
    },
    {
      key: 'certs',
      title: '2. 准备 TLS 证书或 Reality 密钥',
      done: Boolean(onboarding?.has_tls || onboarding?.has_certs),
      hint: '在证书中心签发 ACME 证书或在入站配置中生成 Reality 密钥对',
      to: '/admin/certs',
    },
    {
      key: 'inbounds',
      title: '3. 创建并启用入站代理',
      done: Boolean(onboarding?.has_inbounds || onboarding?.inbounds_count > 0),
      hint: '配置 VLESS / Hysteria2 / Trojan 等入站并完成下发',
      to: '/admin/singbox',
    },
    {
      key: 'packages',
      title: '4. 上架商品套餐',
      done: Boolean(onboarding?.has_packages || onboarding?.packages_count > 0),
      hint: '在商品管理创建订阅套餐或流量包供用户兑换开通',
      to: '/admin/packages',
    },
    {
      key: 'settings',
      title: '5. 检查站点名称、访问地址与邮件配置',
      done: Boolean(onboarding?.site_configured),
      hint: '完善品牌名称、外部访问 URL 与 SMTP 发信（可选）',
      to: '/admin/settings',
    },
  ]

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
            onClick={async () => {
              try {
                await apiPost('/api/admin/rebuild')
                toast.success('已触发配置重建与下发')
              } catch (e: any) {
                toast.error(e?.message || '下发失败')
              }
            }}
          >
            <ShieldCheck className="h-3.5 w-3.5" /> 立即下发配置
          </Button>
        </div>
      </div>

      <Card className="divide-y divide-border">
        {steps.map((step) => (
          <div
            key={step.key}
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
                    {step.done ? '已就绪' : '待完成'}
                  </Badge>
                </div>
                {step.hint && <p className="mt-0.5 text-xs text-muted-foreground">{step.hint}</p>}
              </div>
            </div>
            {step.to && (
              <Button variant="outline" size="sm" onClick={() => navigate(step.to!)}>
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
            {typeof sbCheck === 'string' ? sbCheck : JSON.stringify(sbCheck, null, 2)}
          </pre>
        </Card>
      )}
    </div>
  )
}
