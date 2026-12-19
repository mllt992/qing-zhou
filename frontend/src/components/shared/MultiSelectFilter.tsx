import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface MultiOption {
  value: string
  label: string
  meta?: string
}

interface MultiSelectFilterProps {
  label: string
  placeholder?: string
  options: MultiOption[]
  selected: string[]
  onChange: (next: string[]) => void
  maxChips?: number
  className?: string
}

/**
 * 轻舟 V8.8.1 运营分析多选筛选器（设计规范 §4）：
 * - 可搜索多选，已选名称回显且可单独移除，超出收成「+N」
 * - 下拉限高可滚，每行留间隔，有勾号、键盘与退出
 */
export function MultiSelectFilter({
  label,
  placeholder = '全部',
  options,
  selected,
  onChange,
  maxChips = 2,
  className,
}: MultiSelectFilterProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const controlRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const panelID = useId()
  const [position, setPosition] = useState<{left: number; width: number; top?: number; bottom?: number; maxHeight: number}>()
  const positionPanel = () => {
    const rect = controlRef.current?.getBoundingClientRect()
    if (!rect) return
    const width = Math.max(0, Math.min(224, window.innerWidth - 20))
    const left = Math.max(10, Math.min(rect.left, window.innerWidth - width - 10))
    const below = Math.max(0, window.innerHeight - rect.bottom - 16)
    const above = Math.max(0, rect.top - 16)
    setPosition(below >= 210 || below >= above
      ? { left, width, top: rect.bottom + 6, maxHeight: below }
      : { left, width, bottom: window.innerHeight - rect.top + 6, maxHeight: above })
  }
  const togglePanel = () => {
    if (!open) { positionPanel(); setQuery('') }
    setOpen(!open)
  }

  useEffect(() => {
    if (!open) return
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node) && !panelRef.current?.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); toggleRef.current?.focus() }
    }
    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', positionPanel)
    window.addEventListener('scroll', positionPanel, true)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', positionPanel)
      window.removeEventListener('scroll', positionPanel, true)
    }
  }, [open])

  const optionMap = useMemo(() => new Map(options.map((o) => [o.value, o])), [options])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || (o.meta && o.meta.toLowerCase().includes(q)),
    )
  }, [options, query])

  const toggle = (val: string) => {
    if (selected.includes(val)) onChange(selected.filter((v) => v !== val))
    else onChange([...selected, val])
  }

  const remove = (val: string) => {
    onChange(selected.filter((v) => v !== val))
  }

  const visibleChips = selected.slice(0, maxChips)
  const overflow = selected.length - visibleChips.length

  return (
    <div ref={rootRef} className={cn('ops88-field ops88-picker relative', className)}>
      <span className="font-medium text-muted-foreground">{label}</span>
      <div ref={controlRef} className="ops88-multi px-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
          {selected.length === 0 ? (
            <button
              type="button"
              onClick={togglePanel}
              className="w-full truncate text-left text-xs text-muted-foreground"
            >
              {placeholder}
            </button>
          ) : (
            <>
              {visibleChips.map((val) => {
                const opt = optionMap.get(val)
                return (
                  <span
                    key={val}
                    className="inline-flex min-w-0 max-w-[96px] items-center gap-0.5 rounded bg-muted px-1 py-0.5 text-[11px] text-foreground"
                  >
                    <span className="truncate">{opt?.label ?? val}</span>
                    <button
                      type="button"
                      onClick={() => remove(val)}
                      aria-label={`移除 ${opt?.label ?? val}`}
                      className="rounded hover:bg-background"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                )
              })}
              {overflow > 0 && (
                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                  +{overflow}
                </span>
              )}
            </>
          )}
        </div>
        <button
          type="button"
          onClick={togglePanel}
          ref={toggleRef}
          aria-expanded={open}
          aria-controls={open ? panelID : undefined}
          aria-label={`展开${label}选项`}
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted"
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
      </div>

      {open && position && createPortal(
        <div id={panelID} ref={panelRef} style={position} className="fixed z-50 flex min-h-0 flex-col overflow-auto rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-lg">
          <div className="mb-1.5 flex items-center gap-1.5 rounded-md border border-input bg-card px-2">
            <Search className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`搜索${label}…`}
              aria-label={`搜索${label}`}
              className="h-7 w-full bg-transparent text-xs outline-none"
              autoFocus
            />
          </div>
          <div className="ops88-options min-h-0 flex-1 py-0.5">
            {filtered.length === 0 ? (
              <p className="px-2 py-3 text-center text-xs text-muted-foreground">无匹配项</p>
            ) : (
              filtered.map((opt) => {
                const isSelected = selected.includes(opt.value)
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => toggle(opt.value)}
                    aria-pressed={isSelected}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent',
                      isSelected && 'bg-accent/70 font-medium',
                    )}
                  >
                    <span className="min-w-0 truncate">
                      {opt.label}
                      {opt.meta && (
                        <span className="ml-1.5 text-[11px] text-muted-foreground">{opt.meta}</span>
                      )}
                    </span>
                    {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                  </button>
                )
              })
            )}
          </div>
          {selected.length > 0 && (
            <div className="mt-1.5 flex justify-between border-t border-border pt-1.5">
              <button
                type="button"
                onClick={() => onChange([])}
                className="text-[11px] text-muted-foreground hover:text-foreground"
              >
                清空已选 ({selected.length})
              </button>
              <button
                type="button"
                onClick={() => { setOpen(false); toggleRef.current?.focus() }}
                className="text-[11px] font-medium text-primary"
              >
                完成
              </button>
            </div>
          )}
        </div>, document.body
      )}
    </div>
  )
}
