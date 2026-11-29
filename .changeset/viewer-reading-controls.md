---
'@transloadit/viewer': minor
---

Control PDF fit or zoom across readers with `zoom` and `onZoomChange`, and opt into tap-to-expand on compact pages with `expandOnPageTap`. More actions stays open through repeated zoom steps.

Manual zoom now keeps its absolute text size when the reader resizes or enters fullscreen. Fit modes follow the available space. Fullscreen zoom and fit choices last until exit, which restores the saved inline setting. In controlled readers, echo `onZoomChange` into `zoom` for the current view. A different host-supplied `zoom` overrides both views and becomes the inline setting restored on exit. Desktop page clicks request native fullscreen immediately, while touch waits for a single tap.

The PDF toolbar shows the page total as `/ {count}`. Customize the page border with `--tl-viewer-page-edge`. The reader paints its focus ring above the page for keyboard `:focus-visible` and programmatic focus, including `autoFocus` in WebKit.

RTF previews display recognized monospace fonts using `ui-monospace, monospace`.
