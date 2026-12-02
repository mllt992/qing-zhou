/**
 * [INPUT]: depends on react, Button from @heroui/react, SectionCard, appToast, apiGet/apiPost, and useAuthStore
 * [OUTPUT]: exports PointRedeemCard component for redeeming QZ- point vouchers
 * [POS]: shared voucher redemption block used in UserShopView and UserPointsView
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useEffect, useRef, useState } from 'react'
import { Button } from '@heroui/react'
import { Ticket } from 'lucide-react'
import { apiGet, apiPost } from '@/api/client'
import { useAuthStore, type User } from '@/stores/auth'
import { SectionCard } from './ui/ReuiBlocks'
import { appToast } from './ui/ToastProvider'

export interface PointRedeemCardProps {
  onRedeemed?: () => void
  className?: string
}

export function PointRedeemCard({ onRedeemed, className = '' }: PointRedeemCardProps) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const activeRef = useRef(true)

  useEffect(() => {
    activeRef.current = true
    return () => {
      activeRef.current = false
    }
  }, [])

  async function handleRedeem(e: React.FormEvent) {
    e.preventDefault()
    const auth = useAuthStore.getState()
    const trimmed = code.trim()
    if (busy || !trimmed || !auth.user || !activeRef.current) return

    const userID = auth.user.id
    const token = auth.token
    const stillCurrent = () => {
      const cur = useAuthStore.getState()
      return activeRef.current && cur.user?.id === userID && cur.token === token
    }

    setBusy(true)
    setError('')
    setSuccess('')
    try {
      const result = await apiPost<{ balance: number; points: number }>('/api/user/points/redeem', {
        code: trimmed,
      })
      if (!stillCurrent()) return
      useAuthStore.setState((s) => (s.user ? { user: { ...s.user, points: result.balance } } : s))
      setCode('')
      const msg = `已到账 ${result.points} 积分，当前余额 ${result.balance}`
      setSuccess(msg)
      appToast.success(msg)
      onRedeemed?.()
    } catch (err: unknown) {
      if (!stillCurrent()) return
      setError(err instanceof Error ? err.message : '兑换失败，请稍后重试或联系管理员')
      // Response may have dropped after commit; refresh user snapshot without retrying write
      try {
        const refreshed = await apiGet<User>('/api/auth/me')
        if (stillCurrent() && refreshed?.id === userID) {
          useAuthStore.setState({ user: refreshed })
        }
      } catch {
        // Keep the redemption error visible
      }
    } finally {
      if (activeRef.current) setBusy(false)
    }
  }

  return (
    <SectionCard
      title={
        <span className="inline-flex items-center gap-2">
          <Ticket className="h-4 w-4 text-accent" />
          兑换积分
        </span>
      }
      subtitle="一次有效，到账记录可在积分明细查看"
      className={className}
    >
      <form onSubmit={handleRedeem} className="flex flex-wrap items-center gap-2.5">
        <input
          type="text"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          disabled={busy}
          maxLength={128}
          autoComplete="off"
          aria-label="积分兑换码"
          placeholder="粘贴 QZ- 开头的积分兑换码"
          className="h-9 min-w-[240px] flex-1 rounded-xl border border-field-border bg-field-background px-3 font-mono text-xs text-field-foreground placeholder:text-muted outline-none focus:border-accent"
        />
        <Button type="submit" size="sm" variant="primary" isPending={busy} isDisabled={busy || !code.trim()}>
          {busy ? '兑换中...' : '兑换'}
        </Button>
      </form>
      {error ? (
        <p role="alert" className="mt-2 text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
      {success ? (
        <p role="status" className="mt-2 text-xs font-medium text-success">
          {success}
        </p>
      ) : null}
      <p className="mt-2 text-[11px] text-muted">没有兑换码或无法使用？请联系管理员。</p>
    </SectionCard>
  )
}
