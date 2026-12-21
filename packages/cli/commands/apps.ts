import chalk from "chalk";
import { Command } from "commander";

import { getApi } from "../services/api.js";
import { getApp, listApps, resolveEnvironment } from "../services/apps.js";
import { configStore } from "../stores/config.js";
import { handleError, MissingAppIdError } from "../utils/errors.js";
import { appIdOption, legacyAppIdOption } from "../utils/options.js";
import { printResult, step } from "../utils/output.js";
import { requireApp } from "./flags.js";

const truncate = (text: string, max = 40) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

export const listAppsAction = async () => {
  const tag = "Apps List";
  const baseUrl = configStore.getConfig("baseUrl");
  const apps = await step(
    tag,
    `Loading apps from ${chalk.cyan(baseUrl)}...`,
    async () => {
      const found = await listApps();
      if (!found.length) throw new Error("No apps found.");
      return found;
    },
  );

  printResult(apps, (data) =>
    data.map(({ name, id, org, demo }) => ({
      name: truncate(name),
      id,
      organization: truncate(org.name),
      orgId: org.id,
      demo,
    })),
  );
};

export const getAppAction = async (appIdArg: string | undefined) => {
  const tag = "Apps Get";
  const appId = appIdArg ?? configStore.getConfig("appId");
  if (!appId) handleError(new MissingAppIdError(), tag);

  const app = await step(tag, "Loading app...", () => getApp(appId));
  // Never print SDK secret keys unless asked (see `envs get --show-secret`).
  const environments = app.environments.map(
    ({ sdkAccess: _sdkAccess, ...env }) => env,
  );

  printResult({ ...app, environments }, (data) => {
    console.log(
      `${chalk.bold(data.name)} ${chalk.gray(`(${data.id})`)} in ${data.org.name} ${chalk.gray(`(${data.org.id})`)}`,
    );
    console.log(`  Flag key format: ${data.flagKeyFormat}`);
    console.log(chalk.bold("\nEnvironments"));
    console.table(
      data.environments.map(({ name, id, isProduction }) => ({
        name,
        id,
        production: isProduction,
      })),
    );
    console.log(chalk.bold("Stages"));
    console.table(data.stages.map(({ name, id }) => ({ name, id })));
    if (data.segments.length) {
      console.log(chalk.bold("Segments"));
      console.table(
        data.segments.map(({ name, id, type }) => ({ name, id, type })),
      );
    }
  });
};

export const listEnvironmentsAction = async () => {
  const tag = "Envs List";
  const app = await requireApp(tag);
  const { data } = await step(tag, "Loading environments...", () =>
    getApi().listEnvironments({ appId: app.id }),
  );
  printResult(data, (envs) =>
    envs.map(({ name, id, isProduction }) => ({
      name,
      id,
      production: isProduction,
    })),
  );
};

export const getEnvironmentAction = async (
  selector: string | undefined,
  { showSecret }: { showSecret?: boolean },
) => {
  const tag = "Envs Get";
  const app = await requireApp(tag);
  const env = await step(tag, "Loading environment...", async () => {
    const { id } = resolveEnvironment(app, selector);
    return getApi().getEnvironment({ appId: app.id, envId: id });
  });

  const result = showSecret
    ? env
    : {
        ...env,
        sdkAccess: { publishableKey: env.sdkAccess.publishableKey },
      };

  printResult(result, (data) => {
    console.log(`${chalk.bold(data.name)} ${chalk.gray(`(${data.id})`)}`);
    console.log(`  Production:      ${data.isProduction}`);
    console.log(`  Publishable key: ${data.sdkAccess.publishableKey}`);
    if ("secretKey" in data.sdkAccess) {
      console.log(`  Secret key:      ${data.sdkAccess.secretKey}`);
    } else {
      console.log(chalk.gray("  Secret key:      hidden (use --show-secret)"));
    }
  });
};

export function registerAppCommands(cli: Command) {
  const appsCommand = new Command("apps").description("Inspect apps.");

  appsCommand
    .command("list")
    .alias("ls")
    .description("List all available apps.")
    .action(listAppsAction);

  appsCommand
    .command("get")
    .description(
      "Show an app's environments, stages and segments. Defaults to the configured app.",
    )
    .argument("[appId]", "App ID.")
    .action(getAppAction);

  cli.addCommand(appsCommand);

  const envsCommand = new Command("envs").description(
    "Inspect the app's environments.",
  );

  envsCommand
    .command("list")
    .alias("ls")
    .description("List environments.")
    .addOption(appIdOption)
    .addOption(legacyAppIdOption)
    .action(listEnvironmentsAction);

  envsCommand
    .command("get")
    .description(
      "Show an environment and its SDK keys. Defaults to production.",
    )
    .argument("[env]", "Environment ID or name.")
    .option("--show-secret", "Also print the secret SDK key.")
    .addOption(appIdOption)
    .addOption(legacyAppIdOption)
    .action(getEnvironmentAction);

  envsCommand.hook("preAction", (_, command) => {
    configStore.setConfig({ appId: command.opts().appId });
  });

  cli.addCommand(envsCommand);
}
