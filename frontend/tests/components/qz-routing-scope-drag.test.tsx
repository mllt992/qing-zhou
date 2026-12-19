import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useScopedRowDrag } from '@/components/shared/useScopedRowDrag'

it('accepts only same-scope current drops and ignores busy rows and untrusted external drops', () => {
  const move = vi.fn()
  function Fixture({ busy = false }: { busy?: boolean }) {
    const drag = useScopedRowDrag<number>(move)
    return <>{([[1,'locked'],[2,'locked'],[3,'optional']] as const).map(([id,scope]) =>
      <div key={id} data-testid={id} {...drag.target(id,scope,busy)}>{drag.grip(id,scope,busy)}</div>
    )}</>
  }
  const { rerender } = render(<Fixture />)
  const src = screen.getByTestId('1')
  expect(within(src).getByTitle(/拖动排序/)).toHaveAttribute('draggable','true')
  const start = () => fireEvent.dragStart(within(src).getByTitle(/拖动排序/), { dataTransfer:{setData:vi.fn()} })
  fireEvent.drop(screen.getByTestId('2'))
  start(); fireEvent.drop(screen.getByTestId('3'))
  expect(move).not.toHaveBeenCalled()
  start(); fireEvent.drop(screen.getByTestId('2'))
  expect(move).toHaveBeenCalledExactlyOnceWith(1,2,'locked')
  start(); rerender(<Fixture busy />)
  fireEvent.drop(screen.getByTestId('2'))
  expect(move).toHaveBeenCalledTimes(1)
})
