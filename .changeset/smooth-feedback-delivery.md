---
"@reflag/browser-sdk": patch
---

Use `fetch` keepalive for feedback submissions so the browser can finish sending them during navigation. Large submissions and requests over the SDK's keepalive limits still use normal fetch. This does not guarantee delivery or run callbacks after the page unloads.
