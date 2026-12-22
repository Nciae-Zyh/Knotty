#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_DAEMON_HOST,
  DEFAULT_DAEMON_URL,
  DEFAULT_MCP_HTTP_PATH,
} from '@knotty/shared';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { KnottyBridgeClient } from './bridge-client.js';
import { createMcpHttpHandler } from './http-transport.js';
import { createKnottyMcpServer, KNOTTY_MCP_SERVER_VERSION } from './server.js';

export interface ParsedCliArgs {
  mode: 'stdio' | 'http';
  host: string;
  port: number;
  daemonUrl: string;
  help: boolean;
}

const DEFAULT_STANDALONE_HTTP_PORT = 47892;

function logStderr(message: string): void {
  process.stderr.write(`[knotty-mcp] ${message}\n`);
}

export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  let mode: 'stdio' | 'http' = 'stdio';
  let host = process.env.KNOTTY_MCP_HOST?.trim() || DEFAULT_DAEMON_HOST;
  let port = Number(process.env.KNOTTY_MCP_PORT) || DEFAULT_STANDALONE_HTTP_PORT;
  let daemonUrl = process.env.KNOTTY_DAEMON_URL?.trim() || DEFAULT_DAEMON_URL;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--http') {
      mode = 'http';
    } else if (arg === '--stdio') {
      mode = 'stdio';
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--port' || arg === '-p') {
      const next = argv[++i];
      const parsedPort = Number(next);
      if (!next || !Number.isInteger(parsedPort) || parsedPort < 0 || parsedPort > 65535) {
        throw new Error(`Invalid --port value: ${next ?? '(missing)'}`);
      }
      port = parsedPort;
    } else if (arg.startsWith('--port=')) {
      const val = arg.slice('--port='.length);
      const parsedPort = Number(val);
      if (!Number.isInteger(parsedPort) || parsedPort < 0 || parsedPort > 65535) {
        throw new Error(`Invalid --port value: ${val}`);
      }
      port = parsedPort;
    } else if (arg === '--host') {
      const next = argv[++i];
      if (!next) {
        throw new Error('Missing value for --host');
      }
      host = next;
    } else if (arg.startsWith('--host=')) {
      host = arg.slice('--host='.length);
    } else if (arg === '--daemon-url') {
      const next = argv[++i];
      if (!next) {
        throw new Error('Missing value for --daemon-url');
      }
      daemonUrl = next;
    } else if (arg.startsWith('--daemon-url=')) {
      daemonUrl = arg.slice('--daemon-url='.length);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return {
    mode,
    host,
    port,
    daemonUrl: daemonUrl.replace(/\/+$/, ''),
    help,
  };
}

function printUsage(): void {
  process.stderr.write(
    [
      `knotty-mcp v${KNOTTY_MCP_SERVER_VERSION} — Knotty MCP Server (stdio & Streamable HTTP)`,
      '',
      'Usage:',
      '  knotty-mcp                             Run MCP server over stdio (default)',
      '  knotty-mcp --http [--port 47892]       Run standalone Streamable HTTP MCP server',
      '',
      'Options:',
      `  --http                   Enable Streamable HTTP mode mounted at ${DEFAULT_MCP_HTTP_PATH}`,
      `  --port, -p <port>        HTTP port (default: ${DEFAULT_STANDALONE_HTTP_PORT}, or KNOTTY_MCP_PORT)`,
      `  --host <host>            HTTP host (default: ${DEFAULT_DAEMON_HOST}, or KNOTTY_MCP_HOST)`,
      `  --daemon-url <url>       Knotty daemon URL (default: ${DEFAULT_DAEMON_URL}, or KNOTTY_DAEMON_URL)`,
      '  --help, -h               Show this help message',
      '',
    ].join('\n'),
  );
}

async function runStdioMode(client: KnottyBridgeClient): Promise<void> {
  const server = createKnottyMcpServer(client);
  const transport = new StdioServerTransport();

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logStderr(`Received ${signal}; shutting down stdio MCP server.`);
    await server.close().catch(() => {});
    process.exit(0);
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await server.connect(transport);
  logStderr(`Stdio MCP server connected (daemon: ${client.daemonUrl})`);
}

async function runHttpMode(
  client: KnottyBridgeClient,
  host: string,
  port: number,
): Promise<void> {
  const mcpHandler = createMcpHttpHandler(client, { path: DEFAULT_MCP_HTTP_PATH });

  const httpServer = createServer(async (req, res) => {
    const handled = await mcpHandler(req, res);
    if (handled) {
      return;
    }

    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (req.method === 'GET' && pathname === '/health') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          ok: true,
          mode: 'http',
          version: KNOTTY_MCP_SERVER_VERSION,
          daemonUrl: client.daemonUrl,
          mcpPath: DEFAULT_MCP_HTTP_PATH,
          activeSessions: mcpHandler.getActiveSessionCount(),
        }),
      );
      return;
    }

    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Not Found', mcpPath: DEFAULT_MCP_HTTP_PATH }));
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logStderr(`Received ${signal}; shutting down HTTP MCP server.`);
    await mcpHandler.close().catch(() => {});
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
    process.exit(0);
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, host, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  const address = httpServer.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  logStderr(
    `Streamable HTTP MCP server listening on http://${host}:${actualPort}${DEFAULT_MCP_HTTP_PATH} (daemon: ${client.daemonUrl})`,
  );
}

async function main(): Promise<void> {
  let args: ParsedCliArgs;
  try {
    args = parseCliArgs(process.argv.slice(2));
  } catch (error) {
    logStderr(error instanceof Error ? error.message : String(error));
    printUsage();
    process.exit(1);
    return;
  }

  if (args.help) {
    printUsage();
    return;
  }

  const client = new KnottyBridgeClient({ daemonUrl: args.daemonUrl });

  if (args.mode === 'http') {
    await runHttpMode(client, args.host, args.port);
  } else {
    await runStdioMode(client);
  }
}

function isDirectExecution(): boolean {
  if (typeof process.argv[1] !== 'string' || !process.argv[1]) {
    return false;
  }
  try {
    return pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url;
  } catch {
    return pathToFileURL(process.argv[1]).href === import.meta.url;
  }
}

if (isDirectExecution()) {
  void main().catch((error) => {
    logStderr(`Fatal error: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    process.exit(1);
  });
}
