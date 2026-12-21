import { resolvePath } from "../utils/file.js";

export const SupportedEditors = [
  "cursor",
  "vscode",
  "claude",
  "windsurf",
] as const;
export type SupportedEditor = (typeof SupportedEditors)[number];

type ConfigPaths = {
  name: string;
  global:
    | {
        mac: string;
        windows: string;
        linux?: string;
      }
    | string;
  local?: string;
};

export const ConfigPaths: Record<SupportedEditor, ConfigPaths> = {
  cursor: {
    name: "Cursor",
    global: "~/.cursor/mcp.json",
    local: ".cursor/mcp.json",
  },
  vscode: {
    name: "Visual Studio Code",
    global: {
      mac: "~/Library/Application Support/Code/User/settings.json",
      linux: "~/.config/Code/User/settings.json",
      windows: "@/Code/User/settings.json",
    },
    local: ".vscode/mcp.json",
  },
  claude: {
    name: "Claude Desktop",
    global: {
      mac: "~/Library/Application Support/Claude/claude_desktop_config.json",
      windows: "@/Claude/claude_desktop_config.json",
      linux: "~/.config/Claude/claude_desktop_config.json",
    },
  },
  windsurf: {
    name: "Windsurf",
    global: "~/.codeium/windsurf/mcp_config.json",
  },
};

export function resolveConfigPath(editor: SupportedEditor, local = false) {
  const editorConfig = ConfigPaths[editor];
  const paths = local ? editorConfig.local : editorConfig.global;

  if (!paths) return undefined;

  if (typeof paths === "string") {
    return resolvePath(paths);
  }

  // eslint-disable-next-line @typescript-eslint/switch-exhaustiveness-check
  switch (process.platform) {
    case "darwin":
      return resolvePath(paths.mac);
    case "win32":
      return resolvePath(paths.windows);
    case "linux":
      return paths.linux ? resolvePath(paths.linux) : undefined;
    default:
      return undefined;
  }
}

export function getServersConfig(
  editorConfig: any,
  selectedEditor: SupportedEditor,
  configPathType: "global" | "local",
) {
  if (selectedEditor === "vscode") {
    if (configPathType === "global") {
      editorConfig.mcp = editorConfig.mcp || {};
      editorConfig.mcp.servers = editorConfig.mcp.servers || {};
      return editorConfig.mcp.servers;
    } else {
      editorConfig.servers = editorConfig.servers || {};
      return editorConfig.servers;
    }
  }
  editorConfig.mcpServers = editorConfig.mcpServers || {};
  return editorConfig.mcpServers;
}

/**
 * Builds the MCP server entry to write for an editor. Claude Desktop's config
 * file only runs local stdio servers, so it gets a `mcp-remote` bridge to the
 * remote server; the other editors connect to the URL directly.
 */
export function buildServerEntry(editor: SupportedEditor, mcpUrl: string) {
  if (editor === "claude") {
    return { command: "npx", args: ["-y", "mcp-remote", mcpUrl] };
  }
  return { url: mcpUrl };
}

/**
 * Whether an existing server entry is a Reflag one: named after Reflag, or
 * pointing at the MCP URL either directly (`url`) or through a stdio bridge
 * (`args`).
 */
export function isReflagEntry(key: string, entry: unknown, mcpUrl: string) {
  if (/reflag/i.test(key)) return true;
  if (!entry || typeof entry !== "object") return false;
  const { url, args } = entry as { url?: unknown; args?: unknown };
  return url === mcpUrl || (Array.isArray(args) && args.includes(mcpUrl));
}
