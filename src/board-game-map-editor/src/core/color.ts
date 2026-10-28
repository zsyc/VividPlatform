/** 颜色相关的纯函数：校验、亮度与对比度标签色。 */

const HEX_RE = /^#[0-9a-fA-F]{6}$/

export function isValidHexColor(value: string): boolean {
  return HEX_RE.test(value)
}

/** 把 #rrggbb 转成 0–1 的相对亮度（YCbCr 近似）。无效输入返回 1。 */
export function hexLuminance(hex: string): number {
  if (!isValidHexColor(hex)) return 1
  const r = Number.parseInt(hex.slice(1, 3), 16)
  const g = Number.parseInt(hex.slice(3, 5), 16)
  const b = Number.parseInt(hex.slice(5, 7), 16)
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255
}

/** 根据填充色返回可读的标签文字颜色：深底用白字，浅底用深字。 */
export function labelColorFor(fill: string): string {
  return hexLuminance(fill) < 0.5 ? '#ffffff' : '#0f172a'
}
