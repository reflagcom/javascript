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
import { resolveOwner } from "../services/owner.js";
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
import { info, isJsonOutput, printResult, step } from "../utils/output.js";
import {
  describeRules,
  listValues,
  summarizeTargeting,
} from "../utils/targeting.js";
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
  owner?: string;
  permanent?: boolean;
  secret?: boolean;
};

export const createFlagAction = async (
  name: string | undefined,
  { key, description, stage, owner, permanent, secret }: CreateFlagOptions,
) => {
  const tag = "Flags Create";
  const { baseUrl } = configStore.getConfig();
  const app = await requireApp(tag);

  try {
    info(
      `Creating flag for app ${chalk.cyan(app.name)} in ${chalk.cyan(app.org.name)}${baseUrlSuffix(baseUrl)}.`,
    );

    if (!name && isJsonOutput()) {
      throw new Error("Pass the flag's name when using --json.");
    }
    if (!name) {
      name = await input({
        message: "New flag name:",
        validate: (text) => text.length > 0 || "Name is required.",
      });
    }

    const keyValidator = KeyFormatPatterns[app.flagKeyFormat];
    if (!key && isJsonOutput()) {
      key = genFlagKey(name, app.flagKeyFormat);
    } else if (!key) {
      key = await input({
        message: "New flag key:",
        default: genFlagKey(name, app.flagKeyFormat),
        validate: (str) => keyValidator.regex.test(str) || keyValidator.message,
      });
    } else if (!keyValidator.regex.test(key)) {
      throw new Error(`Invalid flag key '${key}': ${keyValidator.message}`);
    }

    const stageId = stage ? resolveStageId(app, stage) : undefined;
    const ownerFields = owner === undefined ? {} : await resolveOwner(owner);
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
          ...ownerFields,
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
    // Only safe fields: the SDK environment also carries its secret key.
    const selected = resolveEnvironment(app, env);
    const environment = {
      id: selected.id,
      name: selected.name,
      isProduction: selected.isProduction,
    };
    const flag = await getFlag(app.id, flagKey);
    if (flag.flagType !== "boolean") {
      return { flag, environment, targeting: undefined, environments: [] };
    }
    // Targeting for every environment, so the summary shows them side by side.
    const environments = await Promise.all(
      app.environments.map(async (e) => ({
        id: e.id,
        name: e.name,
        isProduction: e.isProduction,
        targeting: await getFlagTargeting(app.id, flag.key, e.id),
      })),
    );
    const targeting = environments.find(
      ({ id }) => id === environment.id,
    )?.targeting;
    return { flag, environment, targeting, environments };
  });

  printResult(result, ({ flag, environment, targeting, environments }) => {
    const { baseUrl } = configStore.getConfig();
    const row = (label: string, value: unknown) => {
      if (value === undefined || value === null || value === "") return;
      console.log(`  ${chalk.gray(label.padEnd(20))} ${String(value)}`);
    };
    const date = (value?: string | Date) =>
      value ? new Date(value).toISOString().replace(/\.\d+Z$/, "Z") : undefined;

    console.log(`${chalk.bold(flag.name)} ${chalk.gray(`(${flag.key})`)}`);
    if (flag.description) console.log(flag.description);
    console.log();
    row("ID", flag.id);
    row("Type", flag.flagType);
    row("Stage", flag.stage?.name);
    row(
      "Owner",
      flag.owner &&
        (flag.owner.name && flag.owner.email
          ? `${flag.owner.name} <${flag.owner.email}>`
          : (flag.owner.name ?? flag.owner.email)),
    );
    row("Lifecycle", flag.permanent ? "permanent" : "temporary");
    row("Archived", flag.archived ? "yes" : undefined);
    row("Opt-in", flag.optInEnabled ? "enabled" : "disabled");
    row("Stale", flag.stale ? "yes" : "no");
    row("Created", date(flag.createdAt));
    row("Rolled out to all", date(flag.rolledOutToEveryoneAt));
    row(
      "Last checked",
      date(flag.lastCheckAt) ??
        (flag.noRecentChecks ? "no recent checks" : undefined),
    );
    row("Last tracked", date(flag.lastTrackAt));
    if (flag.codeRefsCleanedUp) {
      row(
        "Code references",
        flag.codeRefsMarkedCleanAt
          ? `marked removed${flag.codeRefsMarkedCleanUserName ? ` by ${flag.codeRefsMarkedCleanUserName}` : ""} at ${date(flag.codeRefsMarkedCleanAt)}`
          : "removed (code scan)",
      );
    }

    if (environments.length) {
      console.log();
      console.log(chalk.bold("Environments"));
      for (const e of environments) {
        const marker = e.id === environment.id ? chalk.cyan("›") : " ";
        console.log(
          `${marker} ${chalk.gray(e.name.padEnd(20))} ${summarizeTargeting(e.targeting)}`,
        );
      }
    }

    if (targeting) {
      console.log();
      console.log(chalk.bold(`Targeting in ${environment.name}`));
      row("Mode", targeting.targetingMode);
      row("Version", targeting.version);
      row("Updated", date(targeting.updatedAt));
      // Saved targets only apply in "some" mode; they're compiled into the rules.
      const targets = targeting.specificTargets["true"];
      const inactive = targeting.targetingMode === "some" ? "" : " (inactive)";
      if (targets?.companyIds.length) {
        row(`Companies${inactive}`, listValues(targets.companyIds));
      }
      if (targets?.userIds.length) {
        row(`Users${inactive}`, listValues(targets.userIds));
      }
      const rules = describeRules(targeting);
      if (targeting.targetingMode === "some" && rules.length) {
        console.log(`  ${chalk.gray("Enabled when any of:")}`);
        for (const rule of rules) console.log(`    - ${rule}`);
      }
    } else if (flag.flagType !== "boolean") {
      console.log();
      console.log(
        chalk.gray(
          "Targeting details are only available for Boolean flags. Open the flag in Reflag to see its values.",
        ),
      );
    }

    console.log();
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
      permanent: options.temporary ? false : options.permanent,
      secret: options.secret,
      optInEnabled: options.optIn,
      ...(options.owner === undefined ? {} : await resolveOwner(options.owner)),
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
  // Number("") is 0, a real version: a blank value must not pass as one.
  const parsed = value.trim() ? Number(value) : NaN;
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
      .option(
        "--owner <owner>",
        "Owner's email (a member of the organization), `me`, or Reflag user ID.",
      )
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
      .option(
        "--owner <owner>",
        'Owner\'s email (a member of the organization), `me`, or Reflag user ID ("" to clear).',
      )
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
