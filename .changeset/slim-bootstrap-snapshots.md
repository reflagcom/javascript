---
"@reflag/node-sdk": patch
"@reflag/browser-sdk": patch
"@reflag/react-sdk": patch
---

Return smaller, JSON-safe bootstrap snapshots that existing v2 clients can still read. Updated clients also accept bootstrap snapshots without `ruleResults`; flag values and exposure tracking are unchanged. TypeScript apps passing Node bootstrap data directly to an older client SDK may need to update the client SDK to accept an omitted flag value.
