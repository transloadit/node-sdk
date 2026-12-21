import { preview } from '../src/embed.ts'

declare global {
  interface Window {
    transloadit?: { preview?: typeof preview }
  }
}

window.transloadit ??= {}
window.transloadit.preview = preview
