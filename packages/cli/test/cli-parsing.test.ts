import { Command, CommanderError } from "commander";
import { beforeEach, expect, it, vi } from "vitest";

import { registerFlagCommands } from "../commands/flags.js";
import { updateFlag } from "../services/flags.js";
import { rejectExcessArguments } from "../utils/options.js";

vi.mock("../services/flags.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/flags.js")>()),
  updateFlag: vi.fn(),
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
  program.configureOutput({ writeErr: () => undefined });
  registerFlagCommands(program);
  rejectExcessArguments(program);
  for (const command of program.commands) {
    command.exitOverride();
    command.commands.forEach((sub) => sub.exitOverride());
  }
  return program;
}

const run = (...args: string[]) => cli().parseAsync(args, { from: "user" });

beforeEach(() => vi.clearAllMocks());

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
