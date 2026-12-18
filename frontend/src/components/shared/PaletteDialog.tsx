import { Check } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { PERSONAL_PALETTES, useTheme, type PaletteId } from '@/contexts/ThemeContext'
import { cn } from '@/lib/utils'

interface PaletteDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * 轻舟 V8.8.1 个人配色选择（管理端与用户端共享同一份个人偏好）：
 * - 仅覆盖配色变量，不改变站点导航、字体、几何或密度
 * - 试用可随时结束且不写入持久偏好；点击「应用」后切换两端均保持
 */
export function PaletteDialog({ open, onOpenChange }: PaletteDialogProps) {
  const {
    personalPalette,
    trialPalette,
    effectivePalette,
    applyPersonalPalette,
    startTrialPalette,
    stopTrialPalette,
  } = useTheme()

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen && trialPalette) {
      stopTrialPalette()
    }
    onOpenChange(nextOpen)
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>个人配色</DialogTitle>
          <DialogDescription>
            仅调整当前浏览器的工作区配色，用户端与管理端共享同一偏好，不改变站点布局与功能路径。
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {PERSONAL_PALETTES.map((p) => {
            const isSelected = effectivePalette === p.id
            const isSaved = personalPalette === p.id
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => startTrialPalette(p.id)}
                className={cn(
                  'flex items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                  isSelected
                    ? 'border-primary bg-accent/60'
                    : 'border-border bg-card hover:bg-muted/60',
                )}
              >
                <span
                  className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border"
                  style={{ backgroundColor: p.bg }}
                >
                  <span
                    className="h-3.5 w-3.5 rounded-full"
                    style={{ backgroundColor: p.accent }}
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-foreground">{p.name}</span>
                    {isSaved && (
                      <span className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground">
                        <Check className="h-3 w-3" /> 当前
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">{p.description}</p>
                </div>
              </button>
            )
          })}
        </div>

        <DialogFooter className="justify-between">
          <div className="text-xs text-muted-foreground">
            {trialPalette ? '正在试用配色，未应用前关闭将恢复原配色' : '点击配色卡片可先试用'}
          </div>
          <div className="flex items-center gap-2">
            {trialPalette && (
              <Button variant="outline" size="sm" onClick={stopTrialPalette}>
                结束试用
              </Button>
            )}
            <Button
              size="sm"
              onClick={() => {
                applyPersonalPalette((trialPalette ?? effectivePalette) as PaletteId)
                onOpenChange(false)
              }}
            >
              应用配色
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
