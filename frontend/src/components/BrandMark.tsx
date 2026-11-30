/**
 * [INPUT]: depends on useConfigStore from @/stores/config
 * [OUTPUT]: exports BrandMark component displaying custom or default SVG mark
 * [POS]: brand emblem rendered in headers, sidebar, and login modal
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { useConfigStore } from '@/stores/config'

export function BrandMark({ size = 36 }: { size?: number }) {
  const brandIcon = useConfigStore((s) => s.config.brand_icon_data_uri) || '/qingzhou-mark.svg'
  return (
    <img
      src={brandIcon}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className="block shrink-0 object-contain drop-shadow-sm"
    />
  )
}
