---
"@reflag/cli": minor
---

Stay signed in, manage more of Reflag from the terminal, and print JSON for scripts.

- **Staying signed in.** `reflag login` now requests a refresh token and renews expired sessions automatically, so you no longer need to sign in again whenever an access token expires. Existing logins keep working until they expire; sign in once more to get a refresh token. `logout` revokes it, and warns if the revocation can't be confirmed. Without a terminal (for example in CI), commands that need a login now fail immediately with instructions instead of waiting for a browser.
- **New commands.** `apps get`, `envs list|get`, `flags get|update|enable|disable|archive|unarchive`, and `companies`/`users` `flags|target|upsert|delete`. They use `@reflag/management-sdk`.
- **`flags get`** shows the flag's details, a targeting summary per environment, and the rules, companies and users it targets. `flags create` and `flags update` set the owner with `--owner <email>` or `--owner me`.
- **Fewer requests.** Commands that need one app load only that app instead of every organization and app you can access.
- **`--json`.** Prints results as JSON on stdout. Progress and status messages now always go to stderr.
- **Fixes.** `apps list` and the organization picker in `init` show only organizations you're a member of; Reflag staff can still choose any organization with `--org-id`. `--app-id` replaces `--appId` (which still works). Options that need a value no longer accept being passed without one. `mcp --editor` accepts every editor the prompt offers. Outside a package, `init` and `flags types` now write to the current directory instead of its parent. Logins are stored in `~/.reflag-credentials.json`, readable only by you; an existing login in `~/.reflag-auth` is imported, and that file is left untouched so older CLI versions keep working. Commands now reject extra arguments, an option whose value is missing (instead of taking the next option, such as `--env`, as its value), and `--json` on `init`, `mcp` and `rules`. The npm update check runs at most once a day and is skipped in CI. Added `--version`.
