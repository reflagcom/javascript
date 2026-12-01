---
"@reflag/browser-sdk": patch
"@reflag/react-sdk": patch
---

Accept v2 bootstrap snapshots without rule results. The client treats omitted results as an empty diagnostic trace and still records the selected variant and its source version. Existing snapshots and live flag responses are unchanged.
