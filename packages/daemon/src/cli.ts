#!/usr/bin/env node
import {
  DEFAULT_DAEMON_HOST,
  DEFAULT_DAEMON_PORT,
} from '@knotty/shared';
import { startKnottyDaemon, type McpHttpHandler } from './server.js';

interface McpServerModule {
  KnottyBridgeClient?: new (arg?: unknown) => unknown;
  createMcpHttpHandler?: (client: unknown) => McpHttpHandler;
}

async function tryLoadMcpHttpHandler(
  daemonUrl: string,
): Promise<McpHttpHandler | undefined> {
  const mcpModuleUrl = new URL('../../mcp-server/dist/index.js', import.meta.url);
  try {
    const mod = (await import(mcpModuleUrl.href)) as McpServerModule;
    if (
      typeof mod.createMcpHttpHandler !== 'function' ||
      typeof mod.KnottyBridgeClient !== 'function'
    ) {
      return undefined;
    }

    // Set KNOTTY_DAEMON_URL so KnottyBridgeClient picks up the exact bound URL
    // regardless of whether its constructor expects no args, options, or a URL string.
    process.env.KNOTTY_DAEMON_URL = daemonUrl;
    const client = new mod.KnottyBridgeClient();

    return mod.createMcpHttpHandler(client);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ERR_MODULE_NOT_FOUND' || code === 'ENOENT') {
      return undefined;
    }
    console.error(
      `[knotty-daemon] Optional MCP HTTP mount skipped (${
        err instanceof Error ? err.message : String(err)
      })`,
    );
    return undefined;
  }
}

async function main(): Promise<void> {
  const host = process.env.KNOTTY_HOST?.trim() || DEFAULT_DAEMON_HOST;
  const rawPort = process.env.KNOTTY_PORT?.trim();
  const port =
    rawPort !== undefined && rawPort !== ''
      ? Number.parseInt(rawPort, 10)
      : DEFAULT_DAEMON_PORT;

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`[knotty-daemon] Invalid KNOTTY_PORT value: ${rawPort}`);
    process.exit(1);
  }

  const daemon = await startKnottyDaemon({
    host,
    port,
    statePath: process.env.KNOTTY_STATE_PATH?.trim() || undefined,
    defaultWorkingDir: process.env.KNOTTY_WORKDIR?.trim() || undefined,
  });

  const mcpHandler = await tryLoadMcpHttpHandler(daemon.daemonUrl);
  if (mcpHandler) {
    daemon.setMcpHttpHandler(mcpHandler);
  }

  console.error(
    `[knotty-daemon] Listening on ${daemon.daemonUrl} (ws: ${daemon.wsUrl}, mcp: ${
      mcpHandler ? daemon.mcpHttpUrl : 'disabled - build @knotty/mcp-server to enable'
    })`,
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.error(`[knotty-daemon] Received ${signal}, shutting down cleanly...`);
    try {
      await daemon.close();
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

void main().catch((err) => {
  console.error(
    `[knotty-daemon] Fatal startup error: ${
      err instanceof Error ? err.stack ?? err.message : String(err)
    }`,
  );
  process.exit(1);
});
