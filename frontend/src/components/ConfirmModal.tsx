/**
 * [INPUT]: depends on react and Button, Modal from @heroui/react; AlertTriangle from lucide-react
 * [OUTPUT]: exports ConfirmModal reusable confirmation dialog
 * [POS]: HeroUI v3 replacement for imperative Naive UI useDialog confirmations
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import type { ReactNode } from 'react'
import { Button, Modal } from '@heroui/react'
import { AlertTriangle } from 'lucide-react'

export interface ConfirmModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: ReactNode
  confirmText?: string
  cancelText?: string
  tone?: 'primary' | 'warning' | 'danger'
  loading?: boolean
  onConfirm: () => void | Promise<void>
}

export function ConfirmModal({
  open,
  onOpenChange,
  title,
  description,
  confirmText = '确定',
  cancelText = '取消',
  tone = 'warning',
  loading = false,
  onConfirm,
}: ConfirmModalProps) {
  const iconTone =
    tone === 'danger'
      ? 'bg-danger/15 text-danger'
      : tone === 'warning'
        ? 'bg-warning/18 text-warning'
        : 'bg-accent/15 text-accent'

  const confirmVariant = tone === 'danger' ? 'danger' : 'primary'

  return (
    <Modal isOpen={open} onOpenChange={(v) => !loading && onOpenChange(v)}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size="sm" placement="center">
          <Modal.Dialog className="border border-border bg-overlay text-overlay-foreground shadow-overlay">
            <Modal.CloseTrigger />
            <Modal.Header className="pb-2">
              <div className="flex items-center gap-3">
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${iconTone}`}>
                  <AlertTriangle className="h-4.5 w-4.5" />
                </span>
                <Modal.Heading className="text-base font-semibold text-foreground">{title}</Modal.Heading>
              </div>
            </Modal.Header>
            <Modal.Body className="py-2 text-xs leading-6 whitespace-pre-line text-muted">
              {description}
            </Modal.Body>
            <Modal.Footer className="flex justify-end gap-2 pt-3">
              <Button size="sm" variant="secondary" isDisabled={loading} onPress={() => onOpenChange(false)}>
                {cancelText}
              </Button>
              <Button
                size="sm"
                variant={confirmVariant}
                isPending={loading}
                onPress={() => {
                  void onConfirm()
                }}
              >
                {confirmText}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}
