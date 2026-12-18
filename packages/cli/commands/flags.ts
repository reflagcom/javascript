import { relative } from "node:path";

import { input } from "@inquirer/prompts";
import chalk from "chalk";
import { Command, InvalidArgumentError } from "commander";

import type { UpdateFlagRequest } from "@reflag/management-sdk";

import { App, getApp, resolveEnvironment } from "../services/apps.js";
import {
  createFlag,
  getFlag,
  getFlagTargeting,
  listFlags,
  listFlagValues,
  updateFlag,
} from "../services/flags.js";
import { configStore } from "../stores/config.js";
import {
  handleError,
  MissingAppIdError,
  MissingEnvIdError,
} from "../utils/errors.js";
import {
  genFlagKey,
  genTypes,
  indentLines,
  KeyFormatPatterns,
  writeTypesToFile,
} from "../utils/gen.js";
import {
  appIdOption,
  changeMessageOption,
  envOption,
  flagKeyOption,
  flagNameArgument,
  legacyAppIdOption,
  typesFormatOption,
  typesOutOption,
} from "../utils/options.js";
import { info, printResult, step } from "../utils/output.js";
import { baseUrlSuffix, flagUrl } from "../utils/urls.js";

/** Load the configured app, exiting with a helpful error if none is set. */
export async function requireApp(tag: string): Promise<App> {
  const appId = configStore.getConfig("appId");
  if (!appId) handleError(new MissingAppIdError(), tag);
  return step(tag, "Loading app...", () => getApp(appId));
}

/** Resolve a stage by ID or (case-insensitive) name. */
function resolveStageId(app: App, selector: string) {
  const needle = selector.trim().toLowerCase();
  const stage =
    app.stages.find(({ id }) => id === selector.trim()) ??
    app.stages.find(({ name }) => name.toLowerCase() === needle);
  if (!stage) {
    throw new Error(
      `Stage '${selector}' was not found. Available: ${app.stages
        .map(({ name }) => name)
        .join(", ")}.`,
    );
  }
  return stage.id;
}

type CreateFlagOptions = {
  key?: string;
  description?: string;
  stage?: string;
  permanent?: boolean;
  secret?: boolean;
};

export const createFlagAction = async (
  name: string | undefined,
  { key, description, stage, permanent, secret }: CreateFlagOptions,
) => {
  const tag = "Flags Create";
  const { baseUrl } = configStore.getConfig();
  const app = await requireApp(tag);

  try {
    info(
      `Creating flag for app ${chalk.cyan(app.name)} in ${chalk.cyan(app.org.name)}${baseUrlSuffix(baseUrl)}.`,
    );

    if (!name) {
      name = await input({
        message: "New flag name:",
        validate: (text) => text.length > 0 || "Name is required.",
      });
    }

    const keyValidator = KeyFormatPatterns[app.flagKeyFormat];
    if (!key) {
      key = await input({
        message: "New flag key:",
        default: genFlagKey(name, app.flagKeyFormat),
        validate: (str) => keyValidator.regex.test(str) || keyValidator.message,
      });
    } else if (!keyValidator.regex.test(key)) {
      throw new Error(`Invalid flag key '${key}': ${keyValidator.message}`);
    }

    const stageId = stage ? resolveStageId(app, stage) : undefined;
    const flagName = name;
    const flagKey = key;
    const flag = await step(
      tag,
      "Creating flag...",
      () =>
        createFlag(app.id, {
          name: flagName,
          key: flagKey,
          description,
          stageId,
          permanent,
          secret,
        }),
      (created) =>
        `Created flag ${chalk.cyan(created.name)} with key ${chalk.cyan(created.key)}.`,
    );

    const production = app.environments.find((e) => e.isProduction);
    printResult(flag, () => {
      if (production) {
        info(indentLines(chalk.magenta(flagUrl(baseUrl, production, flag))));
      }
    });
  } catch (error) {
    handleError(error, tag);
  }
};

export const listFlagsAction = async () => {
  const tag = "Flags List";
  const { baseUrl } = configStore.getConfig();
  const app = await requireApp(tag);

  const flags = await step(
    tag,
    `Loading flags of app ${chalk.cyan(app.name)}${baseUrlSuffix(baseUrl)}...`,
    () => listFlags(app.id),
  );

  printResult(flags, (data) =>
    data.map(({ key, name, flagType, stage, owner, stale, permanent }) => ({
      key,
      name,
      type: flagType,
      stage: stage?.name,
      owner: owner?.name ?? owner?.email,
      stale,
      permanent,
    })),
  );
};

export const getFlagAction = async (
  flagKey: string,
  { env }: { env?: string },
) => {
  const tag = "Flags Get";
  const app = await requireApp(tag);

  const result = await step(tag, "Loading flag...", async () => {
    const environment = resolveEnvironment(app, env);
    const flag = await getFlag(app.id, flagKey);
    const targeting =
      flag.flagType === "boolean"
        ? await getFlagTargeting(app.id, flag.key, environment.id)
        : undefined;
    return { flag, environment, targeting };
  });

  printResult(result, ({ flag, environment, targeting }) => {
    const { baseUrl } = configStore.getConfig();
    console.log(`${chalk.bold(flag.name)} ${chalk.gray(`(${flag.key})`)}`);
    if (flag.description) console.log(flag.description);
    const rows: [string, unknown][] = [
      ["ID", flag.id],
      ["Type", flag.flagType],
      ["Stage", flag.stage?.name],
      ["Owner", flag.owner?.name ?? flag.owner?.email],
      ["Permanent", flag.permanent],
      ["Stale", flag.stale],
      ["Opt-in", flag.optInEnabled],
      ["Created", flag.createdAt],
    ];
    if (targeting) {
      const targets = targeting.specificTargets["true"];
      rows.push(
        [`Targeting (${environment.name})`, targeting.targetingMode],
        ["Targeting version", targeting.version],
        ["Rules", targeting.effectiveRules.length],
        ["Targeted companies", targets?.companyIds.length ?? 0],
        ["Targeted users", targets?.userIds.length ?? 0],
      );
    }
    for (const [label, value] of rows) {
      if (value !== undefined) {
        console.log(`  ${chalk.gray(label.padEnd(26))} ${String(value)}`);
      }
    }
    console.log(
      indentLines(chalk.magenta(flagUrl(baseUrl, environment, flag))),
    );
  });
};

type UpdateFlagOptions = {
  name?: string;
  description?: string;
  owner?: string;
  permanent?: boolean;
  temporary?: boolean;
  secret?: boolean;
  optIn?: boolean;
  stage?: string;
};

export const updateFlagAction = async (
  flagKey: string,
  options: UpdateFlagOptions,
) => {
  const tag = "Flags Update";
  const app = await requireApp(tag);

  let update: UpdateFlagRequest;
  try {
    if (options.permanent && options.temporary) {
      throw new Error("Pass either --permanent or --temporary, not both.");
    }
    update = {
      name: options.name,
      // An empty string clears the field.
      description:
        options.description === undefined
          ? undefined
          : options.description || null,
      ownerUserId:
        options.owner === undefined ? undefined : options.owner || null,
      permanent: options.temporary ? false : options.permanent,
      secret: options.secret,
      optInEnabled: options.optIn,
      stageId: options.stage ? resolveStageId(app, options.stage) : undefined,
    };
  } catch (error) {
    handleError(error, tag);
  }

  const flag = await step(
    tag,
    `Updating flag ${chalk.cyan(flagKey)}...`,
    () => updateFlag(app.id, flagKey, update),
    `Updated flag ${chalk.cyan(flagKey)}.`,
  );
  printResult(flag);
};

const setTargetingAction =
  (mode: "everyone" | "none") =>
  async (
    flagKey: string,
    {
      env,
      message,
      expectedVersion,
    }: { env?: string; message?: string; expectedVersion?: number },
  ) => {
    const tag = mode === "everyone" ? "Flags Enable" : "Flags Disable";
    const app = await requireApp(tag);

    let envId: string;
    let envName: string;
    try {
      ({ id: envId, name: envName } = resolveEnvironment(app, env));
    } catch (error) {
      handleError(error, tag);
    }

    const verb = mode === "everyone" ? "Enabling" : "Disabling";
    const flag = await step(
      tag,
      `${verb} ${chalk.cyan(flagKey)} in ${chalk.cyan(envName)}...`,
      () =>
        updateFlag(app.id, flagKey, {
          targeting: {
            envId,
            mode,
            expectedVersion,
            changeDescription: message,
          },
        }),
      mode === "everyone"
        ? `Enabled ${chalk.cyan(flagKey)} for everyone in ${chalk.cyan(envName)}.`
        : `Disabled ${chalk.cyan(flagKey)} in ${chalk.cyan(envName)}.`,
    );
    printResult(flag);
  };

const setArchivedAction = (isArchived: boolean) => async (flagKey: string) => {
  const tag = isArchived ? "Flags Archive" : "Flags Unarchive";
  const app = await requireApp(tag);
  const flag = await step(
    tag,
    `${isArchived ? "Archiving" : "Unarchiving"} ${chalk.cyan(flagKey)}...`,
    () => updateFlag(app.id, flagKey, { isArchived }),
    `${isArchived ? "Archived" : "Unarchived"} ${chalk.cyan(flagKey)}.`,
  );
  printResult(flag);
};

export const generateTypesAction = async () => {
  const tag = "Flags Types";
  const { baseUrl, typesOutput } = configStore.getConfig();
  const app = await requireApp(tag);

  const productionIds = app.environments
    .filter((e) => e.isProduction)
    .map((e) => e.id);
  if (!productionIds.length) {
    handleError(new MissingEnvIdError(), tag);
  }

  const flags = await step(
    tag,
    `Loading flags of app ${chalk.cyan(app.name)}${baseUrlSuffix(baseUrl)}...`,
    () => listFlagValues(app.id, productionIds),
    `Loaded flags of app ${chalk.cyan(app.name)}${baseUrlSuffix(baseUrl)}.`,
  );

  const projectPath = configStore.getProjectPath();
  const written = await step(tag, "Generating flag types...", async () => {
    const paths: string[] = [];
    for (const output of typesOutput) {
      const types = genTypes(flags, output.format);
      const outPath = await writeTypesToFile(types, output.path, projectPath);
      info(
        `${chalk.green("✔")} Generated ${output.format} types in ${chalk.cyan(relative(projectPath, outPath))}.`,
      );
      paths.push(outPath);
    }
    return paths;
  });
  printResult({ files: written, flagCount: flags.length });
};

const parseNonNegativeInt = (value: string) => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new InvalidArgumentError("Expected a non-negative integer.");
  }
  return parsed;
};

export function registerFlagCommands(cli: Command) {
  const flagsCommand = new Command("flags").description(
    "Create, inspect and change flags.",
  );

  const withApp = (command: Command) =>
    command.addOption(appIdOption).addOption(legacyAppIdOption);

  withApp(
    flagsCommand
      .command("create")
      .description("Create a new Boolean flag.")
      .addOption(flagKeyOption)
      .option("-d, --description <text>", "Flag description.")
      .option("--stage <stage>", "Stage name or ID.")
      .option("--permanent", "Create a permanent flag instead of temporary.")
      .option("--secret", "Only make the flag available to server SDKs.")
      .addArgument(flagNameArgument)
      .action(createFlagAction),
  );

  withApp(
    flagsCommand
      .command("list")
      .alias("ls")
      .description("List active flags.")
      .action(listFlagsAction),
  );

  withApp(
    flagsCommand
      .command("get")
      .description("Show a flag and its targeting in an environment.")
      .argument("<flagKey>", "Flag key or ID.")
      .addOption(envOption)
      .action(getFlagAction),
  );

  withApp(
    flagsCommand
      .command("update")
      .description("Change a flag's settings.")
      .argument("<flagKey>", "Flag key.")
      .option("--name <name>", "New flag name.")
      .option("-d, --description <text>", 'New description ("" to clear).')
      .option("--owner <userId>", 'Owner\'s Reflag user ID ("" to clear).')
      .option("--stage <stage>", "Stage name or ID.")
      .option("--permanent", "Mark the flag permanent.")
      .option("--temporary", "Mark the flag temporary.")
      .option("--secret", "Only make the flag available to server SDKs.")
      .option("--no-secret", "Make the flag available to client SDKs too.")
      .option("--opt-in", "Enable end-user opt-in.")
      .option("--no-opt-in", "Disable end-user opt-in.")
      .action(updateFlagAction),
  );

  for (const [name, mode, description] of [
    ["enable", "everyone", "Target everyone in an environment."],
    [
      "disable",
      "none",
      "Target no one in an environment (saved targets and rules are kept).",
    ],
  ] as const) {
    withApp(
      flagsCommand
        .command(name)
        .description(`${description} Boolean flags only.`)
        .argument("<flagKey>", "Flag key.")
        .addOption(envOption)
        .addOption(changeMessageOption)
        .option(
          "--expected-version <version>",
          "Only apply if the targeting version still matches (see `flags get`).",
          parseNonNegativeInt,
        )
        .action(setTargetingAction(mode)),
    );
  }

  withApp(
    flagsCommand
      .command("archive")
      .description("Archive a flag in all environments.")
      .argument("<flagKey>", "Flag key.")
      .action(setArchivedAction(true)),
  );

  withApp(
    flagsCommand
      .command("unarchive")
      .description("Unarchive a flag in all environments.")
      .argument("<flagKey>", "Flag key.")
      .action(setArchivedAction(false)),
  );

  withApp(
    flagsCommand
      .command("types")
      .description("Generate flag types.")
      .addOption(typesOutOption)
      .addOption(typesFormatOption)
      .action(generateTypesAction),
  );

  // Update the config with the cli override values
  flagsCommand.hook("preAction", (_, command) => {
    const { appId, out, format } = command.opts();
    configStore.setConfig({
      appId,
      typesOutput: out ? [{ path: out, format: format || "react" }] : undefined,
    });
  });

  cli.addCommand(flagsCommand);
}
