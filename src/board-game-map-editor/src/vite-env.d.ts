/// <reference types="vite/client" />

interface EyeDropperAPI {
  open(): Promise<{ sRGBHex: string }>
}

interface Window {
  EyeDropper?: new () => EyeDropperAPI
}
