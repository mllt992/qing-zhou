import * as React from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

/** 语义化、键盘友好的统一下拉选择（h-9，与 Input 等高） */
export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement> & { containerClassName?: string }
>(({ className, containerClassName, children, ...props }, ref) => (
  <div className={cn("relative inline-flex w-full min-w-0 items-center", containerClassName)}>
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
    <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-2.5 h-4 w-4 text-muted-foreground" />
  </div>
))
Select.displayName = 'Select'
