import { cn } from '@/lib/utils'

interface BrandMarkProps {
  iconUri?: string
  name?: string
  className?: string
  size?: number
}

export function BrandMark({ iconUri, name = '轻舟', className, size = 28 }: BrandMarkProps) {
  if (iconUri) {
    return (
      <span
        className={cn(
          'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-card',
          className,
        )}
        style={{ width: size, height: size }}
      >
        <img src={iconUri} alt={name} className="h-full w-full object-contain" />
      </span>
    )
  }

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground',
        className,
      )}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-[62%] w-[62%]"
      >
        <path d="M3 16c2.5 1.8 6 2.5 9 2.5s6.5-.7 9-2.5" />
        <path d="M5 13.5 19 13.5 16.5 17H7.5L5 13.5Z" />
        <path d="M12 13.5V5l5 5.5" />
      </svg>
    </span>
  )
}
