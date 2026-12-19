import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export function NodePathDialog({ name, hops, description, returnLabel, warning, onClose, returnFocus }: {
  name?: string
  hops: string[]
  description: string
  returnLabel: string
  warning?: string
  onClose: () => void
  returnFocus?: () => HTMLElement | null
}) {
  return <Dialog open={name !== undefined} onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="max-w-lg" onCloseAutoFocus={event => {
      const trigger = returnFocus?.()
      if (trigger?.isConnected) { event.preventDefault(); trigger.focus({ preventScroll: true }) }
    }}>
      <DialogHeader>
        <DialogTitle>{name} · 链路方向</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <ol aria-label={name ? `${name} 链路方向` : '链路顺序'} className="flex flex-wrap items-center gap-2">
        {hops.map((hop, i) => <li key={i} className="inline-flex min-w-0 items-center gap-2">
          {i > 0 && <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
          <div className="min-w-0 [overflow-wrap:anywhere] rounded-md bg-muted px-3 py-2 text-sm">{hop}</div>
        </li>)}
      </ol>
      {warning && <p className="text-sm text-[var(--status-warn)]">{warning}</p>}
      <DialogFooter><Button variant="outline" onClick={onClose}>{returnLabel}</Button></DialogFooter>
    </DialogContent>
  </Dialog>
}
