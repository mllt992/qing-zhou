export const contacts = [
  { key: 'contact_qq', label: 'QQ', placeholder: 'QQ 号码' },
  { key: 'contact_wechat', label: '微信', placeholder: '微信号' },
  { key: 'contact_telegram', label: 'Telegram', placeholder: '@用户名' },
] as const

export type ContactKey = typeof contacts[number]['key']
export type Contacts = Record<ContactKey, string>
export type PrivateProfile = Contacts & { nickname: string; telegram_bot_bound?: boolean | null }

export function isPrivateProfile(value: unknown): value is PrivateProfile {
  if (!value || typeof value !== 'object') return false
  const obj = value as Partial<PrivateProfile>
  return typeof obj.nickname === 'string' && contacts.every(field => typeof obj[field.key] === 'string')
}

export function diffProfile<T extends object>(draft: T, saved: T): Partial<T> {
  const out: Partial<T> = {}
  for (const key of Object.keys(draft) as Array<keyof T>) {
    const value = draft[key]
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (trimmed !== saved[key]) out[key] = trimmed as T[keyof T]
  }
  return out
}
