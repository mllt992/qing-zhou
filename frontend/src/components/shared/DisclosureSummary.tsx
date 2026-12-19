import type { ComponentPropsWithoutRef } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Keep native details/summary keyboard behavior, with the same icon in every browser. */
export function DisclosureSummary({ className, children, ...props }: ComponentPropsWithoutRef<'summary'>) {
  return (
    <summary {...props} data-slot="disclosure-summary" className={cn('flex cursor-pointer items-center gap-2', className)}>
      <ChevronDown aria-hidden="true" focusable="false" data-slot="disclosure-chevron" className="size-4 shrink-0 text-muted-foreground" />
      {children}
    </summary>
  )
}
