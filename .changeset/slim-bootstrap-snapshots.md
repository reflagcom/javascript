---
"@reflag/node-sdk": patch
"@reflag/browser-sdk": patch
"@reflag/react-sdk": patch
---

Return smaller, JSON-safe bootstrap snapshots. They retain flag values and the metadata needed for checks and refreshes, but omit unused evaluation details and properties with `undefined` values. Existing v2 clients can still read the snapshots at runtime. TypeScript apps passing Node bootstrap data directly to an older client SDK may need to update the client SDK to accept an omitted flag value.
