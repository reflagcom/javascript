# Reflag CLI

Command-line interface for interacting with Reflag services. The CLI allows you to manage apps,
flags, authentication, and generate TypeScript types for your Reflag flags. With this tool,
you can streamline your flagging workflow directly from your terminal.

## SDK v2 generation

CLI v2 generates types for the **Node, React, and Vue v2 SDKs**. If you use SDK v1, stay on CLI 1.x for legacy type generation.

`reflag flags types` reads Boolean flag headers and current multivariate variants in the app's production environment. Generated `Flags` entries are direct value types, not `.config.payload` wrappers. Regenerate old declarations when migrating. Formats are `node`, `react`, and `vue`; you can configure multiple outputs.

Registered non-null defaults are checked against the generated value type, including required and nested fields. Singular return types still widen from the supplied default. Bare/`undefined` reads remain Boolean; explicit `null` requests arbitrary JSON. Generated schemas reflect current authored variants and do not add nested runtime validation; regenerate when values change. Unconfigured multivariate flags and empty shapes retain JSON-capable types rather than silently becoming Boolean or `any`.

## Installation

Install the CLI as a development dependency in your project:

```bash
# npm
npm install --save-dev @reflag/cli

# yarn
yarn add --dev @reflag/cli
```

Run the `new` command from your project's root directory to initialize the CLI, create a flag, and generate TypeScript types in one step:

```bash
# npm
npx reflag new

# yarn
yarn reflag new
```

## Migrating from Bucket SDK

If you're migrating from the Bucket CLI, here are the key changes to be aware of:

- **Command name**: Changed from `bucket` to `reflag`
- **Type definitions file**: Renamed from `features.d.ts` to `flags.d.ts` (manually remove the old file if it was committed)
- **Authentication file**: Changed from `.bucket-auth` to `.reflag-auth` (rename or remove the old file)
- **Configuration file**: Changed from `bucket.config.json` to `reflag.config.json` (rename or remove the old file)
- **Command**: `features` command is now `flags`
- **Environment variable**: Use `REFLAG_API_KEY` instead of `BUCKET_API_KEY`

**Important**: Update your scripts, build steps, and `.gitignore` patterns to reflect these changes.

### Individual Commands

For more control, you can run each command individually:

```bash
# Initialize Reflag in your project (if not already setup)
npx reflag init

# Create a new flag
npx reflag flags create "My Flag"

# Generate TypeScript types for your flags
npx reflag flags types
```

## Configuration

The CLI creates a `reflag.config.json` file in your project directory when you run `reflag init`. This file contains all the necessary settings for your Reflag integration.

### Configuration File Structure

Here are all the configuration options available in the `reflag.config.json` file:

```json
{
  "$schema": "https://unpkg.com/@reflag/cli@latest/schema.json",
  "baseUrl": "https://app.reflag.com",
  "apiUrl": "https://app.reflag.com/api",
  "appId": "ap123456789012",
  "orgId": "or123456789012",
  "typesOutput": [
    {
      "path": "gen/flags.d.ts",
      "format": "react"
    }
  ]
}
```

| Option        | Description                                                                                                                                                                  | Default                                            |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `$schema`     | Autocompletion for the config. `latest` can be replaced with a specific version.                                                                                             | "https://unpkg.com/@reflag/cli@latest/schema.json" |
| `baseUrl`     | Base URL for Reflag services.                                                                                                                                                | "https://app.reflag.com"                           |
| `apiUrl`      | API URL for Reflag services (overrides baseUrl for API calls).                                                                                                               | "https://app.reflag.com/api"                       |
| `appId`       | Your Reflag application ID.                                                                                                                                                  | Required                                           |
| `orgId`       | Restrict the CLI to one organization. Find the ID with `reflag apps list`.                                                                                                   | Optional                                           |
| `typesOutput` | Path(s) where TypeScript types will be generated. Can be a string or an array of objects with `path` and `format` properties. Available formats: `react`, `node`, and `vue`. | "gen/flags.ts" with format "react"                 |

You can override these settings using command-line options. With a personal login and no `orgId`, the CLI finds your configured `appId` across all organizations you can access. With `orgId` set, the CLI rejects apps outside that organization instead of switching to another one. This setting does not scope remote MCP connections.

## Commands

Commands that work on an app use `--app-id` (or `appId` in `reflag.config.json`). Commands that work on an environment take `--env <id-or-name>` and default to the app's production environment. If an app has several production environments, pass `--env`.

### `reflag init`

Initialize a new `reflag.config.json`. If you can access multiple organizations, the CLI asks you to choose an organization and then an app. Pass `--org-id` to pin an organization in the new config, or `--app-id` to choose the app directly.

```bash
npx reflag init [--overwrite] [--org-id <org-id>] [--app-id <app-id>]
```

Use `--overwrite` to replace an existing configuration.

### `reflag new [flagName]`

All-in-one command to get started quickly. This command combines `init`, flag creation, and type generation in a single step.

```bash
npx reflag new "My Flag" [--app-id <app-id>] [--key my-flag] [--out gen/flags.ts] [--format react]
```

If you prefer more control over each step, use the individual commands (`init`, `flags create`, `flags types`) instead.

### `reflag login` / `reflag logout`

`login` signs you in through your browser. The CLI stores a refresh token in `~/.reflag-credentials.json` (readable only by you; an existing login in `~/.reflag-auth` from CLI 2.0 is picked up and that file is left for older versions) and renews your session automatically, so you don't need to log in again when an access token expires. Use `--force` to sign in again anyway.

Over SSH, or on a machine without a browser, the CLI prints the sign-in URL instead of opening a browser. Open it on any computer and sign in. The browser then goes to a `http://localhost:...` address that usually fails to load: copy that address from the address bar and paste it into the terminal. The CLI does this automatically in SSH sessions and on Linux without a display; use `reflag login --no-browser` to choose it yourself.

`logout` revokes the refresh token and removes the stored credentials.

Commands that need a login start the same sign-in automatically in an interactive terminal. In CI or other non-interactive shells they, and `reflag login` itself, fail immediately instead; use an API key there (see [Using in CI/CD Pipelines](#using-in-cicd-pipelines)).

### `reflag apps`

```bash
npx reflag apps list [--org-id <org-id>]   # apps across your organizations
npx reflag apps get [app-id]               # environments, stages and segments
```

Without an organization filter, a personal login lists apps across all organizations you're a member of. An API key lists only its own app.

### `reflag envs`

```bash
npx reflag envs list
npx reflag envs get [env] [--show-secret]   # SDK keys; the secret key only with --show-secret
```

### `reflag flags`

```bash
npx reflag flags list
npx reflag flags get <flag-key> [--env <env>]
npx reflag flags create "My Flag" [--key my-flag] [--description <text>] [--stage <stage>] [--owner <email|me>] [--permanent] [--secret]
npx reflag flags update <flag-key> [--name <name>] [--description <text>] [--owner <email|me>] [--stage <stage>] \
  [--permanent | --temporary] [--secret | --no-secret] [--opt-in | --no-opt-in]
npx reflag flags enable <flag-key> [--env <env>] [-m <reason>] [--expected-version <n>]
npx reflag flags disable <flag-key> [--env <env>] [-m <reason>] [--expected-version <n>]
npx reflag flags archive <flag-key>
npx reflag flags unarchive <flag-key>
npx reflag flags types [--out gen/flags.ts] [--format react]
```

- `create` prompts for a name and key if you don't pass them. The key must match your app's flag key format.
- `get` shows a flag's settings and, for Boolean flags, its targeting in one environment.
- `get` shows the flag's details, a targeting summary for every environment, and the rules, companies and users targeted in one environment (production unless you pass `--env`).
- `--owner` takes a member's email, `me` (personal login only) or a Reflag user ID; `--owner ""` clears it on `update`. The owner must be a member of the organization.
- `enable` targets everyone and `disable` targets no one in one environment. Saved targets and rules are kept. `--expected-version` applies the change only if the targeting version shown by `flags get` is unchanged.
- `--stage` takes a stage name or ID (see `reflag apps get`).
- `types` generates TypeScript types; `--format` is `react`, `node` or `vue`.

### `reflag companies` and `reflag users`

The two commands take the same subcommands. `<id>` is the company's or user's ID in your application.

```bash
npx reflag companies flags <id> [--env <env>]                   # which flags are enabled for the company
npx reflag companies target <id> <flag-key...> [--remove] [-m <reason>]
npx reflag companies upsert <id> [--name <name>] [--attribute plan=pro --attribute seats=10]
npx reflag companies delete <id> [--delete-users] [--yes]
```

`target` gives the company specific targeting for Boolean flags; `--remove` takes it away. `upsert` merges attributes as SDK tracking would; values that parse as JSON (numbers, `true`, `null`) keep their type. `delete` asks for confirmation unless you pass `--yes`.

`target`, `upsert` and `delete` also take `--env-id <id>` instead of `--env`. With an app ID and no `--org-id`/`orgId`, the change is sent straight to that environment without loading the app first, so an API key with only write scopes (`write:entities` for `upsert` and `delete`, `write:flag:targeting` for `target`) works. The IDs aren't checked beforehand: a typo is reported as not found or forbidden. With an organization pinned, the environment ID is checked against the app as usual.

```bash
REFLAG_API_KEY=... npx reflag users upsert alice --app-id <app-id> --env-id <env-id> --attribute plan=pro
```

## Global Options

These options can be used with any command:

- `--json`: Print results as JSON on stdout. Progress and status messages go to stderr, so output can be piped, for example to `jq`.
- `--debug`: Enable debug mode for verbose output.
- `--base-url <url>`: Set the base URL for Reflag API.
- `--api-url <url>`: Set the API URL directly (overrides base URL).
- `--api-key <key>`: Reflag API key for non-interactive authentication.
- `--org-id <org-id>`: Restrict app discovery and commands to one organization. Overrides `orgId` in `reflag.config.json`.
- `-v, --version`: Print the CLI version.
- `--help`: Display help information for a command.

The CLI checks npm for a newer version at most once a day. Set `REFLAG_NO_UPDATE_CHECK=1` to turn this off; it's always off when `CI` is set.

## AI-Assisted Development

Reflag provides powerful AI-assisted development capabilities through rules and Model Context Protocol (MCP). These features help your AI development tools better understand your flags and provide more accurate assistance.

### Reflag Rules (Recommended)

The `rules` command helps you set up AI-specific rules for your project. These rules enable AI tools to better understand how to work with Reflag flags and how they should be used in your codebase.

```bash
npx reflag rules [--format <cursor|copilot>] [--yes]
```

Options:

- `--format`: Format to add rules in:
  - `cursor`: Adds rules to `.cursor/rules/reflag.mdc` for Cursor IDE integration.
  - `copilot`: Adds rules to `.github/copilot-instructions.md` for GitHub Copilot integration.
- `--yes`: Skip confirmation prompts and overwrite existing files without asking.

This command adds rules to your project that provide AI tools with context about how to set up and use Reflag flags. For the copilot format, the rules are added to a dedicated section in the file, allowing you to maintain other copilot instructions alongside Reflag's rules.

## Model Context Protocol

Reflag hosts an MCP server at `https://app.reflag.com/api/mcp`. Connect your coding agent to it to create and manage flags from your editor or terminal. You sign in with your Reflag account, so you don't need an API key.

To add it to Claude Code, run:

```bash
claude mcp add --transport http Reflag https://app.reflag.com/api/mcp
```

Then start `claude` and run `/mcp` to sign in. For other clients, see the [MCP docs](https://docs.reflag.com/api/mcp).

### Setting up MCP with the CLI

The `mcp` command adds the Reflag MCP server to your editor's MCP configuration file.

```bash
npx reflag mcp [--editor <cursor|vscode|claude|windsurf>] [--scope <local|global>]
```

Options:

- `--editor`: The editor to configure: `cursor` ([Cursor](https://www.cursor.com/)), `vscode` ([Visual Studio Code](https://code.visualstudio.com/)), `claude` ([Claude Desktop](https://claude.ai/download)) or `windsurf` ([Windsurf](https://windsurf.com/)). Leave it out to choose interactively.
- `--scope`: `local` adds the server to your project (`.cursor/mcp.json` or `.vscode/mcp.json`). `global` adds it to your user configuration.

The command asks which Reflag app to connect to, then writes the configuration. Restart your editor to load the server.

Claude Desktop's configuration file only runs local servers, so for `claude` the command adds a bridge that runs `npx -y mcp-remote https://app.reflag.com/api/mcp` (this needs Node.js). Quit and restart Claude Desktop to load it. Alternatively, skip the command and add `https://app.reflag.com/api/mcp` as a custom connector in Claude Desktop under Settings → Connectors.

## Using in CI/CD Pipelines

The Reflag CLI is designed to work seamlessly in CI/CD pipelines. For automated environments where interactive login is not possible, use the `--api-key` option or specify the API key in the `REFLAG_API_KEY` environment variable.

```bash
# Generate types in CI/CD
npx reflag apps list --api-key $REFLAG_API_KEY
```

**Important restrictions:**

- When using `--api-key`, the `login` and `logout` commands are disabled
- API keys bypass all interactive authentication flows
- API keys are bound to one app only. Commands such as `apps list` will only return the bound app
- Store API keys securely using your CI/CD platform's secret management

Example CI workflow:

```yaml
# GitHub Actions example
- name: Generate types
  run: npx reflag flags types --api-key ${{ secrets.REFLAG_API_KEY }}

# GitHub Actions example (using environment):
- name: Generate types (environment)
  run: npx reflag flags types
  env:
    REFLAG_API_KEY: ${{ secrets.REFLAG_CI_API_KEY }}
```

## Development

```bash
# Build the CLI
yarn build

# Test generated declarations against the built Node, React, and Vue SDKs
yarn test:generated-types

# Run the CLI locally
yarn reflag [command]

# Lint and format code
yarn lint
yarn format
```

## Requirements

- Node.js >=18.0.0

## License

> MIT License
> Copyright (c) 2025 Bucket ApS
