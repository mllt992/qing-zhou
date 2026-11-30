/**
 * [INPUT]: depends on react, Button/Popover from @heroui/react, lucide-react, and useThemeStore from @/stores/theme
 * [OUTPUT]: exports ThemeControls unified bar and compact "外观" Popover (Mouve/Glass, Accent palette, Light/Dark mode)
 * [POS]: shared theme customization widget mounted in PublicHeader (compact) and DashboardLayout
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { Button, Popover } from '@heroui/react'
import { Check, Moon, Palette, RotateCcw, Sun } from 'lucide-react'
import { ACCENT_PRESETS, DEFAULT_ACCENT, STYLE_PRESETS, useThemeStore } from '@/stores/theme'

function AppearancePanelBody() {
  const style = useThemeStore((s) => s.style)
  const colorMode = useThemeStore((s) => s.colorMode)
  const accent = useThemeStore((s) => s.accent)
  const setStyle = useThemeStore((s) => s.setStyle)
  const toggleColorMode = useThemeStore((s) => s.toggleColorMode)
  const setAccent = useThemeStore((s) => s.setAccent)
  const resetAccent = useThemeStore((s) => s.resetAccent)

  function setMode(target: 'dark' | 'light') {
    if (colorMode !== target) toggleColorMode()
  }

  return (
    <div className="space-y-3.5">
      <div>
        <div className="mb-1.5 text-[11px] font-semibold text-muted">界面风格</div>
        <div role="group" aria-label="界面风格" className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-surface-secondary/80 p-1">
          {STYLE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              aria-pressed={style === preset.id}
              onClick={() => setStyle(preset.id)}
              className={`cursor-pointer rounded-lg py-1.5 text-xs font-medium transition-all ${
                style === preset.id ? 'bg-segment text-segment-foreground shadow-xs' : 'text-muted hover:text-foreground'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-1.5 text-[11px] font-semibold text-muted">明暗模式</div>
        <div role="group" aria-label="明暗模式" className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-surface-secondary/80 p-1">
          <button
            type="button"
            aria-pressed={colorMode === 'dark'}
            onClick={() => setMode('dark')}
            className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-all ${
              colorMode === 'dark' ? 'bg-segment text-segment-foreground shadow-xs' : 'text-muted hover:text-foreground'
            }`}
          >
            <Moon className="h-3.5 w-3.5" />
            夜间
          </button>
          <button
            type="button"
            aria-pressed={colorMode === 'light'}
            onClick={() => setMode('light')}
            className={`inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-all ${
              colorMode === 'light' ? 'bg-segment text-segment-foreground shadow-xs' : 'text-muted hover:text-foreground'
            }`}
          >
            <Sun className="h-3.5 w-3.5" />
            日间
          </button>
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-muted">主色调</span>
          {accent !== DEFAULT_ACCENT ? (
            <button
              type="button"
              onClick={resetAccent}
              className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted transition-colors hover:text-foreground"
            >
              <RotateCcw className="h-3 w-3" />
              恢复默认
            </button>
          ) : null}
        </div>
        <div className="mt-2 grid grid-cols-4 gap-2">
          {ACCENT_PRESETS.map((p) => {
            const selected = accent.toLowerCase() === p.hex
            return (
              <button
                key={p.hex}
                type="button"
                title={p.label}
                aria-label={p.label}
                aria-pressed={selected}
                onClick={() => setAccent(p.hex)}
                style={{ backgroundColor: p.hex }}
                className={`flex h-8 w-full cursor-pointer items-center justify-center rounded-xl transition-transform hover:scale-105 ${
                  selected ? 'ring-2 ring-foreground ring-offset-2 ring-offset-overlay' : ''
                }`}
              >
                {selected ? <Check className="h-3.5 w-3.5 text-white drop-shadow-sm" /> : null}
              </button>
            )
          })}
        </div>
        <label className="mt-2.5 flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-separator bg-surface-secondary/70 px-2.5 py-1.5 text-xs">
          <span className="text-muted">自定义取色</span>
          <span className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-foreground uppercase">{accent}</span>
            <input
              type="color"
              aria-label="自定义主色调"
              value={accent}
              onChange={(e) => setAccent(e.target.value)}
              className="h-6 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
            />
          </span>
        </label>
      </div>
    </div>
  )
}

export function ThemeControls({ compact = false }: { compact?: boolean }) {
  const style = useThemeStore((s) => s.style)
  const colorMode = useThemeStore((s) => s.colorMode)
  const accent = useThemeStore((s) => s.accent)
  const setStyle = useThemeStore((s) => s.setStyle)
  const toggleColorMode = useThemeStore((s) => s.toggleColorMode)

  if (compact) {
    return (
      <Popover>
        <Button size="sm" variant="outline" className="h-8 shrink-0 gap-1.5 px-2.5 whitespace-nowrap" aria-label="外观设置">
          <Palette className="h-3.5 w-3.5" style={{ color: accent }} />
          <span className="text-xs">外观</span>
        </Button>
        <Popover.Content placement="bottom end">
          <Popover.Dialog className="w-64 rounded-2xl border border-border bg-overlay p-3.5 text-overlay-foreground shadow-overlay">
            <Popover.Heading className="mb-3 text-xs font-semibold text-foreground">外观设置</Popover.Heading>
            <AppearancePanelBody />
          </Popover.Dialog>
        </Popover.Content>
      </Popover>
    )
  }

  return (
    <div className="flex items-center gap-1.5">
      <div
        className="flex items-center rounded-full border border-border bg-surface-secondary/80 p-0.5"
        role="group"
        aria-label="界面风格"
      >
        {STYLE_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            aria-pressed={style === preset.id}
            onClick={() => setStyle(preset.id)}
            className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-all ${
              style === preset.id ? 'bg-segment text-segment-foreground shadow-xs' : 'text-muted hover:text-foreground'
            }`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <Popover>
        <Button size="sm" variant="outline" className="h-8 gap-1.5 px-2.5 whitespace-nowrap" aria-label="外观与主题色">
          <span className="h-3 w-3 shrink-0 rounded-full ring-1 ring-white/30" style={{ backgroundColor: accent }} />
          <span className="hidden text-xs xl:inline">主题色</span>
        </Button>
        <Popover.Content placement="bottom end">
          <Popover.Dialog className="w-64 rounded-2xl border border-border bg-overlay p-3.5 text-overlay-foreground shadow-overlay">
            <Popover.Heading className="mb-3 text-xs font-semibold text-foreground">外观与配色</Popover.Heading>
            <AppearancePanelBody />
          </Popover.Dialog>
        </Popover.Content>
      </Popover>

      <Button
        isIconOnly
        size="sm"
        variant="outline"
        className="h-8 w-8 shrink-0"
        aria-label={colorMode === 'dark' ? '切换白天模式' : '切换夜间模式'}
        onPress={toggleColorMode}
      >
        {colorMode === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
      </Button>
    </div>
  )
}
