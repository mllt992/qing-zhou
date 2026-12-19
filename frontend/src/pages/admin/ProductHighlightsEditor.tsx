import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2 } from 'lucide-react'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export type HighlightRow = { id: number; text: string }
const ADD_LIMIT = 8
type Drag = { source: number; pointerId: number; target: number }

function move(rows: HighlightRow[], source: number, target: number) {
  const from = rows.findIndex(row => row.id === source)
  const to = rows.findIndex(row => row.id === target)
  if (from < 0 || to < 0 || from === to) return rows
  const next = [...rows]
  const [row] = next.splice(from, 1)
  next.splice(to, 0, row)
  return next
}

export function ProductHighlightsEditor({ rows, onChange, createRow, disabled }: {
  rows: HighlightRow[]
  onChange: (rows: HighlightRow[]) => void
  createRow: () => HighlightRow
  disabled: boolean
}) {
  const section = useRef<HTMLFieldSetElement>(null)
  const inputRefs = useRef(new Map<number, HTMLInputElement>())
  const addRef = useRef<HTMLButtonElement>(null)
  const pendingFocus = useRef<number | 'add' | null>(null)
  const drag = useRef<Drag | null>(null)
  const [dropTarget, setDropTarget] = useState<number | null>(null)
  const [removing, setRemoving] = useState<HighlightRow | null>(null)
  const [announcement, setAnnouncement] = useState('')

  useEffect(() => {
    const next = pendingFocus.current
    if (next === null) return
    pendingFocus.current = null
    if (next === 'add') addRef.current?.focus()
    else inputRefs.current.get(next)?.focus()
  }, [rows])

  function reorder(source: number, target: number) {
    const next = move(rows, source, target)
    if (next !== rows) {
      onChange(next)
      setAnnouncement(`已移动到第 ${next.findIndex(row => row.id === source) + 1} 项`)
    }
  }

  function targetAt(event: PointerEvent<HTMLButtonElement>) {
    const el = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-highlight-row]')
    return el && section.current?.contains(el) && el.dataset.highlightRow ? Number(el.dataset.highlightRow) : null
  }

  function endDrag(event: PointerEvent<HTMLButtonElement>, dropped: boolean) {
    const state = drag.current
    if (!state || state.pointerId !== event.pointerId) return
    drag.current = null
    setDropTarget(null)
    if (dropped && !disabled) {
      const target = targetAt(event)
      if (target !== null) reorder(state.source, target)
    }
  }

  return <fieldset ref={section} className="min-w-0 space-y-2" disabled={disabled}>
    <legend className="text-sm font-medium">商品特点</legend>
    <p className="text-xs text-muted-foreground">每项单独编辑，拖动手柄可排序。</p>
    {rows.length > 0 ? <ol className="space-y-2" aria-label="商品特点列表">
      {rows.map((row, index) => <li key={row.id} data-highlight-row={row.id} className={`flex min-w-0 items-center gap-1.5 rounded-md ${dropTarget === row.id ? 'ring-2 ring-ring ring-offset-1' : ''}`}>
        <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0 touch-none cursor-grab active:cursor-grabbing"
          aria-label={`拖动特点 ${index + 1}`} title="拖动排序" disabled={rows.length < 2}
          onPointerDown={event => {
            if (event.button !== 0 || disabled || rows.length < 2) return
            event.currentTarget.setPointerCapture(event.pointerId)
            drag.current = { source: row.id, pointerId: event.pointerId, target: row.id }
            setDropTarget(row.id)
          }}
          onPointerMove={event => {
            const state = drag.current
            const target = state?.pointerId === event.pointerId ? targetAt(event) : null
            if (state && target !== null && target !== state.target) {
              state.target = target; setDropTarget(target)
            }
          }}
          onPointerUp={event => endDrag(event, true)}
          onPointerCancel={event => endDrag(event, false)}
          onLostPointerCapture={event => endDrag(event, false)}>
          <GripVertical aria-hidden="true" />
        </Button>
        <Input ref={el => { if (el) inputRefs.current.set(row.id, el); else inputRefs.current.delete(row.id) }}
          className="min-w-0 flex-1" aria-label={`特点 ${index + 1}`} placeholder="输入商品特点"
          value={row.text} onChange={e => onChange(rows.map(item => item.id === row.id ? { ...item, text: e.target.value } : item))} />
        <div className="flex shrink-0 items-center gap-1">
          <Button type="button" variant="ghost" size="icon" className="size-9" title="上移一项" aria-label={`上移特点 ${index + 1}`} disabled={index === 0} onClick={() => reorder(row.id, rows[index - 1].id)}><ArrowUp aria-hidden="true" /></Button>
          <Button type="button" variant="ghost" size="icon" className="size-9" title="下移一项" aria-label={`下移特点 ${index + 1}`} disabled={index === rows.length - 1} onClick={() => reorder(row.id, rows[index + 1].id)}><ArrowDown aria-hidden="true" /></Button>
          <Button type="button" variant="ghost" size="icon" className="size-9 text-destructive" title="删除特点" aria-label={`删除特点 ${index + 1}`} onClick={() => setRemoving(row)}><Trash2 aria-hidden="true" /></Button>
        </div>
      </li>)}
    </ol> : <p className="text-sm text-muted-foreground">还没有添加特点。</p>}
    <Button ref={addRef} type="button" variant="outline" disabled={rows.length >= ADD_LIMIT} onClick={() => {
      const row = createRow()
      pendingFocus.current = row.id
      onChange([...rows, row])
    }}><Plus aria-hidden="true" /> 添加特点</Button>
    {rows.length >= ADD_LIMIT && <p className="text-xs text-muted-foreground">已达到 8 项添加上限。已保存的特点不会被截断。</p>}
    <span className="sr-only" aria-live="polite">{announcement}</span>
    <ConfirmDialog open={removing !== null} onOpenChange={open => { if (!open) setRemoving(null) }}
      title="删除这条商品特点？" description={removing?.text.trim() ? `「${removing.text.trim()}」将在保存商品后移除。` : '这条空特点将从当前编辑草稿移除。'}
      confirmText="删除" destructive onConfirm={() => {
        if (!removing) return
        const index = rows.findIndex(row => row.id === removing.id)
        pendingFocus.current = rows[index + 1]?.id ?? rows[index - 1]?.id ?? 'add'
        onChange(rows.filter(row => row.id !== removing.id))
        setRemoving(null)
      }} />
  </fieldset>
}
