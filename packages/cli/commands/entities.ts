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
import { handleError } from "../utils/errors.js";
import {
  appIdOption,
  changeMessageOption,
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

  withContext(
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
            remove,
            message,
          }: { env?: string; remove?: boolean; message?: string },
        ) => {
          const tag = `${title} Target`;
          const ctx = await resolveContext(tag, env);
          const result = await step(
            tag,
            `Updating targeting for ${noun} ${chalk.cyan(id)} in ${chalk.cyan(ctx.env.name)}...`,
            () =>
              updateEntityFlags(kind, ctx.app.id, ctx.env.id, id, {
                updates: flagKeys.map((flagKey) => ({
                  flagKey,
                  specificTargetValue: remove ? null : true,
                })),
                changeDescription: message,
              }),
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

  withContext(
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
            name,
            attribute,
          }: {
            env?: string;
            name?: string;
            attribute?: Record<string, Schema0>;
          },
        ) => {
          const tag = `${title} Upsert`;
          const ctx = await resolveContext(tag, env);
          const result = await step(
            tag,
            `Saving ${noun} ${chalk.cyan(id)} in ${chalk.cyan(ctx.env.name)}...`,
            () =>
              upsertEntity(kind, ctx.app.id, ctx.env.id, id, {
                name,
                attributes: attribute,
              }),
            `Saved ${noun} ${chalk.cyan(id)}.`,
          );
          printResult(result);
        },
      ),
  );

  const deleteCommand = withContext(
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
        yes,
        deleteUsers,
      }: { env?: string; yes?: boolean; deleteUsers?: boolean },
    ) => {
      const tag = `${title} Delete`;
      const ctx = await resolveContext(tag, env);
      if (!yes) {
        if (!process.stdin.isTTY || isJsonOutput()) {
          handleError(
            new Error("Refusing to delete without confirmation. Pass --yes."),
            tag,
          );
        }
        const confirmed = await confirm({
          message: `Delete ${noun} ${id}${deleteUsers ? " and its users" : ""} from ${ctx.env.name} in ${ctx.app.name}?`,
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
        () => deleteEntity(kind, ctx.app.id, ctx.env.id, id, { deleteUsers }),
        `Deleted ${noun} ${chalk.cyan(id)} from ${chalk.cyan(ctx.env.name)}.`,
      );
      printResult({ deleted: id, environment: ctx.env.id });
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
