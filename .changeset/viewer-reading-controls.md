---
'@transloadit/viewer': minor
---

Control PDF fit or zoom across readers with `zoom` and `onZoomChange`, and opt into tap-to-expand on compact pages with `expandOnPageTap`. More actions stays open through repeated zoom steps.

Manual zoom now keeps its absolute text size when the reader resizes or enters fullscreen. Fit modes follow the available space. Fullscreen exit restores the inline setting unless you choose a fit or zoom while expanded.

The PDF toolbar shows the page total as `/ {count}`. Customize the page border with `--tl-viewer-page-edge`. The reader paints its focus ring above the page for keyboard `:focus-visible` and programmatic focus, including `autoFocus` in WebKit.

RTF previews display recognized monospace fonts using `ui-monospace, monospace`.
