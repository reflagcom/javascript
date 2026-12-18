#!/usr/bin/env node
import chalk from "chalk";
import { program } from "commander";

import { registerAppCommands } from "./commands/apps.js";
import { registerAuthCommands } from "./commands/auth.js";
import { registerEntityCommandGroups } from "./commands/entities.js";
import { registerFlagCommands } from "./commands/flags.js";
import { registerInitCommand } from "./commands/init.js";
import { registerMcpCommand } from "./commands/mcp.js";
import { registerNewCommand } from "./commands/new.js";
import { registerRulesCommand } from "./commands/rules.js";
import { authStore } from "./stores/auth.js";
import { configStore } from "./stores/config.js";
import { handleError } from "./utils/errors.js";
import {
  apiKeyOption,
  apiUrlOption,
  baseUrlOption,
  debugOption,
  jsonOption,
  orgIdOption,
  strictParsing,
} from "./utils/options.js";
import { info, setJsonOutput } from "./utils/output.js";
import { stripTrailingSlash } from "./utils/urls.js";
import { checkLatest as checkLatestVersion } from "./utils/version.js";

type Options = {
  debug?: boolean;
  baseUrl?: string;
  apiUrl?: string;
  apiKey?: string;
  orgId?: string;
  json?: boolean;
};

/** Commands that prompt or print setup status on stdout, so have no JSON result. */
const NO_JSON_COMMANDS = new Set(["init", "mcp", "rules"]);

async function main() {
  // Start a version check in the background
  // unhandled promise rejection can happen even without the `await`
  // so we need a `catch` here.
  const cliVersionCheckPromise = checkLatestVersion().catch(() => ({
    latestVersion: "unknown",
    currentVersion: "unknown",
    isNewerAvailable: false,
  }));

  // Must load tokens and config before anything else
  await authStore.initialize();
  await configStore.initialize();

  program
    .name("reflag")
    .description("Manage Reflag flags and generate flag types.")
    .version(configStore.getClientVersion() ?? "unknown", "-v, --version");

  // Global options
  program.addOption(debugOption);
  program.addOption(baseUrlOption);
  program.addOption(apiUrlOption);
  program.addOption(apiKeyOption);
  program.addOption(orgIdOption);
  program.addOption(jsonOption);

  // Pre-action hook
  program.hook("preAction", async (_program, actionCommand) => {
    const {
      debug,
      baseUrl,
      apiUrl,
      apiKey: explicitApiKey,
      orgId,
      json,
    } = program.opts<Options>();
    if (json && NO_JSON_COMMANDS.has(actionCommand.name())) {
      handleError(
        new Error(`\`${actionCommand.name()}\` doesn't support --json.`),
        "Options",
      );
    }
    setJsonOutput(!!json);
    const cleanedBaseUrl = stripTrailingSlash(baseUrl?.trim());
    const cleanedApiUrl = stripTrailingSlash(apiUrl?.trim());
    // `--api-url "$UNSET/"` is "/" and strips to nothing: fail rather than
    // fall back to the configured URL.
    for (const [flag, value] of [
      ["--base-url", cleanedBaseUrl],
      ["--api-url", cleanedApiUrl],
    ] as const) {
      if (value !== undefined && !value) {
        handleError(new Error(`${flag} is empty.`), "Options");
      }
    }

    const apiKey = explicitApiKey ?? process.env.REFLAG_API_KEY;
    // `REFLAG_API_KEY="$UNSET"` must not fall back to the personal login.
    if (apiKey !== undefined && !apiKey.trim()) {
      handleError(
        new Error(
          "REFLAG_API_KEY is set but empty. Set it to an API key, or unset it to use your personal login.",
        ),
        "Options",
      );
    }

    if (apiKey) {
      info(
        chalk.yellow(
          "API key supplied. Using it instead of normal personal authentication.",
        ),
      );
      authStore.useApiKey(apiKey);
    }

    configStore.setConfig({
      baseUrl: cleanedBaseUrl,
      apiUrl: cleanedApiUrl || (cleanedBaseUrl && `${cleanedBaseUrl}/api`),
      orgId: orgId?.trim(),
    });

    const { latestVersion, currentVersion, isNewerAvailable } =
      await cliVersionCheckPromise;

    if (isNewerAvailable) {
      info(
        `A new version of the CLI is available: ${chalk.yellow(
          currentVersion,
        )} -> ${chalk.green(latestVersion)}. Update to ensure you have the latest features and bug fixes.`,
      );
    }

    if (debug) {
      console.error(chalk.cyan("\nDebug mode enabled."));
      console.error(
        "Reading config from:",
        chalk.cyan(configStore.getConfigPath()),
      );
      console.error(configStore.getConfig());
    }
  });

  // Main program
  registerNewCommand(program);
  registerInitCommand(program);
  registerAuthCommands(program);
  registerAppCommands(program);
  registerFlagCommands(program);
  registerEntityCommandGroups(program);
  registerMcpCommand(program);
  registerRulesCommand(program);
  strictParsing(program);

  await program.parseAsync(process.argv);
}

void main();
