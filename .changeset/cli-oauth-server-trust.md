---
"@reflag/cli": patch
---

Ask for confirmation before signing in with an authorization server or API other than Reflag's, and refuse OAuth metadata whose endpoints are not on the server's own origin or that use plain http anywhere other than localhost. The confirmed server is saved with the session, and tokens are refreshed and revoked only there. OAuth requests no longer follow redirects.
