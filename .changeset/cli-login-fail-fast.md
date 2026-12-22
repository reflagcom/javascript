---
"@reflag/cli": patch
---

`reflag login` now fails immediately in CI and other non-interactive shells, pointing to `REFLAG_API_KEY`, instead of waiting for a browser sign-in until it times out.
