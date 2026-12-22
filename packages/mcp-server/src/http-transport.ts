import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { DEFAULT_MCP_HTTP_PATH } from '@knotty/shared';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { KnottyBridgeClient, type KnottyBridgeClientOptions } from './bridge-client.js';
import { createKnottyMcpServer } from './server.js';

export interface McpHttpHandlerOptions {
  /** Mount path for MCP Streamable HTTP requests. Defaults to '/mcp'. */
  path?: string;
  /**
   * When true, Streamable HTTP returns JSON responses instead of SSE streams where possible.
   * Defaults to false (standard MCP SSE + JSON negotiation).
   */
  enableJsonResponse?: boolean;
  /**
   * Force stateless handling even for initialize requests.
   * By default ('hybrid'), initialize requests create stateful mcp-session-id sessions,
   * while non-initialize requests without a session ID are served cleanly in stateless mode.
   */
  mode?: 'hybrid' | 'stateless';
  /** Maximum POST JSON body size in bytes. Defaults to 4 MiB. */
  maxBodyBytes?: number;
}

export interface McpHttpHandler {
  (req: IncomingMessage, res: ServerResponse): Promise<boolean>;
  close(): Promise<void>;
  getActiveSessionCount(): number;
}

interface ActiveSession {
  server: McpServer;
  transport: StreamableHTTPServerTransport;
  closing: boolean;
}

const DEFAULT_MAX_BODY_BYTES = 4 * 1024 * 1024;

function normalizePath(pathValue: string): string {
  const trimmed = pathValue.trim() || DEFAULT_MCP_HTTP_PATH;
  const withLeadingSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeadingSlash.length > 1 ? withLeadingSlash.replace(/\/+$/, '') : withLeadingSlash;
}

function getHeaderValue(
  headers: IncomingMessage['headers'],
  name: string,
): string | undefined {
  const raw = headers[name.toLowerCase()];
  if (Array.isArray(raw)) {
    return raw[0]?.trim() || undefined;
  }
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
}

const LOCAL_ORIGIN_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function isAllowedLocalOrigin(origin: string): boolean {
  const trimmed = origin.trim();
  if (!trimmed) {
    return false;
  }
  if (trimmed === 'null' || trimmed === 'file://') {
    return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol === 'file:' || parsed.protocol === 'app:') {
    return true;
  }
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
    return LOCAL_ORIGIN_HOSTS.has(parsed.hostname.toLowerCase());
  }
  return false;
}

function setLocalCorsHeaders(origin: string, res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Accept, mcp-session-id, mcp-protocol-version, Last-Event-ID',
  );
  res.setHeader('Access-Control-Expose-Headers', 'mcp-session-id, mcp-protocol-version');
}

function sendJsonRpcError(
  res: ServerResponse,
  statusCode: number,
  code: number,
  message: string,
  id: string | number | null = null,
  extraHeaders?: Record<string, string>,
): void {
  if (res.headersSent) {
    if (!res.writableEnded) {
      res.end();
    }
    return;
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) {
      res.setHeader(key, value);
    }
  }
  res.end(
    JSON.stringify({
      jsonrpc: '2.0',
      error: { code, message },
      id,
    }),
  );
}

function extractRequestId(body: unknown): string | number | null {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const id = (body as Record<string, unknown>).id;
    if (typeof id === 'string' || typeof id === 'number') {
      return id;
    }
  }
  return null;
}

function isInitializePayload(body: unknown): boolean {
  if (Array.isArray(body)) {
    return body.some((item) => isInitializeRequest(item));
  }
  return isInitializeRequest(body);
}

async function readJsonBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<{ ok: true; body: unknown } | { ok: false; status: number; code: number; message: string }> {
  const declaredLength = Number(getHeaderValue(req.headers, 'content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return {
      ok: false,
      status: 413,
      code: -32000,
      message: `Request body exceeds maximum size of ${maxBytes} bytes`,
    };
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  try {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.byteLength;
      if (totalBytes > maxBytes) {
        return {
          ok: false,
          status: 413,
          code: -32000,
          message: `Request body exceeds maximum size of ${maxBytes} bytes`,
        };
      }
      chunks.push(buf);
    }
  } catch (error) {
    return {
      ok: false,
      status: 400,
      code: -32700,
      message: `Failed to read request body: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const rawText = Buffer.concat(chunks).toString('utf8').trim();
  if (!rawText) {
    return {
      ok: false,
      status: 400,
      code: -32700,
      message: 'Parse error: Empty JSON-RPC request body',
    };
  }

  try {
    return {
      ok: true,
      body: JSON.parse(rawText),
    };
  } catch {
    return {
      ok: false,
      status: 400,
      code: -32700,
      message: 'Parse error: Invalid JSON',
    };
  }
}

function resolveClient(
  clientOrOptions?: KnottyBridgeClient | string | KnottyBridgeClientOptions,
): KnottyBridgeClient {
  if (clientOrOptions instanceof KnottyBridgeClient) {
    return clientOrOptions;
  }
  return new KnottyBridgeClient(clientOrOptions);
}

export function createMcpHttpHandler(
  client: KnottyBridgeClient,
  options?: McpHttpHandlerOptions,
): McpHttpHandler;
export function createMcpHttpHandler(
  clientOrOptions?: KnottyBridgeClient | string | KnottyBridgeClientOptions,
  options?: McpHttpHandlerOptions,
): McpHttpHandler;
export function createMcpHttpHandler(
  clientOrOptions?: KnottyBridgeClient | string | KnottyBridgeClientOptions,
  options?: McpHttpHandlerOptions,
): McpHttpHandler {
  const client = resolveClient(clientOrOptions);
  const mountPath = normalizePath(options?.path ?? DEFAULT_MCP_HTTP_PATH);
  const enableJsonResponse = options?.enableJsonResponse ?? false;
  const mode = options?.mode ?? 'hybrid';
  const maxBodyBytes = options?.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  const sessions = new Map<string, ActiveSession>();

  const cleanupSession = async (sessionId: string): Promise<void> => {
    const entry = sessions.get(sessionId);
    if (!entry || entry.closing) {
      return;
    }
    entry.closing = true;
    sessions.delete(sessionId);
    await Promise.allSettled([entry.transport.close(), entry.server.close()]);
  };

  const handleStatelessPost = async (
    req: IncomingMessage,
    res: ServerResponse,
    parsedBody: unknown,
  ): Promise<void> => {
    const server = createKnottyMcpServer(client);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse,
    });

    let cleanedUp = false;
    const cleanup = (): void => {
      if (cleanedUp) {
        return;
      }
      cleanedUp = true;
      void Promise.allSettled([transport.close(), server.close()]);
    };

    res.once('close', cleanup);
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
    } finally {
      if (res.writableEnded || res.destroyed) {
        cleanup();
      }
    }
  };

  const handleStatefulInitialize = async (
    req: IncomingMessage,
    res: ServerResponse,
    parsedBody: unknown,
  ): Promise<void> => {
    const server = createKnottyMcpServer(client);
    let sessionEntry: ActiveSession | undefined;

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse,
      onsessioninitialized: (newSessionId) => {
        if (sessionEntry) {
          sessions.set(newSessionId, sessionEntry);
        }
      },
      onsessionclosed: (closedSessionId) => {
        const entry = sessions.get(closedSessionId);
        if (entry) {
          entry.closing = true;
          sessions.delete(closedSessionId);
          void entry.server.close().catch(() => {});
        }
      },
    });

    sessionEntry = { server, transport, closing: false };

    transport.onclose = () => {
      const sid = transport.sessionId;
      if (sid) {
        const current = sessions.get(sid);
        if (current === sessionEntry) {
          sessions.delete(sid);
        }
      }
      if (!sessionEntry?.closing) {
        sessionEntry!.closing = true;
        void server.close().catch(() => {});
      }
    };

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
    } catch (error) {
      const sid = transport.sessionId;
      if (sid) {
        sessions.delete(sid);
      }
      sessionEntry.closing = true;
      await Promise.allSettled([transport.close(), server.close()]);
      throw error;
    }

    // If initialization failed before creating a session ID, clean up immediately.
    if (!transport.sessionId && !sessionEntry.closing) {
      sessionEntry.closing = true;
      await Promise.allSettled([transport.close(), server.close()]);
    }
  };

  const handler = (async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    let pathname: string;
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      return false;
    }

    const normalizedPathname = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
    if (normalizedPathname !== mountPath) {
      return false;
    }

    const hasOriginHeader = req.headers.origin !== undefined;
    if (hasOriginHeader) {
      const origin = getHeaderValue(req.headers, 'origin') ?? '';
      if (!isAllowedLocalOrigin(origin)) {
        sendJsonRpcError(
          res,
          403,
          -32000,
          'Forbidden: Cross-origin request from non-local origin is not allowed',
        );
        return true;
      }
      setLocalCorsHeaders(origin, res);
    }

    const method = (req.method ?? 'GET').toUpperCase();

    if (method === 'OPTIONS') {
      res.statusCode = 204;
      res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
      res.end();
      return true;
    }

    const sessionId = getHeaderValue(req.headers, 'mcp-session-id');

    try {
      if (method === 'POST') {
        const parsed = await readJsonBody(req, maxBodyBytes);
        if (!parsed.ok) {
          sendJsonRpcError(res, parsed.status, parsed.code, parsed.message);
          return true;
        }

        if (sessionId) {
          const existing = sessions.get(sessionId);
          if (!existing) {
            sendJsonRpcError(
              res,
              404,
              -32001,
              `Session not found: ${sessionId}`,
              extractRequestId(parsed.body),
            );
            return true;
          }
          await existing.transport.handleRequest(req, res, parsed.body);
          return true;
        }

        if (mode === 'hybrid' && isInitializePayload(parsed.body)) {
          await handleStatefulInitialize(req, res, parsed.body);
          return true;
        }

        await handleStatelessPost(req, res, parsed.body);
        return true;
      }

      if (method === 'GET') {
        if (!sessionId) {
          sendJsonRpcError(
            res,
            400,
            -32000,
            'Bad Request: mcp-session-id header is required for GET SSE streams',
          );
          return true;
        }
        const existing = sessions.get(sessionId);
        if (!existing) {
          sendJsonRpcError(res, 404, -32001, `Session not found: ${sessionId}`);
          return true;
        }
        await existing.transport.handleRequest(req, res);
        return true;
      }

      if (method === 'DELETE') {
        if (!sessionId) {
          sendJsonRpcError(
            res,
            400,
            -32000,
            'Bad Request: mcp-session-id header is required to close a session',
          );
          return true;
        }
        const existing = sessions.get(sessionId);
        if (!existing) {
          sendJsonRpcError(res, 404, -32001, `Session not found: ${sessionId}`);
          return true;
        }
        await existing.transport.handleRequest(req, res);
        return true;
      }

      sendJsonRpcError(res, 405, -32000, `Method not allowed: ${method}`, null, {
        Allow: 'GET, POST, DELETE, OPTIONS',
      });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendJsonRpcError(res, 500, -32603, `Internal MCP HTTP transport error: ${message}`);
      return true;
    }
  }) as McpHttpHandler;

  handler.close = async (): Promise<void> => {
    const ids = [...sessions.keys()];
    await Promise.allSettled(ids.map((id) => cleanupSession(id)));
  };

  handler.getActiveSessionCount = (): number => sessions.size;

  return handler;
}
