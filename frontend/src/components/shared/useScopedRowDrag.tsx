import { useRef } from 'react'
import { GripVertical } from 'lucide-react'

export function useScopedRowDrag<T extends string | number>(onMove: (from: T, to: T, scope: string) => void) {
  const source = useRef<{ id: T; scope: string } | null>(null)
  const grip = (id: T, scope: string, disabled: boolean) => disabled ? null : (
    <span title="拖动排序；也可使用上移、下移按钮" aria-hidden="true"
      className="hidden shrink-0 cursor-grab p-1 text-muted-foreground [@media(pointer:fine)]:inline-flex active:cursor-grabbing"
      data-sort-handle draggable
      onDragStart={e => {
        source.current = { id, scope }
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', String(id))
      }}
      onDragEnd={() => { source.current = null }}>
      <GripVertical className="size-4" />
    </span>
  )
  const target = (id: T, scope: string, disabled: boolean) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!disabled && source.current?.scope === scope && source.current.id !== id) {
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
      }
    },
    onDrop: (e: React.DragEvent) => {
      const origin = source.current
      source.current = null
      if (disabled || !origin || origin.scope !== scope || origin.id === id) return
      e.preventDefault()
      onMove(origin.id, id, scope)
    },
  })
  return { grip, target }
}
