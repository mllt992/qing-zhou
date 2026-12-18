import * as React from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

/** 语义化、键盘友好的统一下拉选择（h-9，与 Input 等高） */
export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, children, ...props }, ref) => (
  <div className="relative inline-flex w-full items-center">
    <select
      ref={ref}
      data-slot="select-trigger"
      className={cn(
        'flex h-9 w-full appearance-none rounded-md border border-input bg-card py-1.5 pr-8 pl-3 text-sm text-foreground transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    >
      {children}
    </select>
    <ChevronDown className="pointer-events-none absolute right-2.5 h-4 w-4 text-muted-foreground" />
  </div>
))
Select.displayName = 'Select'
