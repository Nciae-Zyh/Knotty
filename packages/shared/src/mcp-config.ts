import { buildMcpHttpUrl, DEFAULT_DAEMON_URL } from './protocol.js';

export type McpClientId = 'antigravity' | 'claudeDesktop' | 'claudeCode' | 'cursor';

export interface BuildMcpClientConfigsOptions {
  mcpCliPath: string;
  daemonUrl?: string;
  serverName?: string;
}

export interface McpClientConfigEntry {
  client: McpClientId;
  label: string;
  configPathHint: string;
  stdioConfig: Record<string, unknown>;
  stdioJson: string;
  httpConfig: Record<string, unknown> | null;
  httpJson: string | null;
  cliCommands: {
    stdio?: string;
    http?: string;
  } | null;
  notes: string;
}

export interface McpClientConfigs {
  serverName: string;
  daemonUrl: string;
  mcpHttpUrl: string;
  mcpCliPath: string;
  antigravity: McpClientConfigEntry;
  claudeDesktop: McpClientConfigEntry;
  claudeCode: McpClientConfigEntry;
  cursor: McpClientConfigEntry;
}

function prettyJson(value: Record<string, unknown>): string {
  return JSON.stringify(value, null, 2);
}

function quoteShellArg(value: string): string {
  if (/^[A-Za-z0-9_./:@-]+$/.test(value)) {
    return value;
  }
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function buildMcpClientConfigs(
  options: BuildMcpClientConfigsOptions,
): McpClientConfigs {
  const serverName = options.serverName?.trim() || 'knotty';
  const daemonUrl = (options.daemonUrl?.trim() || DEFAULT_DAEMON_URL).replace(/\/+$/, '');
  const mcpHttpUrl = buildMcpHttpUrl(daemonUrl);
  const mcpCliPath = options.mcpCliPath;

  const stdioServerBlock = {
    command: 'node',
    args: [mcpCliPath],
    env: {
      KNOTTY_DAEMON_URL: daemonUrl,
    },
  };

  const antigravityStdio = {
    mcpServers: {
      [serverName]: stdioServerBlock,
    },
  };
  const antigravityHttp = {
    mcpServers: {
      [serverName]: {
        serverUrl: mcpHttpUrl,
      },
    },
  };

  const claudeDesktopStdio = {
    mcpServers: {
      [serverName]: stdioServerBlock,
    },
  };

  const claudeCodeStdio = {
    mcpServers: {
      [serverName]: {
        type: 'stdio',
        ...stdioServerBlock,
      },
    },
  };
  const claudeCodeHttp = {
    mcpServers: {
      [serverName]: {
        type: 'http',
        url: mcpHttpUrl,
      },
    },
  };

  const cursorStdio = {
    mcpServers: {
      [serverName]: stdioServerBlock,
    },
  };
  const cursorHttp = {
    mcpServers: {
      [serverName]: {
        url: mcpHttpUrl,
      },
    },
  };

  return {
    serverName,
    daemonUrl,
    mcpHttpUrl,
    mcpCliPath,
    antigravity: {
      client: 'antigravity',
      label: 'Antigravity',
      configPathHint: '~/.gemini/config/mcp_config.json',
      stdioConfig: antigravityStdio,
      stdioJson: prettyJson(antigravityStdio),
      httpConfig: antigravityHttp,
      httpJson: prettyJson(antigravityHttp),
      cliCommands: {
        stdio: `agy mcp add --env KNOTTY_DAEMON_URL=${quoteShellArg(daemonUrl)} ${quoteShellArg(serverName)} -- node ${quoteShellArg(mcpCliPath)}`,
        http: `agy mcp add --type http ${quoteShellArg(serverName)} ${quoteShellArg(mcpHttpUrl)}`,
      },
      notes:
        'Shared by Antigravity Desktop and agy CLI (~/.gemini/config/mcp_config.json). Supports both local stdio and live Streamable HTTP.',
    },
    claudeDesktop: {
      client: 'claudeDesktop',
      label: 'Claude Desktop',
      configPathHint:
        '~/Library/Application Support/Claude/claude_desktop_config.json',
      stdioConfig: claudeDesktopStdio,
      stdioJson: prettyJson(claudeDesktopStdio),
      httpConfig: null,
      httpJson: null,
      cliCommands: null,
      notes:
        'Paste into claude_desktop_config.json and restart Claude Desktop to connect over stdio.',
    },
    claudeCode: {
      client: 'claudeCode',
      label: 'Claude Code',
      configPathHint: '.mcp.json (project) or ~/.claude.json (user)',
      stdioConfig: claudeCodeStdio,
      stdioJson: prettyJson(claudeCodeStdio),
      httpConfig: claudeCodeHttp,
      httpJson: prettyJson(claudeCodeHttp),
      cliCommands: {
        stdio: `claude mcp add ${quoteShellArg(serverName)} -e KNOTTY_DAEMON_URL=${quoteShellArg(daemonUrl)} -- node ${quoteShellArg(mcpCliPath)}`,
        http: `claude mcp add --transport http ${quoteShellArg(serverName)} ${quoteShellArg(mcpHttpUrl)}`,
      },
      notes:
        'Run either CLI command or add to .mcp.json. Streamable HTTP connects directly to the running Knotty daemon.',
    },
    cursor: {
      client: 'cursor',
      label: 'Cursor',
      configPathHint: '~/.cursor/mcp.json (global) or .cursor/mcp.json (project)',
      stdioConfig: cursorStdio,
      stdioJson: prettyJson(cursorStdio),
      httpConfig: cursorHttp,
      httpJson: prettyJson(cursorHttp),
      cliCommands: null,
      notes:
        'Paste into Cursor mcp.json. Both stdio and Streamable HTTP transports are supported.',
    },
  };
}
