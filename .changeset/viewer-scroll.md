---
'@transloadit/viewer': minor
---

Add an opt-in continuous PDF.js reader with `layout="scroll"`. It opens at the new `auto` zoom, which fits the width up to 125%, tracks the visible page, keeps your place through zoom and grant renewal, and limits canvas memory on touch devices. Dedicated readers can enable `syncFragment` for page and zoom links. Existing readers keep their single-page layout and 4 million pixel canvas budget. On touch devices, the new 4096-pixel side limit can soften very long pages at high zoom.
