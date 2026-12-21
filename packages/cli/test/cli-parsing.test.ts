import { confirm } from "@inquirer/prompts";
import { Command, CommanderError } from "commander";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { registerEntityCommandGroups } from "../commands/entities.js";
import { registerFlagCommands } from "../commands/flags.js";
import { getApp } from "../services/apps.js";
import {
  deleteEntity,
  updateEntityFlags,
  updateFlag,
  upsertEntity,
} from "../services/flags.js";
import {
  apiKeyOption,
  baseUrlOption,
  strictParsing,
} from "../utils/options.js";

vi.mock("../services/flags.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/flags.js")>()),
  updateFlag: vi.fn(),
  upsertEntity: vi.fn(),
  deleteEntity: vi.fn(),
  updateEntityFlags: vi.fn(async () => ({ data: [] })),
}));
vi.mock("@inquirer/prompts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@inquirer/prompts")>()),
  confirm: vi.fn(),
}));
vi.mock("../services/apps.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/apps.js")>()),
  getApp: vi.fn(async () => ({
    id: "app",
    name: "App",
    environments: [
      { id: "env-prod", name: "Production", isProduction: true },
      { id: "env-stg", name: "Staging", isProduction: false },
    ],
  })),
}));
const config = vi.hoisted(() => ({
  values: {} as Record<string, string | undefined>,
}));
vi.mock("../stores/config.js", () => ({
  configStore: {
    getConfig: (key?: string) => (key ? config.values[key] : config.values),
    setConfig: (values: Record<string, string | undefined>) => {
      for (const [key, value] of Object.entries(values)) {
        if (value !== undefined) config.values[key] = value;
      }
    },
  },
}));

function cli() {
  const program = new Command().exitOverride();
  program.configureOutput({ writeErr: (text) => errors.push(text) });
  program.addOption(baseUrlOption).addOption(apiKeyOption);
  registerFlagCommands(program);
  registerEntityCommandGroups(program);
  strictParsing(program);
  for (const command of program.commands) {
    command.exitOverride();
    command.commands.forEach((sub) => sub.exitOverride());
  }
  return program;
}

const run = (...args: string[]) => cli().parseAsync(args, { from: "user" });

let errors: string[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  errors = [];
  config.values = { appId: "app", baseUrl: "https://app.example.com" };
});

afterEach(() => vi.restoreAllMocks());

/** Make handleError's process.exit throw, and collect what it printed. */
function captureExit() {
  const printed: string[] = [];
  vi.spyOn(console, "error").mockImplementation((...args) => {
    printed.push(args.join(" "));
  });
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`exit ${code}`);
  });
  return printed;
}

it("refuses a missing --message that would swallow --env", async () => {
  await expect(
    run("flags", "enable", "beta", "--message", "--env=staging"),
  ).rejects.toThrow(CommanderError);
  await expect(
    run("flags", "disable", "beta", "--message", "--env", "staging"),
  ).rejects.toThrow(CommanderError);
  expect(updateFlag).not.toHaveBeenCalled();
});

it("refuses extra positional arguments", async () => {
  await expect(
    run("flags", "enable", "beta", "staging", "--message", "why"),
  ).rejects.toThrow(/too many arguments/);
  expect(updateFlag).not.toHaveBeenCalled();
});

it("still accepts ordinary messages", async () => {
  vi.mocked(updateFlag).mockResolvedValue({ key: "beta" } as never);
  await run("flags", "enable", "beta", "--env", "staging", "-m", "- rollout");
  expect(updateFlag).toHaveBeenCalledWith(
    "app",
    "beta",
    expect.objectContaining({
      targeting: expect.objectContaining({
        envId: "env-stg",
        changeDescription: "- rollout",
      }),
    }),
  );
});

it("refuses other missing values that would swallow an option", async () => {
  await expect(
    run("users", "upsert", "alice", "--name", "--env=staging"),
  ).rejects.toThrow(CommanderError);
  await expect(
    run("users", "upsert", "alice", "--attribute", "--env=staging"),
  ).rejects.toThrow(CommanderError);
  await expect(
    run("flags", "update", "beta", "--description", "--secret"),
  ).rejects.toThrow(CommanderError);
  expect(upsertEntity).not.toHaveBeenCalled();
  expect(updateFlag).not.toHaveBeenCalled();
});

it("doesn't echo a swallowed secret", async () => {
  await expect(
    run("--base-url", "--api-key=secret-key", "flags", "list"),
  ).rejects.toThrow(CommanderError);
  expect(errors.join("")).toContain("--base-url");
  expect(errors.join("")).not.toContain("secret-key");
});

it("refuses an empty --api-key instead of using the personal login", async () => {
  for (const args of [["--api-key", ""], ["--api-key=  "]]) {
    await expect(
      run(...args, "users", "delete", "alice", "--yes"),
    ).rejects.toThrow("The API key is empty");
  }
  expect(deleteEntity).not.toHaveBeenCalled();
});

it("refuses blank URLs and expected versions", async () => {
  for (const args of [
    ["--api-url", "", "users", "delete", "alice", "--yes"],
    ["--base-url=", "users", "delete", "alice", "--yes"],
    ["flags", "enable", "beta", "--expected-version", ""],
    ["flags", "enable", "beta", "--expected-version= "],
  ]) {
    await expect(run(...args)).rejects.toThrow(CommanderError);
  }
  expect(deleteEntity).not.toHaveBeenCalled();
  expect(updateFlag).not.toHaveBeenCalled();
});

it("still accepts an explicit version 0", async () => {
  vi.mocked(updateFlag).mockResolvedValue({ key: "beta" } as never);
  await run("flags", "enable", "beta", "--expected-version", "0");
  expect(updateFlag).toHaveBeenCalledWith(
    "app",
    "beta",
    expect.objectContaining({
      targeting: expect.objectContaining({ expectedVersion: 0 }),
    }),
  );
});

it("sends mutations with --env-id directly, without loading the app", async () => {
  await run(
    "users",
    "upsert",
    "alice",
    "--env-id",
    "env-direct",
    "--name",
    "A",
  );
  expect(upsertEntity).toHaveBeenCalledWith(
    "user",
    "app",
    "env-direct",
    "alice",
    {
      name: "A",
      attributes: undefined,
    },
  );

  await run("companies", "delete", "acme", "--env-id", "env-direct", "--yes");
  expect(deleteEntity).toHaveBeenCalledWith(
    "company",
    "app",
    "env-direct",
    "acme",
    { deleteUsers: undefined },
  );

  await run("users", "target", "alice", "beta", "--env-id=env-direct");
  expect(updateEntityFlags).toHaveBeenCalledWith(
    "user",
    "app",
    "env-direct",
    "alice",
    expect.objectContaining({
      updates: [{ flagKey: "beta", specificTargetValue: true }],
    }),
  );

  await run("users", "upsert", "bob", "--env-id", "env-other", "-a", "app-2");
  expect(upsertEntity).toHaveBeenLastCalledWith(
    "user",
    "app-2",
    "env-other",
    "bob",
    expect.anything(),
  );
  expect(getApp).not.toHaveBeenCalled();
});

it("still resolves --env and the production default through the app", async () => {
  await run("users", "upsert", "alice", "--env", "staging");
  expect(upsertEntity).toHaveBeenLastCalledWith(
    "user",
    "app",
    "env-stg",
    "alice",
    expect.anything(),
  );
  // An ID passed to --env is still checked against the app.
  await run("users", "upsert", "alice", "--env", "env-stg");
  await run("companies", "delete", "acme", "--yes");
  expect(deleteEntity).toHaveBeenLastCalledWith(
    "company",
    "app",
    "env-prod",
    "acme",
    expect.anything(),
  );
  expect(getApp).toHaveBeenCalledTimes(3);
});

it("checks --env-id against the app when an organization is pinned", async () => {
  config.values.orgId = "org-1";
  await run("users", "upsert", "alice", "--env-id", "env-stg");
  expect(getApp).toHaveBeenCalledWith("app");
  expect(upsertEntity).toHaveBeenLastCalledWith(
    "user",
    "app",
    "env-stg",
    "alice",
    expect.anything(),
  );

  const printed = captureExit();
  // Names don't match --env-id.
  await expect(
    run("users", "upsert", "alice", "--env-id", "Staging"),
  ).rejects.toThrow("exit 1");
  expect(printed.join("\n")).toContain(
    "Environment ID 'Staging' was not found",
  );
  expect(upsertEntity).toHaveBeenCalledTimes(1);
});

it("refuses --env together with --env-id, or a blank --env-id", async () => {
  await expect(
    run("users", "upsert", "alice", "--env", "staging", "--env-id", "env-stg"),
  ).rejects.toThrow(CommanderError);
  await expect(run("users", "upsert", "alice", "--env-id", "")).rejects.toThrow(
    "The environment ID is empty",
  );
  expect(upsertEntity).not.toHaveBeenCalled();
});

it("requires an app ID for --env-id", async () => {
  config.values.appId = undefined;
  const printed = captureExit();
  await expect(
    run("users", "upsert", "alice", "--env-id", "env-direct"),
  ).rejects.toThrow("exit 1");
  expect(printed.join("\n")).toContain("App ID is required");
  expect(upsertEntity).not.toHaveBeenCalled();
});

it("points at the IDs when a direct mutation is not found or forbidden", async () => {
  const printed = captureExit();
  vi.mocked(upsertEntity).mockRejectedValueOnce(
    Object.assign(new Error("Environment not found"), { status: 404 }),
  );
  await expect(
    run("users", "upsert", "alice", "--env-id", "env-typo"),
  ).rejects.toThrow("exit 1");
  expect(printed.join("\n")).toContain(
    "Environment not found Check the app ID 'app' and environment ID 'env-typo'",
  );
});

it("still confirms a direct delete, naming the environment ID", async () => {
  const tty = process.stdin.isTTY;
  process.stdin.isTTY = true;
  try {
    vi.mocked(confirm).mockResolvedValueOnce(false as never);
    await run("users", "delete", "alice", "--env-id", "env-direct");
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Delete user alice from environment env-direct in app app?",
      }),
    );
    expect(deleteEntity).not.toHaveBeenCalled();
  } finally {
    process.stdin.isTTY = tty;
  }

  const printed = captureExit();
  process.stdin.isTTY = false as never;
  try {
    await expect(
      run("users", "delete", "alice", "--env-id", "env-direct"),
    ).rejects.toThrow("exit 1");
  } finally {
    process.stdin.isTTY = tty;
  }
  expect(printed.join("\n")).toContain(
    "Refusing to delete without confirmation",
  );
  expect(deleteEntity).not.toHaveBeenCalled();
  expect(getApp).not.toHaveBeenCalled();
});
