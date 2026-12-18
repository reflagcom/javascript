import { Command } from "commander";

import { configStore } from "../stores/config.js";
import type { TypeFormat } from "../utils/constants.js";
import { handleError } from "../utils/errors.js";
import {
  appIdOption,
  flagKeyOption,
  legacyAppIdOption,
  flagNameArgument,
  typesFormatOption,
  typesOutOption,
} from "../utils/options.js";
import { isJsonOutput } from "../utils/output.js";
import { createFlagAction, generateTypesAction } from "./flags.js";
import { initAction } from "./init.js";

type NewArgs = {
  appId?: string;
  out?: string;
  format?: TypeFormat;
  key?: string;
};

export const newAction = async (
  name: string | undefined,
  { appId, out, format, key }: NewArgs,
) => {
  if (isJsonOutput()) {
    handleError(
      new Error(
        "`new` doesn't support --json. Use `flags create` and `flags types`, which do.",
      ),
      "New",
    );
  }
  if (!configStore.getConfigPath()) {
    await initAction({ appId });
  }
  configStore.setConfig({
    appId,
    typesOutput: out ? [{ path: out, format: format || "react" }] : undefined,
  });
  await createFlagAction(name, { key });
  await generateTypesAction();
};

export function registerNewCommand(cli: Command) {
  cli
    .command("new")
    .description(
      "Initialize the Reflag CLI if needed, create a new flag, and generate types.",
    )
    .addOption(appIdOption)
    .addOption(legacyAppIdOption)
    .addOption(typesOutOption)
    .addOption(typesFormatOption)
    .addOption(flagKeyOption)
    .addArgument(flagNameArgument)
    .action(newAction);
}
