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
}

/**
 * 轻舟 V8.8.1 通用分页组件（设计规范 §3）：
 * - 桌面靠右，窄屏按组换行
 * - 「每页」下拉框约 64px，只留数字与箭头空间
 * - 页码/总数与前后按钮中心线垂直居中
 * - 仅一页时正确禁用前后按钮
 */
export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50, 100],
  className,
}: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const safePage = Math.min(Math.max(1, page), totalPages)
  const canPrev = safePage > 1
  const canNext = safePage < totalPages

  return (
    <nav
      aria-label="分页导航"
      className={cn(
        'mt-3 flex flex-wrap items-center justify-end gap-2 text-xs text-muted-foreground',
        className,
      )}
    >
      {onPageSizeChange && (
        <div className="flex shrink-0 items-center gap-1.5">
          <span>每页</span>
          <select
            aria-label="每页条数"
            value={pageSize}
            onChange={(e) => {
              const next = Number(e.target.value)
              onPageSizeChange(next)
              onPageChange(1)
            }}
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

      <div className="flex shrink-0 items-center gap-1.5">
        <span className="inline-flex min-h-[34px] items-center whitespace-nowrap px-1 tabular-nums">
          第 {safePage} / {totalPages} 页 · 共 {total} 条
        </span>
        <Button
          variant="outline"
          size="icon"
          className="h-[34px] w-[34px]"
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
          className="h-[34px] w-[34px]"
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
