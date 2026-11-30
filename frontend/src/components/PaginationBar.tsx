/**
 * [INPUT]: depends on Button from @heroui/react and ChevronLeft/ChevronRight from lucide-react
 * [OUTPUT]: exports PaginationBar shared table and card list pager
 * [POS]: reusable ReUI pagination bar replacing Naive UI n-pagination across user and admin views
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { Button } from '@heroui/react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

export interface PaginationBarProps {
  total: number
  page: number
  pageSize: number
  pageSizes?: number[]
  unit?: string
  onPageChange: (page: number) => void
  onPageSizeChange?: (size: number) => void
  className?: string
}

export function PaginationBar({
  total,
  page,
  pageSize,
  pageSizes,
  unit = '条',
  onPageChange,
  onPageSizeChange,
  className = '',
}: PaginationBarProps) {
  if (total <= 0) return null
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const safePage = Math.min(Math.max(1, page), totalPages)
  const start = (safePage - 1) * pageSize + 1
  const end = Math.min(total, safePage * pageSize)

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-2.5 text-xs text-muted shadow-surface ${className}`}
    >
      <span className="tabular-nums">
        显示第 <strong className="font-semibold text-foreground">{start}–{end}</strong> {unit}，共{' '}
        <strong className="font-semibold text-foreground">{total}</strong> {unit}
      </span>

      <div className="flex flex-wrap items-center gap-2">
        {pageSizes && pageSizes.length > 1 && onPageSizeChange ? (
          <select
            aria-label="每页数量"
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="h-7 rounded-lg border border-field-border bg-field-background px-2 text-xs text-field-foreground outline-none focus:border-accent"
          >
            {pageSizes.map((s) => (
              <option key={s} value={s}>
                {s} / 页
              </option>
            ))}
          </select>
        ) : null}

        <div className="flex items-center gap-1">
          <Button
            isIconOnly
            size="sm"
            variant="outline"
            className="h-7 w-7 min-w-7"
            isDisabled={safePage <= 1}
            aria-label="上一页"
            onPress={() => onPageChange(safePage - 1)}
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <span className="px-2 text-xs font-medium text-foreground tabular-nums">
            {safePage} / {totalPages}
          </span>
          <Button
            isIconOnly
            size="sm"
            variant="outline"
            className="h-7 w-7 min-w-7"
            isDisabled={safePage >= totalPages}
            aria-label="下一页"
            onPress={() => onPageChange(safePage + 1)}
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </div>
  )
}
