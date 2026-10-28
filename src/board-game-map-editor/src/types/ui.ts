export type ToastTone = 'info' | 'success' | 'warning' | 'error'

export interface ToastMessage {
  id: number
  text: string
  tone: ToastTone
}

export interface DialogOptions {
  title: string
  message?: string
  details?: string[]
  confirmText?: string
  /** 为 null 时只显示确认按钮，用于展示导入错误等信息。 */
  cancelText?: string | null
  tone?: 'default' | 'danger'
  onConfirm?: () => void
}
