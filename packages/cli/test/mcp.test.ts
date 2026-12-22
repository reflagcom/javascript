import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { select } from "@inquirer/prompts";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { mcpAction } from "../commands/mcp.js";
import { resolveConfigPath } from "../services/mcp.js";

const MCP_URL = "https://app.reflag.example/api/mcp";

vi.mock("@inquirer/prompts", () => ({ select: vi.fn() }));
vi.mock("../stores/config.js", () => ({
  configStore: {
    getConfig: () => ({ apiUrl: "https://app.reflag.example/api" }),
    getProjectPath: () => "/project",
  },
}));
vi.mock("../services/mcp.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/mcp.js")>()),
  resolveConfigPath: vi.fn(),
}));

let dir: string;
let configPath: string;

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  dir = await mkdtemp(join(tmpdir(), "reflag-mcp-"));
  configPath = join(dir, "claude_desktop_config.json");
  vi.mocked(resolveConfigPath).mockImplementation((_editor, local) =>
    local ? undefined : configPath,
  );
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

const readConfig = async () => JSON.parse(await readFile(configPath, "utf-8"));

it("writes an mcp-remote stdio bridge for Claude Desktop", async () => {
  await writeFile(
    configPath,
    JSON.stringify({ mcpServers: { other: { command: "other" } } }),
  );

  await mcpAction({ editor: "claude" });

  expect(await readConfig()).toEqual({
    mcpServers: {
      other: { command: "other" },
      Reflag: { command: "npx", args: ["-y", "mcp-remote", MCP_URL] },
    },
  });
  expect(select).not.toHaveBeenCalled();
  const output = vi.mocked(console.log).mock.calls.flat().join("\n");
  expect(output).toContain("restart Claude Desktop");
  expect(output).toContain("Settings → Connectors");
});

it.each([
  { url: MCP_URL },
  { command: "npx", args: ["-y", "mcp-remote", MCP_URL] },
])(
  "recognizes an existing Claude Desktop entry shaped like %j",
  async (entry) => {
    await writeFile(
      configPath,
      JSON.stringify({ mcpServers: { flags: entry, other: { url: "x" } } }),
    );
    vi.mocked(select).mockResolvedValueOnce("flags");

    await mcpAction({ editor: "claude" });

    const choices = vi.mocked(select).mock.calls[0][0].choices as {
      value: string;
    }[];
    expect(choices.map((c) => c.value)).toEqual(["add_new", "flags"]);
    expect((await readConfig()).mcpServers).toEqual({
      flags: { command: "npx", args: ["-y", "mcp-remote", MCP_URL] },
      other: { url: "x" },
    });
  },
);

it("keeps writing a url entry for other editors", async () => {
  await mcpAction({ editor: "windsurf" });

  expect(await readConfig()).toEqual({
    mcpServers: { Reflag: { url: MCP_URL } },
  });
});
