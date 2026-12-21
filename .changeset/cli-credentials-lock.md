---
"@reflag/cli": patch
---

Serialize credential writes across concurrent CLI processes with a lock file. Saving a login now keeps sessions other processes saved for other base URLs, and a token refresh is only saved if the stored session is still the one that was refreshed.
