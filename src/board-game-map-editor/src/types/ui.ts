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

/** 底图：编辑器辅助层，不进地图 JSON（随导出 zip 一起带走）。 */
export interface BackgroundImage {
  dataUrl: string
  /** 左上角 x（地图坐标），缺省 0 */
  x?: number
  /** 左上角 y（地图坐标），缺省 0 */
  y?: number
  width: number
  height: number
  name: string
  /** 不透明度 0–1，缺省 1 */
  opacity?: number
  /** 饱和度百分比 0–200，缺省 100 */
  saturation?: number
  /** 绕中心旋转角（度），缺省 0 */
  rotation?: number
  /** 像素风渲染：放大/拉伸时保持硬边（image-rendering: pixelated）。 */
  pixelated?: boolean
}
