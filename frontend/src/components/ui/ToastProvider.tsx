/**
 * [INPUT]: depends on Toast and toast from @heroui/react
 * [OUTPUT]: exports AppToastProvider component and appToast imperative helper (success, error, warning, info)
 * [POS]: global notification layer mounted once at app root
 * [PROTOCOL]: Update this header on change, then check GEMINI.md
 */
import { Toast, toast } from '@heroui/react'

export const appToast = {
  success: (message: string, description?: string) =>
    toast.success(message, description ? { description } : undefined),
  error: (message: string, description?: string) =>
    toast.danger(message, description ? { description } : undefined),
  warning: (message: string, description?: string) =>
    toast.warning(message, description ? { description } : undefined),
  info: (message: string, description?: string) =>
    toast.info(message, description ? { description } : undefined),
}

export function AppToastProvider() {
  return <Toast.Provider placement="top end" maxVisibleToasts={4} />
}
