import { existsSync } from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createDefaultAgentProfiles,
  createDefaultAppearanceSettings,
  type AppearanceSettings,
  type Task,
} from '@knotty/shared';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { KnottyBridgeClient } from './bridge-client.js';
import { parseCliArgs } from './cli.js';
import { createMcpHttpHandler, isAllowedLocalOrigin, type McpHttpHandler } from './http-transport.js';
import { KNOTTY_MCP_TOOL_NAMES } from './server.js';

function createSimpleBridge(): KnottyBridgeClient {
  const settings: AppearanceSettings = createDefaultAppearanceSettings('/tmp/knotty');
  const tasks: Task[] = [];
  const profiles = createDefaultAgentProfiles();

  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init?.method ?? 'GET').toUpperCase();
    const body =
      typeof init?.body === 'string' && init.body.length > 0
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};

    if (method === 'GET' && url.pathname === '/api/tasks') {
      return json({ tasks });
    }
    if (method === 'POST' && url.pathname === '/api/tasks') {
      const task: Task = {
        id: `task_${tasks.length + 1}`,
        title: String(body.title),
        description: '',
        status: 'pending',
        priority: body.priority === 'high' ? 'high' : 'normal',
        workingDir: (body.workingDir as string | null | undefined) ?? null,
        agentTarget: { kind: 'none' },
        progress: null,
        progressNote: null,
        activeRunId: null,
        order: tasks.length,
        createdAt: '2026-12-21T08:00:00.000Z',
        updatedAt: '2026-12-21T08:00:00.000Z',
        completedAt: null,
      };
      tasks.push(task);
      return json({ task }, 201);
    }
    if (method === 'GET' && url.pathname === '/api/settings') {
      return json({ settings });
    }
    if (method === 'PATCH' && url.pathname === '/api/settings') {
      Object.assign(settings, body);
      return json({ settings });
    }
    if (method === 'GET' && url.pathname === '/api/agent-profiles') {
      return json({ profiles });
    }
    if (method === 'GET' && url.pathname === '/api/agents') {
      return json({ agents: [] });
    }
    if (method === 'GET' && url.pathname === '/api/workspaces') {
      return json({ workspaces: [] });
    }
    return json({ error: `Not found: ${method} ${url.pathname}` }, 404);
  };

  return new KnottyBridgeClient({ daemonUrl: 'http://127.0.0.1:47891', fetchImpl });
}

async function startTestHttpServer(handler: McpHttpHandler): Promise<{
  server: HttpServer;
  baseUrl: string;
}> {
  const server = createServer(async (req, res) => {
    const handled = await handler(req, res);
    if (!handled) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ passthrough: true, url: req.url }));
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port');
  }

  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
  };
}

describe('createMcpHttpHandler (Streamable HTTP)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('supports stateful MCP client sessions over real local HTTP (initialize -> tools/list -> tools/call -> DELETE)', async () => {
    const bridge = createSimpleBridge();
    const handler = createMcpHttpHandler(bridge);
    const { server, baseUrl } = await startTestHttpServer(handler);
    cleanups.push(async () => {
      await handler.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`));
    const client = new Client({ name: 'http-test-client', version: '1.0.0' });

    await client.connect(transport);
    expect(transport.sessionId).toBeTruthy();
    expect(handler.getActiveSessionCount()).toBe(1);

    const { tools } = await client.listTools();
    expect(tools).toHaveLength(KNOTTY_MCP_TOOL_NAMES.length);

    const created = await client.callTool({
      name: 'create_task',
      arguments: { title: 'HTTP created knot', workingDir: '/tmp/knotty' },
    });
    expect(created.isError).toBeFalsy();
    expect((created.structuredContent as { task: Task }).task.title).toBe('HTTP created knot');

    const updatedAppearance = await client.callTool({
      name: 'update_appearance',
      arguments: { cordOpacity: 0.45, panelOpacity: 0.78 },
    });
    expect(
      (updatedAppearance.structuredContent as { settings: AppearanceSettings }).settings,
    ).toMatchObject({
      cordOpacity: 0.45,
      panelOpacity: 0.78,
    });

    const resources = await client.readResource({ uri: 'knotty://tasks' });
    const text = resources.contents[0] && 'text' in resources.contents[0] ? resources.contents[0].text : '';
    expect(JSON.parse(text).tasks).toHaveLength(1);

    const oldSessionId = transport.sessionId!;
    await transport.terminateSession();
    await client.close();
    expect(handler.getActiveSessionCount()).toBe(0);

    // Reusing terminated session ID returns 404 JSON-RPC error
    const afterDelete = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'mcp-session-id': oldSessionId,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/list' }),
    });
    expect(afterDelete.status).toBe(404);
    const errJson = (await afterDelete.json()) as { error: { code: number } };
    expect(errJson.error.code).toBe(-32001);
  });

  it('supports stateless JSON-RPC requests, CORS preflight, error responses, and non-/mcp passthrough', async () => {
    const bridge = createSimpleBridge();
    const handler = createMcpHttpHandler(bridge, { enableJsonResponse: true });
    const { server, baseUrl } = await startTestHttpServer(handler);
    cleanups.push(async () => {
      await handler.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    // Non-/mcp routes return false and pass through to host server
    const passthroughRes = await fetch(`${baseUrl}/api/health`);
    expect(passthroughRes.status).toBe(200);
    expect(await passthroughRes.json()).toEqual({ passthrough: true, url: '/api/health' });

    // CORS preflight
    const optionsRes = await fetch(`${baseUrl}/mcp`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173' },
    });
    expect(optionsRes.status).toBe(204);
    expect(optionsRes.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(optionsRes.headers.get('access-control-expose-headers')).toContain('mcp-session-id');

    // Stateless tools/list without session ID (also verifies CORS headers survive Hono response writing)
    const statelessList = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        Origin: 'http://localhost:5173',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(statelessList.status).toBe(200);
    expect(statelessList.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(statelessList.headers.get('access-control-expose-headers')).toContain('mcp-session-id');
    const listBody = (await statelessList.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(listBody.result.tools).toHaveLength(KNOTTY_MCP_TOOL_NAMES.length);
    expect(handler.getActiveSessionCount()).toBe(0);

    // Stateless tools/call without session ID
    const statelessCall = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'update_appearance',
          arguments: { cordOpacity: 0.55 },
        },
      }),
    });
    expect(statelessCall.status).toBe(200);
    const callBody = (await statelessCall.json()) as {
      result: { structuredContent: { settings: AppearanceSettings } };
    };
    expect(callBody.result.structuredContent.settings.cordOpacity).toBe(0.55);
    expect(handler.getActiveSessionCount()).toBe(0);

    // Invalid JSON -> 400 -32700
    const badJson = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: '{invalid-json',
    });
    expect(badJson.status).toBe(400);
    expect(((await badJson.json()) as { error: { code: number } }).error.code).toBe(-32700);

    // GET /mcp without session ID -> 400
    const getWithoutSession = await fetch(`${baseUrl}/mcp`, {
      method: 'GET',
      headers: { Accept: 'text/event-stream' },
    });
    expect(getWithoutSession.status).toBe(400);

    // Unsupported method -> 405
    const putRes = await fetch(`${baseUrl}/mcp`, { method: 'PUT' });
    expect(putRes.status).toBe(405);
    expect(putRes.headers.get('allow')).toContain('POST');
  });

  it('enforces local-only Origin validation on /mcp and omits ACAO when Origin is absent', async () => {
    expect(isAllowedLocalOrigin('http://localhost:5173')).toBe(true);
    expect(isAllowedLocalOrigin('http://127.0.0.1:47891')).toBe(true);
    expect(isAllowedLocalOrigin('http://[::1]:3000')).toBe(true);
    expect(isAllowedLocalOrigin('file://')).toBe(true);
    expect(isAllowedLocalOrigin('app://knotty')).toBe(true);
    expect(isAllowedLocalOrigin('null')).toBe(true);
    expect(isAllowedLocalOrigin('https://evil.example.com')).toBe(false);
    expect(isAllowedLocalOrigin('http://localhost.evil.com')).toBe(false);
    expect(isAllowedLocalOrigin('http://127.0.0.1.evil.com')).toBe(false);
    expect(isAllowedLocalOrigin('')).toBe(false);

    const bridge = createSimpleBridge();
    const handler = createMcpHttpHandler(bridge, { enableJsonResponse: true });
    const { server, baseUrl } = await startTestHttpServer(handler);
    cleanups.push(async () => {
      await handler.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    // Reject non-local POST with 403 and no ACAO
    const evilPost = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example.com',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(evilPost.status).toBe(403);
    expect(evilPost.headers.get('access-control-allow-origin')).toBeNull();
    const evilPostJson = (await evilPost.json()) as { error: { code: number; message: string } };
    expect(evilPostJson.error.code).toBe(-32000);

    // Reject non-local OPTIONS preflight with 403 and no ACAO
    const evilOptions = await fetch(`${baseUrl}/mcp`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(evilOptions.status).toBe(403);
    expect(evilOptions.headers.get('access-control-allow-origin')).toBeNull();

    // Reject spoofed localhost subdomain
    const spoofPost = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        Origin: 'http://localhost.evil.com',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    });
    expect(spoofPost.status).toBe(403);
    expect(spoofPost.headers.get('access-control-allow-origin')).toBeNull();

    // Allow non-browser MCP clients without Origin header, and do NOT emit ACAO: *
    const noOriginPost = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }),
    });
    expect(noOriginPost.status).toBe(200);
    expect(noOriginPost.headers.get('access-control-allow-origin')).toBeNull();

    // Allow local app:// and [::1] origins and echo ACAO
    const ipv6OriginPost = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        Origin: 'http://[::1]:5173',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} }),
    });
    expect(ipv6OriginPost.status).toBe(200);
    expect(ipv6OriginPost.headers.get('access-control-allow-origin')).toBe('http://[::1]:5173');
  });
});

describe('parseCliArgs', () => {
  it('parses stdio default, http mode, port, host, and daemon-url flags', () => {
    expect(parseCliArgs([])).toMatchObject({
      mode: 'stdio',
      host: '127.0.0.1',
      port: 47892,
      help: false,
    });

    expect(
      parseCliArgs(['--http', '--port', '48080', '--host=0.0.0.0', '--daemon-url=http://127.0.0.1:49000/']),
    ).toEqual({
      mode: 'http',
      host: '0.0.0.0',
      port: 48080,
      daemonUrl: 'http://127.0.0.1:49000',
      help: false,
    });

    expect(parseCliArgs(['--help']).help).toBe(true);
    expect(() => parseCliArgs(['--port', 'not-a-number'])).toThrow(/Invalid --port/);
    expect(() => parseCliArgs(['--unknown'])).toThrow(/Unknown CLI argument/);
  });

  it('runs the CLI over stdio with clean JSON-RPC stdout and stderr-only diagnostics', async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const pkgRoot = resolve(here, '..');
    const distCli = resolve(pkgRoot, 'dist/cli.js');
    const srcCli = resolve(pkgRoot, 'src/cli.ts');

    const transport = new StdioClientTransport(
      existsSync(distCli)
        ? {
            command: process.execPath,
            args: [distCli],
            stderr: 'pipe',
          }
        : {
            command: resolve(pkgRoot, 'node_modules/.bin/tsx'),
            args: [srcCli],
            stderr: 'pipe',
          },
    );

    let stderrOutput = '';
    transport.stderr?.on('data', (chunk: Buffer | string) => {
      stderrOutput += chunk.toString();
    });

    const client = new Client({ name: 'stdio-smoke-client', version: '1.0.0' });
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(KNOTTY_MCP_TOOL_NAMES.length);
      expect(stderrOutput).toContain('[knotty-mcp]');
    } finally {
      await client.close();
    }
  });
});
