import { Command, CommanderError } from "commander";
import { beforeEach, expect, it, vi } from "vitest";

import { registerEntityCommandGroups } from "../commands/entities.js";
import { registerFlagCommands } from "../commands/flags.js";
import { deleteEntity, updateFlag, upsertEntity } from "../services/flags.js";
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
vi.mock("../stores/config.js", () => ({
  configStore: {
    getConfig: (key?: string) => {
      const config = { appId: "app", baseUrl: "https://app.example.com" };
      return key ? config[key as keyof typeof config] : config;
    },
    setConfig: () => undefined,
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
});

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
