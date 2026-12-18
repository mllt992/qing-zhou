import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const badgeVariants = cva(
  'inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium leading-4',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-muted text-foreground',
        outline: 'border-border bg-card text-foreground',
        ok: 'border-emerald-600/25 bg-emerald-500/10 text-[var(--status-ok)]',
        warn: 'border-amber-600/25 bg-amber-500/10 text-[var(--status-warn)]',
        danger: 'border-rose-600/25 bg-rose-500/10 text-[var(--status-danger)]',
        info: 'border-sky-600/25 bg-sky-500/10 text-sky-700 dark:text-sky-300',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant, className }))} {...props} />
}
