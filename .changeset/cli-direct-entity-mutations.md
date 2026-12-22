---
"@reflag/cli": minor
---

Add `--env-id` to `companies`/`users` `target`, `upsert` and `delete`. With an app ID and no organization pinned, the change is sent directly without loading the app, so API keys with only write scopes can make it.
