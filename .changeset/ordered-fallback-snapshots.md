---
"@reflag/node-sdk": major
---

Prevent older flag snapshots from replacing newer ones in the file and Redis fallback providers.

If you pass a custom Redis client to `fallbackProviders.redis`, it must now provide node-redis-compatible `get` and `eval` methods. The fallback provider uses `EVAL` to compare and write the snapshot atomically. Make sure the Redis user can run `EVAL`, `GET`, and `SET`.
