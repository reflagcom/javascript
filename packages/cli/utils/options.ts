import { Argument, Command, InvalidArgumentError, Option } from "commander";

import { SupportedEditors } from "../services/mcp.js";
import { CONFIG_FILE_NAME, TYPE_FORMATS } from "./constants.js";

export const debugOption = new Option("--debug", "Enable debug mode.");

/**
 * An unset variable in `--api-url "$URL"` must fail rather than fall back to
 * the configured value. The message doesn't echo the value.
 */
export const nonBlank = (what: string) => (value: string) => {
  if (!value.trim()) throw new InvalidArgumentError(`The ${what} is empty.`);
  return value;
};

export const baseUrlOption = new Option(
  "--base-url <url>",
  `Reflag service URL (useful if behind a proxy). Falls back to baseUrl value in ${CONFIG_FILE_NAME}.`,
).argParser(nonBlank("base URL"));

export const apiUrlOption = new Option(
  "--api-url <url>",
  `Reflag API URL (useful if behind a proxy). Falls back to apiUrl value in ${CONFIG_FILE_NAME} or baseUrl with /api appended.`,
).argParser(nonBlank("API URL"));

export const apiKeyOption = new Option(
  "--api-key <key>",
  `Reflag API key. Can be used in CI/CD pipelines where logging in is not possible.`,
).argParser(nonBlank("API key"));

export const appIdOption = new Option(
  "-a, --app-id <appId>",
  `Reflag App ID. Falls back to appId value in ${CONFIG_FILE_NAME}.`,
);

/** Pre-2.1 spelling of --app-id, kept working but hidden from help. */
export const legacyAppIdOption = new Option("--appId <appId>").hideHelp();

export const orgIdOption = new Option(
  "--org-id <orgId>",
  `Restrict CLI app discovery and flag commands to an organization. Overrides orgId in ${CONFIG_FILE_NAME}.`,
);

export const overwriteOption = new Option(
  "--overwrite",
  "Force initialization and overwrite existing configuration.",
);

export const typesOutOption = new Option(
  "-o, --out <path>",
  `Single output path for generated flag types. Falls back to typesOutput value in ${CONFIG_FILE_NAME}.`,
);

export const typesFormatOption = new Option(
  "-f, --format <format>",
  "Single output format for generated flag types",
).choices(TYPE_FORMATS);

export const flagNameArgument = new Argument(
  "[name]",
  "Flag's name. If not provided, you'll be prompted to enter one.",
);

export const flagKeyOption = new Option(
  "-k, --key <key>",
  "Flag key. If not provided, a key is generated from the flag's name.",
);

export const editorOption = new Option(
  "-e, --editor <editor>",
  "Specify the editor to configure for MCP.",
).choices(SupportedEditors);

export const configScopeOption = new Option(
  "-s, --scope <scope>",
  "Specify whether to use local or global configuration.",
).choices(["local", "global"]);

export const rulesFormatOption = new Option(
  "-f, --format <format>",
  "Format to copy rules in",
)
  .choices(["cursor", "copilot"])
  .default("cursor");

export const yesOption = new Option(
  "-y, --yes",
  "Skip confirmation prompts and overwrite existing files without asking.",
);

export const jsonOption = new Option(
  "--json",
  "Print results as JSON on stdout (status messages go to stderr).",
);

export const envOption = new Option(
  "-e, --env <env>",
  "Environment ID or name. Defaults to the app's production environment.",
);

/**
 * An exact environment ID for entity mutations. With an app ID and no org pin
 * the CLI skips loading the app, so keys with only write scopes work.
 */
export const envIdOption = new Option(
  "--env-id <envId>",
  "Exact environment ID. With an app ID, sends the change without loading the app first, so API keys with only write scopes work.",
)
  .argParser(nonBlank("environment ID"))
  .conflicts("env");

export const changeMessageOption = new Option(
  "-m, --message <message>",
  "Reason for the change, recorded in the flag's history.",
);

const looksLikeOption = (value: string) => /^--?[a-zA-Z]/.test(value);

/**
 * Make every command fail on arguments Commander would otherwise misread:
 *
 * - Extra positional arguments are ignored by default, so a stray environment
 *   name on `users delete alice staging` would be dropped and the production
 *   user deleted.
 * - An option that needs a value takes the next token even when it is another
 *   option, so `--message $REASON --env staging` with an unset REASON would
 *   swallow `--env` and change production instead. The error doesn't echo the
 *   token, which may be a secret such as `--api-key=...`.
 */
export function strictParsing(command: Command, root = command) {
  command.allowExcessArguments(false);
  for (const option of command.options) {
    // Options are shared between commands: wrap each one once.
    if (!option.required || strictOptions.has(option)) continue;
    strictOptions.add(option);
    const parse = option.parseArg;
    option.argParser((value: string, previous: unknown) => {
      if (looksLikeOption(value)) {
        root.error(
          `error: option '${option.flags}' is missing its value (the next argument is another option).`,
        );
      }
      return parse ? parse(value, previous) : value;
    });
  }
  command.commands.forEach((sub) => strictParsing(sub, root));
}

const strictOptions = new WeakSet<Option>();
