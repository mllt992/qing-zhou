import { Button } from '@/components/ui/button'

/** A compact, directly visible set of mutually exclusive options. */
export function FilterChoices<T extends string>({
  label, value, options, onChange, disabled = false, showLabel = false,
}: {
  label: string
  value: T
  options: ReadonlyArray<readonly [T, string]>
  onChange: (value: T) => void
  disabled?: boolean
  showLabel?: boolean
}) {
  return <div role="group" aria-label={label} className="grid w-fit min-w-0 max-w-full gap-1 text-xs">
    {showLabel && <span aria-hidden="true">{label}</span>}
    <div className="flex min-w-0 flex-wrap gap-1">
      {options.map(([key, name]) => <Button key={key} type="button" disabled={disabled}
        variant={value === key ? 'secondary' : 'outline'} aria-pressed={value === key}
        className="h-9 min-h-9 px-2.5 text-xs" onClick={() => { if (key !== value) onChange(key) }}>
        {name}
      </Button>)}
    </div>
  </div>
}
