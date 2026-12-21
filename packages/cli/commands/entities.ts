import { confirm } from "@inquirer/prompts";
import chalk from "chalk";
import { Command, InvalidArgumentError } from "commander";

import type { Schema0 } from "@reflag/management-sdk";

import { resolveEnvironment } from "../services/apps.js";
import {
  deleteEntity,
  EntityKind,
  getEntityFlags,
  updateEntityFlags,
  upsertEntity,
} from "../services/flags.js";
import { configStore } from "../stores/config.js";
import { handleError, MissingAppIdError } from "../utils/errors.js";
import {
  appIdOption,
  changeMessageOption,
  envIdOption,
  envOption,
  legacyAppIdOption,
} from "../utils/options.js";
import { info, isJsonOutput, printResult, step } from "../utils/output.js";
import { requireApp } from "./flags.js";

const labels = {
  company: { noun: "company", plural: "companies", title: "Companies" },
  user: { noun: "user", plural: "users", title: "Users" },
} as const;

/** Parse `key=value`; values that are valid JSON (numbers, booleans, objects) keep their type. */
export function parseAttribute(
  raw: string,
  previous: Record<string, Schema0> = {},
): Record<string, Schema0> {
  const separator = raw.indexOf("=");
  if (separator < 1) {
    throw new Error(`Invalid attribute '${raw}'. Use key=value.`);
  }
  const key = raw.slice(0, separator);
  const text = raw.slice(separator + 1);
  let value: Schema0 = text;
  try {
    value = JSON.parse(text);
  } catch {
    // Plain string.
  }
  assertExactNumbers(key, text, value);
  return { ...previous, [key]: value };
}

/**
 * JSON.parse rounds integers past 2^53 and turns 1e309 into Infinity (sent
 * as null). Refuse numbers that wouldn't be stored as typed.
 */
function assertExactNumbers(key: string, text: string, value: unknown) {
  const inexact = (v: unknown): boolean =>
    typeof v === "number"
      ? !Number.isFinite(v) || (Number.isInteger(v) && !Number.isSafeInteger(v))
      : typeof v === "object" && v !== null && Object.values(v).some(inexact);
  if (inexact(value)) {
    throw new InvalidArgumentError(
      `Attribute '${key}' has a number that can't be stored exactly: ${text}. Pass it as a JSON string instead, e.g. ${key}='"${text}"'.`,
    );
  }
}

async function resolveContext(tag: string, env?: string) {
  const app = await requireApp(tag);
  try {
    return { app, env: resolveEnvironment(app, env) };
  } catch (error) {
    handleError(error, tag);
  }
}

/** Where a mutation goes. `direct` targets were not checked against the app. */
type Target = {
  appId: string;
  appName?: string;
  envId: string;
  envLabel: string;
  direct: boolean;
};

/**
 * Resolve the app and environment for a mutation. With `--env-id`, an app ID
 * and no org pin, skip loading the app: the mutation endpoints accept keys
 * with only write scopes, but `GET /apps/{appId}` needs read access. Any other
 * selector (an environment name, the production default, or an org pin to
 * enforce) goes through the app as before.
 */
async function resolveTarget(
  tag: string,
  env?: string,
  envId?: string,
): Promise<Target> {
  if (envId === undefined) {
    const ctx = await resolveContext(tag, env);
    return {
      appId: ctx.app.id,
      appName: ctx.app.name,
      envId: ctx.env.id,
      envLabel: ctx.env.name,
      direct: false,
    };
  }

  const id = envId.trim();
  if (configStore.getConfig("orgId") === undefined) {
    const appId = configStore.getConfig("appId");
    if (!appId) handleError(new MissingAppIdError(), tag);
    return { appId, envId: id, envLabel: id, direct: true };
  }

  const app = await requireApp(tag);
  const match = app.environments.find((environment) => environment.id === id);
  if (!match) {
    handleError(
      new Error(
        `Environment ID '${id}' was not found in app '${app.name}'. Available: ${app.environments
          .map((environment) => `${environment.name} (${environment.id})`)
          .join(", ")}.`,
      ),
      tag,
    );
  }
  return {
    appId: app.id,
    appName: app.name,
    envId: match.id,
    envLabel: match.name,
    direct: false,
  };
}

/**
 * Run a mutation. For a direct target, explain that a 403 or 404 may come
 * from an unchecked app or environment ID.
 */
async function mutate<T>(target: Target, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (!target.direct || (status !== 403 && status !== 404)) throw error;
    throw new Error(
      `${(error as Error).message} Check the app ID '${target.appId}' and environment ID '${target.envId}', and that the API key has the scope this change needs.`,
    );
  }
}

function registerEntityCommands(cli: Command, kind: EntityKind) {
  const { noun, plural, title } = labels[kind];
  const command = new Command(plural).description(
    `Inspect and target ${plural}.`,
  );

  const withContext = (sub: Command) =>
    sub
      .addOption(envOption)
      .addOption(appIdOption)
      .addOption(legacyAppIdOption);
  const withMutationContext = (sub: Command) =>
    withContext(sub).addOption(envIdOption);

  withContext(
    command
      .command("flags")
      .description(
        `List flags and whether they are enabled for a ${noun}, using stored attributes.`,
      )
      .argument("<id>", `The ${noun}'s ID in your application.`)
      .action(async (id: string, { env }: { env?: string }) => {
        const tag = `${title} Flags`;
        const ctx = await resolveContext(tag, env);
        const flags = await step(
          tag,
          `Loading flags for ${noun} ${chalk.cyan(id)} in ${chalk.cyan(ctx.env.name)}...`,
          () => getEntityFlags(kind, ctx.app.id, ctx.env.id, id),
        );
        printResult(flags, (data) =>
          data.map(
            ({ key, name, value, specificTargetValue, lastCheckAt }) => ({
              key,
              name,
              enabled: value,
              targeted: specificTargetValue === true,
              lastCheck: lastCheckAt ?? undefined,
            }),
          ),
        );
      }),
  );

  withMutationContext(
    command
      .command("target")
      .description(
        `Give a ${noun} specific targeting for one or more Boolean flags, or remove it with --remove.`,
      )
      .argument("<id>", `The ${noun}'s ID in your application.`)
      .argument("<flagKeys...>", "Flag keys.")
      .option("--remove", "Remove the specific targeting instead of adding it.")
      .addOption(changeMessageOption)
      .action(
        async (
          id: string,
          flagKeys: string[],
          {
            env,
            envId,
            remove,
            message,
          }: {
            env?: string;
            envId?: string;
            remove?: boolean;
            message?: string;
          },
        ) => {
          const tag = `${title} Target`;
          const target = await resolveTarget(tag, env, envId);
          const result = await step(
            tag,
            `Updating targeting for ${noun} ${chalk.cyan(id)} in ${chalk.cyan(target.envLabel)}...`,
            () =>
              mutate(target, () =>
                updateEntityFlags(kind, target.appId, target.envId, id, {
                  updates: flagKeys.map((flagKey) => ({
                    flagKey,
                    specificTargetValue: remove ? null : true,
                  })),
                  changeDescription: message,
                }),
              ),
            `${remove ? "Removed" : "Added"} specific targeting for ${flagKeys.length} flag(s).`,
          );
          const changed = new Set(flagKeys);
          printResult(result, ({ data }) =>
            data
              .filter(({ key }) => changed.has(key))
              .map(({ key, value, specificTargetValue }) => ({
                key,
                enabled: value,
                targeted: specificTargetValue === true,
              })),
          );
        },
      ),
  );

  withMutationContext(
    command
      .command("upsert")
      .description(
        `Create or update a ${noun} and merge its attributes, as SDK tracking would.`,
      )
      .argument("<id>", `The ${noun}'s ID in your application.`)
      .option("--name <name>", `The ${noun}'s display name.`)
      .option(
        "--attribute <key=value>",
        "Attribute to set; repeatable. JSON values (numbers, true, null) keep their type.",
        parseAttribute,
      )
      .action(
        async (
          id: string,
          {
            env,
            envId,
            name,
            attribute,
          }: {
            env?: string;
            envId?: string;
            name?: string;
            attribute?: Record<string, Schema0>;
          },
        ) => {
          const tag = `${title} Upsert`;
          const target = await resolveTarget(tag, env, envId);
          const result = await step(
            tag,
            `Saving ${noun} ${chalk.cyan(id)} in ${chalk.cyan(target.envLabel)}...`,
            () =>
              mutate(target, () =>
                upsertEntity(kind, target.appId, target.envId, id, {
                  name,
                  attributes: attribute,
                }),
              ),
            `Saved ${noun} ${chalk.cyan(id)}.`,
          );
          printResult(result);
        },
      ),
  );

  const deleteCommand = withMutationContext(
    command
      .command("delete")
      .description(`Delete a ${noun} and its data from an environment.`)
      .argument("<id>", `The ${noun}'s ID in your application.`)
      .option("-y, --yes", "Skip the confirmation prompt."),
  );
  if (kind === "company") {
    deleteCommand.option("--delete-users", "Also delete the company's users.");
  }
  deleteCommand.action(
    async (
      id: string,
      {
        env,
        envId,
        yes,
        deleteUsers,
      }: {
        env?: string;
        envId?: string;
        yes?: boolean;
        deleteUsers?: boolean;
      },
    ) => {
      const tag = `${title} Delete`;
      const target = await resolveTarget(tag, env, envId);
      if (!yes) {
        if (!process.stdin.isTTY || isJsonOutput()) {
          handleError(
            new Error("Refusing to delete without confirmation. Pass --yes."),
            tag,
          );
        }
        const confirmed = await confirm({
          message: target.direct
            ? `Delete ${noun} ${id}${deleteUsers ? " and its users" : ""} from environment ${target.envId} in app ${target.appId}?`
            : `Delete ${noun} ${id}${deleteUsers ? " and its users" : ""} from ${target.envLabel} in ${target.appName}?`,
          default: false,
        }).catch((error) => handleError(error, tag));
        if (!confirmed) {
          info("Nothing deleted.");
          return;
        }
      }
      await step(
        tag,
        `Deleting ${noun} ${chalk.cyan(id)}...`,
        () =>
          mutate(target, () =>
            deleteEntity(kind, target.appId, target.envId, id, {
              deleteUsers,
            }),
          ),
        `Deleted ${noun} ${chalk.cyan(id)} from ${chalk.cyan(target.envLabel)}.`,
      );
      printResult({ deleted: id, environment: target.envId });
    },
  );

  command.hook("preAction", (_, sub) => {
    configStore.setConfig({ appId: sub.opts().appId });
  });

  cli.addCommand(command);
}

export function registerEntityCommandGroups(cli: Command) {
  registerEntityCommands(cli, "company");
  registerEntityCommands(cli, "user");
}
