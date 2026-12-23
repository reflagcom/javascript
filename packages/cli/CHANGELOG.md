# @reflag/cli

## 2.2.0

### Minor Changes

- df61718: Add `--env-id` to `companies`/`users` `target`, `upsert` and `delete`. With an app ID and no organization pinned, the change is sent directly without loading the app, so API keys with only write scopes can make it.

### Patch Changes

- 463117f: `reflag login` now fails immediately in CI and other non-interactive shells, pointing to `REFLAG_API_KEY`, instead of waiting for a browser sign-in until it times out.
- 6e91328: `reflag mcp --editor claude` now writes a working Claude Desktop entry. Claude Desktop's config file only runs local stdio servers, so the CLI adds an `npx -y mcp-remote <url>` bridge instead of a `url` entry, recognizes an existing Reflag entry in either shape, and supports the Linux config path. After writing, it reminds you to restart Claude Desktop and mentions adding the URL as a custom connector instead.

## 2.1.0

### Minor Changes

- f38c070: Sign in over SSH and on machines without a browser.
  - **Paste the redirect address.** `reflag login --no-browser` prints the sign-in URL instead of opening a browser. After you sign in on any computer, paste the address the browser was redirected to into the terminal. The CLI does this automatically in SSH sessions and on Linux without a display, including when a command signs you in. These sessions refresh automatically like other logins.
  - **Clearer errors.** When the sign-in server rejects the CLI's registration, the error now includes the server's reason. Login and logout explain how to unset an API key that's in use.

- f161d9b: Stay signed in, manage more of Reflag from the terminal, and print JSON for scripts.
  - **Staying signed in.** `reflag login` now requests a refresh token and renews expired sessions automatically, so you no longer need to sign in again whenever an access token expires. Existing logins keep working until they expire; sign in once more to get a refresh token. `logout` revokes it, and warns if the revocation can't be confirmed. Without a terminal (for example in CI), commands that need a login now fail immediately with instructions instead of waiting for a browser.
  - **New commands.** `apps get`, `envs list|get`, `flags get|update|enable|disable|archive|unarchive`, and `companies`/`users` `flags|target|upsert|delete`. They use `@reflag/management-sdk`.
  - **`flags get`** shows the flag's details, a targeting summary per environment, and the rules, companies and users it targets. `flags create` and `flags update` set the owner with `--owner <email>` or `--owner me`.
  - **Fewer requests.** Commands that need one app load only that app instead of every organization and app you can access.
  - **`--json`.** Prints results as JSON on stdout. Progress and status messages now always go to stderr.
  - **Fixes.** `apps list` and the organization picker in `init` show only organizations you're a member of; Reflag staff can still choose any organization with `--org-id`. `--app-id` replaces `--appId` (which still works). Options that need a value no longer accept being passed without one. `mcp --editor` accepts every editor the prompt offers. Outside a package, `init` and `flags types` now write to the current directory instead of its parent. Logins are stored in `~/.reflag-credentials.json`, readable only by you; an existing login in `~/.reflag-auth` is imported, and that file is left untouched so older CLI versions keep working. Commands now reject extra arguments, an option whose value is missing (instead of taking the next option, such as `--env`, as its value), and `--json` on `init`, `mcp` and `rules`. The npm update check runs at most once a day and is skipped in CI. Added `--version`.

### Patch Changes

- Updated dependencies [f161d9b]
  - @reflag/management-sdk@0.4.0

## 2.0.2

### Patch Changes

- 120ec9b: Generate flag types from current variant values in all production environments. If a variant has different values in different production environments, the generated type accounts for both.

## 2.0.1

### Patch Changes

- 428f0d1: Correct the MCP section of the README: the CLI writes the Reflag MCP URL directly (no mcp-remote), `--editor` accepts `cursor` or `vscode`, and Claude Code setup is shown first.

## 2.0.0

### Major Changes

- 0fe8795: Generate flag types for SDK v2. Boolean flags are typed as `boolean`, and multivariate flags are typed from their values in the production environment. Add type generation for Vue, and update the coding-agent rules for the v2 SDKs. CLI 2.0 works with SDK v2 only; keep using CLI 1.x for apps on SDK v1.

### Patch Changes

- e438bad: Fix app discovery for users who belong to multiple organizations. `reflag apps list` shows each app's organization, `reflag init` lets you choose an organization, and existing configs resolve their `appId` without requiring an `orgId`. Use `orgId` or `--org-id` to restrict the CLI to one organization. API keys remain scoped to their app.
- 347d4d5: The coding-agent rules no longer say the OpenFeature providers use SDK v1.
- efc1695: Rewrite the coding-agent rules from `reflag rules` in plain language, cover React Native, and note that `fallbackFlags` is replaced by read defaults.
- 1adfced: Update Express and Zod to patched versions. Preserve CLI schema parsing behavior when migrating to Zod 4.

## 2.0.0-next.1

### Major Changes

- 0fe8795: Move the CLI to the v2 management flag API and generate direct-value declarations from current production-environment multivariate variants instead of legacy config wrappers. Add Vue generation, JSON-safe empty-shape inference and property escaping, and update generated coding-agent instructions for the v2 APIs. The CLI update requires compatible management endpoints and SDK v2; SDK v1 applications must retain the CLI 1.x generator.

## 1.0.5-next.0

### Patch Changes

- 1adfced: Update Express and Zod to patched versions. Preserve CLI schema parsing behavior when migrating to Zod 4.
