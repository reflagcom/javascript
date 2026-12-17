# @reflag/cli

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
