import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface PaginationProps {
  page: number
  pageSize: number
  total: number
  onPageChange: (page: number) => void
  onPageSizeChange?: (size: number) => void
  pageSizeOptions?: number[]
  className?: string
  hasNextPage?: boolean
  countLabel?: string
}

/**
 * 轻舟 V8.8.1 通用分页组件（复用原型 .qz88-page 样式）
 */
export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50, 100],
  className,
  hasNextPage,
  countLabel,
}: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const safePage = Math.min(Math.max(1, page), totalPages)
  const canPrev = safePage > 1
  const canNext = hasNextPage ?? safePage < totalPages

  return (
    <nav aria-label="分页导航" className={cn('qz88-page', className)}>
      {onPageSizeChange && (
        <div className="qz88-page-size">
          <span>每页</span>
          <select
            aria-label="每页条数"
            value={pageSize}
            onChange={(e) => {
              onPageSizeChange(Number(e.target.value))
              onPageChange(1)
            }}
            data-slot="select-trigger"
            className="h-[34px] w-16 rounded-md border border-input bg-card px-2 text-xs text-foreground tabular-nums"
          >
            {pageSizeOptions.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="qz88-page-navigation">
        <span className="qz88-page-count">
          {countLabel ?? `第 ${safePage} / ${totalPages} 页 · 共 ${total} 条`}
        </span>
        <Button
          variant="outline"
          size="icon"
          disabled={!canPrev}
          onClick={() => onPageChange(safePage - 1)}
          aria-label="上一页"
          title="上一页"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button
          variant="outline"
          size="icon"
          disabled={!canNext}
          onClick={() => onPageChange(safePage + 1)}
          aria-label="下一页"
          title="下一页"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </nav>
  )
}
