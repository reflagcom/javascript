---
"@reflag/node-sdk": patch
---

Prevent older flag snapshots from replacing newer ones in the file and built-in Redis fallback providers.

The SDK-created Redis client writes atomically and can replace invalid stored snapshots. It needs `EVAL`, `GET`, and `SET` permissions. Existing custom clients with `get` and `set` still work. Supply the `eval` option to make writes atomic with a custom client.
