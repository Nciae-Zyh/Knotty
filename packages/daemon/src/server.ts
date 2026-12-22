import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AgentRunStatusSchema,
  ControlCommandStatusSchema,
  ControlCommandTypeSchema,
  DEFAULT_COMMAND_POLL_TIMEOUT_MS,
  DEFAULT_DAEMON_HOST,
  DEFAULT_DAEMON_PORT,
  DEFAULT_MCP_HTTP_PATH,
  DEFAULT_WS_PATH,
  ExecutionModeSchema,
  KNOTTY_PROTOCOL_VERSION,
  SteerTaskInputSchema,
  TaskPrioritySchema,
  TaskStatusSchema,
  WebSocketClientMessageSchema,
  buildDaemonUrl,
  buildDaemonWsUrl,
  buildMcpClientConfigs,
  buildMcpHttpUrl,
  type WebSocketServerEvent,
} from '@knotty/shared';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import {
  AgentCapabilitiesProvider,
  createAgentCapabilitiesProvider,
} from './agent-capabilities.js';
import { AgentRunner } from './agent-runner.js';
import { badRequest, notFound, toDaemonError } from './errors.js';
import { ReverseControlHub } from './reverse-hub.js';
import {
  discoverExternalAgentSessions,
  type DiscoverExternalSessionsOptions,
  type SessionCaptureOptions,
} from './session-discovery.js';
import { KnottyStore } from './store.js';
import { TmuxRunner, type TmuxRunnerOptions } from './tmux-runner.js';

export type McpHttpHandler = ((
  req: IncomingMessage,
  res: ServerResponse,
) => Promise<boolean> | boolean) & {
  close?: () => Promise<void> | void;
};

export interface StartKnottyDaemonOptions {
  host?: string;
  port?: number;
  statePath?: string;
  defaultWorkingDir?: string;
  mcpHttpHandler?: McpHttpHandler;
  mcpCliPath?: string;
  heartbeatTimeoutMs?: number;
  reaperIntervalMs?: number;
  killGraceMs?: number;
  tmuxSessionName?: string;
  tmuxPath?: string | null;
  tmuxShellPath?: string;
  tmuxPollIntervalMs?: number;
  tmuxActivityPollIntervalMs?: number;
  tmuxSessionCaptureScheduleMs?: number[];
  tmuxSessionCaptureOptions?: SessionCaptureOptions;
  tmuxStage2PollIntervalMs?: number;
  tmuxStage2TimeoutMs?: number;
  focusTerminalImpl?: TmuxRunnerOptions['focusTerminalImpl'];
  openAppImpl?: TmuxRunnerOptions['openAppImpl'];
  agentCapabilitiesProvider?: AgentCapabilitiesProvider;
  sessionDiscoveryOptions?: Omit<
    DiscoverExternalSessionsOptions,
    'profileId' | 'query' | 'limit' | 'existingTasks'
  >;
}

export interface KnottyDaemonHandle {
  host: string;
  port: number;
  daemonUrl: string;
  wsUrl: string;
  mcpHttpUrl: string;
  server: http.Server;
  wss: WebSocketServer;
  store: KnottyStore;
  agentRunner: AgentRunner;
  tmuxRunner: TmuxRunner;
  reverseHub: ReverseControlHub;
  setMcpHttpHandler: (handler?: McpHttpHandler) => void;
  close: () => Promise<void>;
}

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB

const CreateAgentCommandBodySchema = z.object({
  type: ControlCommandTypeSchema,
  taskId: z.string().nullable().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

const DEFAULT_MCP_CLI_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../mcp-server/dist/cli.js',
);

function isAllowedLocalOrigin(origin: string): boolean {
  if (origin === 'null') {
    return true;
  }
  if (origin.startsWith('app://') || origin.startsWith('file://')) {
    return true;
  }
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1' ||
        parsed.hostname === '[::1]')
    );
  } catch {
    return false;
  }
}

function applyCorsHeaders(req: IncomingMessage, res: ServerResponse): void {
  const origin = req.headers.origin;
  if (origin !== undefined && isAllowedLocalOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }

  res.setHeader(
    'Access-Control-Allow-Methods',
    'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  );
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Accept, Mcp-Session-Id, mcp-protocol-version, Last-Event-ID',
  );
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Mcp-Session-Id, mcp-protocol-version',
  );
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  if (res.headersSent || res.writableEnded) {
    return;
  }
  const body = JSON.stringify(data);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw badRequest('Request body exceeds maximum allowed size', 'BODY_TOO_LARGE');
    }
    chunks.push(buf);
  }

  if (chunks.length === 0) {
    return {};
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw badRequest('Invalid JSON request body', 'INVALID_JSON');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw badRequest('Request body must be a JSON object', 'INVALID_JSON_OBJECT');
  }

  return parsed as Record<string, unknown>;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw badRequest(`Malformed URL path segment: ${segment}`, 'MALFORMED_URI');
  }
}

export async function startKnottyDaemon(
  options: StartKnottyDaemonOptions = {},
): Promise<KnottyDaemonHandle> {
  const host = options.host ?? DEFAULT_DAEMON_HOST;
  const requestedPort = options.port ?? DEFAULT_DAEMON_PORT;
  const mcpCliPath = options.mcpCliPath ?? DEFAULT_MCP_CLI_PATH;
  const startedAtMs = Date.now();

  let mcpHttpHandler: McpHttpHandler | undefined = options.mcpHttpHandler;

  let boundPort = requestedPort;
  let daemonUrl = buildDaemonUrl(host, boundPort);
  let wsUrl = buildDaemonWsUrl(host, boundPort);
  let mcpHttpUrl = buildMcpHttpUrl(daemonUrl);

  const store = new KnottyStore({
    statePath: options.statePath,
    defaultWorkingDir: options.defaultWorkingDir,
  });

  const agentRunner = new AgentRunner({
    store,
    getUrls: () => ({ daemonUrl, mcpHttpUrl }),
    killGraceMs: options.killGraceMs,
  });

  const tmuxRunner = new TmuxRunner({
    store,
    getUrls: () => ({ daemonUrl, mcpHttpUrl }),
    sessionName: options.tmuxSessionName,
    tmuxPath: options.tmuxPath,
    shellPath: options.tmuxShellPath,
    pollIntervalMs: options.tmuxPollIntervalMs,
    activityPollIntervalMs: options.tmuxActivityPollIntervalMs,
    sessionCaptureScheduleMs: options.tmuxSessionCaptureScheduleMs,
    sessionCaptureOptions: options.tmuxSessionCaptureOptions,
    stage2PollIntervalMs: options.tmuxStage2PollIntervalMs,
    stage2TimeoutMs: options.tmuxStage2TimeoutMs,
    killGraceMs: options.killGraceMs,
    focusTerminalImpl: options.focusTerminalImpl,
    openAppImpl: options.openAppImpl,
  });

  // Passively re-attach activity monitors to any live tmux windows from before restart
  tmuxRunner.reattachExistingLiveWindows();

  const reverseHub = new ReverseControlHub({
    store,
    agentRunner,
    tmuxRunner,
    heartbeatTimeoutMs: options.heartbeatTimeoutMs,
    reaperIntervalMs: options.reaperIntervalMs,
  });

  const agentCapabilities =
    options.agentCapabilitiesProvider ?? createAgentCapabilitiesProvider();

  const handleRequest = async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    const origin = req.headers.origin;
    if (origin !== undefined && !isAllowedLocalOrigin(origin)) {
      sendJson(res, 403, {
        error: `Cross-origin request rejected for origin: ${origin}`,
        code: 'ORIGIN_NOT_ALLOWED',
      });
      return;
    }

    applyCorsHeaders(req, res);

    const method = (req.method ?? 'GET').toUpperCase();
    const url = new URL(req.url ?? '/', daemonUrl);
    const pathname = url.pathname;

    if (method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    // Streamable HTTP MCP transport mount point
    if (
      pathname === DEFAULT_MCP_HTTP_PATH ||
      pathname.startsWith(`${DEFAULT_MCP_HTTP_PATH}/`)
    ) {
      if (!mcpHttpHandler) {
        sendJson(res, 501, {
          error: 'MCP Streamable HTTP handler is not mounted on this daemon',
          code: 'MCP_NOT_MOUNTED',
        });
        return;
      }
      const handled = await mcpHttpHandler(req, res);
      if (!handled && !res.headersSent) {
        sendJson(res, 404, {
          error: 'MCP route not handled',
          code: 'NOT_FOUND',
        });
      }
      return;
    }

    // -------------------------------------------------------------------------
    // Health & State
    // -------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        protocolVersion: KNOTTY_PROTOCOL_VERSION,
        daemonUrl,
        wsUrl,
        mcpHttpUrl,
        mcpEnabled: Boolean(mcpHttpHandler),
        tmuxAvailable: tmuxRunner.isAvailable,
        tmuxSession: tmuxRunner.sessionName,
        pid: process.pid,
        uptimeMs: Date.now() - startedAtMs,
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/state') {
      sendJson(
        res,
        200,
        store.getSnapshot(reverseHub.listAgents(), reverseHub.listCommands()),
      );
      return;
    }

    if (method === 'GET' && pathname === '/api/mcp/config') {
      const configs = buildMcpClientConfigs({
        mcpCliPath,
        daemonUrl,
      });
      sendJson(res, 200, {
        daemonUrl,
        mcpHttpUrl,
        mcpCliPath,
        configs,
      });
      return;
    }

    // -------------------------------------------------------------------------
    // Tasks
    // -------------------------------------------------------------------------
    if (pathname === '/api/tasks') {
      if (method === 'GET') {
        const statusParam = url.searchParams.get('status') ?? undefined;
        const priorityParam = url.searchParams.get('priority') ?? undefined;
        const workingDirParam = url.searchParams.get('workingDir') ?? undefined;

        const status = statusParam ? TaskStatusSchema.parse(statusParam) : undefined;
        const priority = priorityParam
          ? TaskPrioritySchema.parse(priorityParam)
          : undefined;

        const tasks = store.listTasks({
          status,
          priority,
          workingDir: workingDirParam,
        });
        sendJson(res, 200, { tasks });
        return;
      }

      if (method === 'POST') {
        const body = await readJsonBody(req);
        const autoDispatch = body.autoDispatch === true;
        const promptOverride =
          typeof body.promptOverride === 'string' ? body.promptOverride : undefined;
        const executionMode =
          body.executionMode !== undefined
            ? ExecutionModeSchema.parse(body.executionMode)
            : undefined;

        const created = store.createTask(body as never);
        if (autoDispatch && created.agentTarget.kind !== 'none') {
          try {
            const dispatched = reverseHub.dispatchTask(created.id, {
              promptOverride,
              executionMode,
            });
            sendJson(res, 201, dispatched);
            return;
          } catch (dispatchError) {
            try {
              store.deleteTask(created.id);
            } catch {
              // Ignore rollback failure.
            }
            throw dispatchError;
          }
        }

        sendJson(res, 201, { task: created });
        return;
      }
    }

    if (method === 'POST' && pathname === '/api/tasks/clear-completed') {
      const result = store.clearCompleted();
      sendJson(res, 200, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/tasks/reorder') {
      const body = await readJsonBody(req);
      const tasks = store.reorderTasks(body as never);
      sendJson(res, 200, { tasks });
      return;
    }

    const taskMatch = /^\/api\/tasks\/([^/]+)(?:\/([^/]+))?$/.exec(pathname);
    if (taskMatch) {
      const taskId = decodeSegment(taskMatch[1]!);
      const action = taskMatch[2];

      if (!action) {
        if (method === 'GET') {
          const task = store.getTask(taskId);
          if (!task) {
            throw notFound(`Task not found: ${taskId}`, 'TASK_NOT_FOUND');
          }
          const runs = store.listRuns({ taskId });
          const logs = store.getTaskLogs(taskId);
          sendJson(res, 200, { task, runs, logs });
          return;
        }

        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          const task = store.updateTask(taskId, body as never);
          sendJson(res, 200, { task });
          return;
        }

        if (method === 'DELETE') {
          if (tmuxRunner.hasActiveRunForTask(taskId)) {
            try {
              tmuxRunner.detachTask(taskId);
            } catch {
              // Proceed with deletion while leaving the user's tmux window intact.
            }
          }
          if (agentRunner.hasActiveRunForTask(taskId)) {
            try {
              agentRunner.cancel(taskId);
            } catch {
              // Proceed with deletion even if process already exited.
            }
          }
          store.deleteTask(taskId);
          sendJson(res, 200, { deleted: true, id: taskId });
          return;
        }
      } else if (method === 'GET' && action === 'screen') {
        const screen = await reverseHub.getTaskScreen(taskId);
        sendJson(res, 200, screen);
        return;
      } else if (method === 'POST') {
        if (action === 'dispatch') {
          const body = await readJsonBody(req);
          const result = reverseHub.dispatchTask(taskId, body as never);
          sendJson(res, 200, result);
          return;
        }
        if (action === 'pause') {
          const result = reverseHub.pauseTask(taskId);
          sendJson(res, 200, result);
          return;
        }
        if (action === 'resume') {
          const result = reverseHub.resumeTask(taskId);
          sendJson(res, 200, result);
          return;
        }
        if (action === 'cancel') {
          const result = reverseHub.cancelTask(taskId);
          sendJson(res, 200, result);
          return;
        }
        if (action === 'steer') {
          const body = await readJsonBody(req);
          const result = reverseHub.steerTask(taskId, {
            message: typeof body.message === 'string' ? body.message : undefined,
            instruction:
              typeof body.instruction === 'string' ? body.instruction : undefined,
          });
          sendJson(res, 200, result);
          return;
        }
        if (action === 'focus') {
          const result = await reverseHub.focusTask(taskId);
          sendJson(res, 200, result);
          return;
        }
        if (action === 'progress') {
          const body = await readJsonBody(req);
          const result = store.reportTaskProgress(taskId, body as never);
          sendJson(res, 200, result);
          return;
        }
      }
    }

    // -------------------------------------------------------------------------
    // Workspaces
    // -------------------------------------------------------------------------
    if (pathname === '/api/workspaces') {
      if (method === 'GET') {
        sendJson(res, 200, { workspaces: store.listWorkspaces() });
        return;
      }
      if (method === 'POST') {
        const body = await readJsonBody(req);
        const workspace = store.createWorkspace(body as never);
        sendJson(res, 201, { workspace });
        return;
      }
    }

    const workspaceMatch = /^\/api\/workspaces\/([^/]+)$/.exec(pathname);
    if (workspaceMatch) {
      const workspaceId = decodeSegment(workspaceMatch[1]!);
      if (method === 'GET') {
        const workspace = store.getWorkspace(workspaceId);
        if (!workspace) {
          throw notFound(
            `Workspace preset not found: ${workspaceId}`,
            'WORKSPACE_NOT_FOUND',
          );
        }
        sendJson(res, 200, { workspace });
        return;
      }
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const workspace = store.updateWorkspace(workspaceId, body as never);
        sendJson(res, 200, { workspace });
        return;
      }
      if (method === 'DELETE') {
        store.deleteWorkspace(workspaceId);
        sendJson(res, 200, { deleted: true, id: workspaceId });
        return;
      }
    }

    // -------------------------------------------------------------------------
    // Settings
    // -------------------------------------------------------------------------
    if (pathname === '/api/settings') {
      if (method === 'GET') {
        sendJson(res, 200, { settings: store.getSettings() });
        return;
      }
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const settings = store.updateSettings(body as never);
        sendJson(res, 200, { settings });
        return;
      }
    }

    // -------------------------------------------------------------------------
    // Agent Capabilities, External Historical Sessions, & Profiles
    // -------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/agent-capabilities') {
      const refreshParam = url.searchParams.get('refresh');
      const forceRefresh = refreshParam === '1' || refreshParam === 'true';
      const capabilities = await agentCapabilities.getCapabilities({ forceRefresh });
      sendJson(res, 200, capabilities);
      return;
    }

    if (method === 'GET' && pathname === '/api/agent-sessions') {
      const profileId = url.searchParams.get('profileId') ?? undefined;
      const query = url.searchParams.get('query') ?? undefined;
      const limitParam = url.searchParams.get('limit');
      let limit: number | undefined;
      if (limitParam !== null && limitParam.trim() !== '') {
        const parsedLimit = Number(limitParam);
        if (!Number.isInteger(parsedLimit) || parsedLimit <= 0) {
          throw badRequest('limit must be a positive integer', 'INVALID_LIMIT');
        }
        limit = parsedLimit;
      }

      const result = await discoverExternalAgentSessions({
        ...options.sessionDiscoveryOptions,
        profileId,
        query,
        limit,
        existingTasks: store.listTasks(),
      });
      sendJson(res, 200, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/agent-sessions/import') {
      const body = await readJsonBody(req);
      const result = reverseHub.importExternalSession(body as never);
      sendJson(res, 201, result);
      return;
    }

    if (pathname === '/api/agent-profiles') {
      if (method === 'GET') {
        sendJson(res, 200, { profiles: store.getAgentProfiles() });
        return;
      }
      if (method === 'POST') {
        const body = await readJsonBody(req);
        const profile = store.createAgentProfile(body as never);
        sendJson(res, 201, { profile });
        return;
      }
    }

    const profileMatch = /^\/api\/agent-profiles\/([^/]+)$/.exec(pathname);
    if (profileMatch) {
      const profileId = decodeSegment(profileMatch[1]!);
      if (method === 'GET') {
        const profile = store.getAgentProfile(profileId);
        if (!profile) {
          throw notFound(
            `Agent profile not found: ${profileId}`,
            'PROFILE_NOT_FOUND',
          );
        }
        sendJson(res, 200, { profile });
        return;
      }
      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        const profile = store.updateAgentProfile(profileId, body as never);
        sendJson(res, 200, { profile });
        return;
      }
      if (method === 'DELETE') {
        store.deleteAgentProfile(profileId);
        sendJson(res, 200, { deleted: true, id: profileId });
        return;
      }
    }

    // -------------------------------------------------------------------------
    // Runs & Logs
    // -------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/runs') {
      const taskId = url.searchParams.get('taskId') ?? undefined;
      const statusParam = url.searchParams.get('status') ?? undefined;
      const status = statusParam ? AgentRunStatusSchema.parse(statusParam) : undefined;
      sendJson(res, 200, { runs: store.listRuns({ taskId, status }) });
      return;
    }

    const runMatch = /^\/api\/runs\/([^/]+)(?:\/([^/]+))?$/.exec(pathname);
    if (runMatch) {
      const runId = decodeSegment(runMatch[1]!);
      const action = runMatch[2];

      if (!action && method === 'GET') {
        const run = store.getRun(runId);
        if (!run) {
          throw notFound(`Run not found: ${runId}`, 'RUN_NOT_FOUND');
        }
        const logs = store.getRunLogs(runId);
        sendJson(res, 200, { run, logs });
        return;
      }

      if (action === 'logs' && method === 'GET') {
        const run = store.getRun(runId);
        if (!run) {
          throw notFound(`Run not found: ${runId}`, 'RUN_NOT_FOUND');
        }
        const limitParam = url.searchParams.get('limit');
        const afterId = url.searchParams.get('afterId') ?? undefined;
        let limit: number | undefined;
        if (limitParam !== null) {
          const parsedLimit = Number(limitParam);
          if (!Number.isInteger(parsedLimit) || parsedLimit < 0) {
            throw badRequest('limit must be a non-negative integer', 'INVALID_LIMIT');
          }
          limit = parsedLimit;
        }
        const logs = store.getRunLogs(runId, { limit, afterId });
        sendJson(res, 200, { logs });
        return;
      }

      if (method === 'POST') {
        if (action === 'pause') {
          const result = reverseHub.pauseRun(runId);
          sendJson(res, 200, result);
          return;
        }
        if (action === 'resume') {
          const result = reverseHub.resumeRun(runId);
          sendJson(res, 200, result);
          return;
        }
        if (action === 'cancel') {
          const result = reverseHub.cancelRun(runId);
          sendJson(res, 200, result);
          return;
        }
        if (action === 'steer') {
          const body = await readJsonBody(req);
          const rawMessage =
            typeof body.message === 'string'
              ? body.message
              : typeof body.instruction === 'string'
                ? body.instruction
                : undefined;
          const { message } = SteerTaskInputSchema.parse({ message: rawMessage });
          const result = reverseHub.steerRun(runId, message);
          sendJson(res, 200, result);
          return;
        }
      }
    }

    // -------------------------------------------------------------------------
    // Connected External MCP Agents
    // -------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/agents') {
      sendJson(res, 200, { agents: reverseHub.listAgents() });
      return;
    }

    if (method === 'POST' && pathname === '/api/agents/register') {
      const body = await readJsonBody(req);
      const agent = reverseHub.registerAgent(body as never);
      sendJson(res, 201, { agent });
      return;
    }

    const agentMatch = /^\/api\/agents\/([^/]+)(?:\/([^/]+))?$/.exec(pathname);
    if (agentMatch) {
      const agentId = decodeSegment(agentMatch[1]!);
      const action = agentMatch[2];

      if (!action) {
        if (method === 'GET') {
          const agent = reverseHub.getAgent(agentId);
          if (!agent) {
            throw notFound(`Connected agent not found: ${agentId}`, 'AGENT_NOT_FOUND');
          }
          sendJson(res, 200, { agent });
          return;
        }
        if (method === 'DELETE') {
          reverseHub.disconnectAgent(agentId);
          sendJson(res, 200, { deleted: true, id: agentId });
          return;
        }
      } else if (action === 'heartbeat' && method === 'POST') {
        const body = await readJsonBody(req);
        const agent = reverseHub.heartbeatAgent(agentId, body as never);
        sendJson(res, 200, { agent });
        return;
      } else if (action === 'commands') {
        if (method === 'GET') {
          const agent = reverseHub.getAgent(agentId);
          if (!agent) {
            throw notFound(`Connected agent not found: ${agentId}`, 'AGENT_NOT_FOUND');
          }
          const commands = reverseHub.listCommands({ agentId });
          sendJson(res, 200, { commands });
          return;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const parsed = CreateAgentCommandBodySchema.parse(body);
          const command = reverseHub.enqueueCommand(
            agentId,
            parsed.type,
            parsed.payload ?? {},
            parsed.taskId ?? null,
          );
          sendJson(res, 201, { command });
          return;
        }
      } else if (action === 'poll' && method === 'GET') {
        const timeoutParam = url.searchParams.get('timeoutMs');
        let timeoutMs = DEFAULT_COMMAND_POLL_TIMEOUT_MS;
        if (timeoutParam !== null) {
          const parsedTimeout = Number(timeoutParam);
          if (!Number.isFinite(parsedTimeout) || parsedTimeout < 0) {
            throw badRequest(
              'timeoutMs must be a non-negative finite number',
              'INVALID_TIMEOUT',
            );
          }
          timeoutMs = parsedTimeout;
        }

        const ac = new AbortController();
        const onResClose = () => {
          if (!res.writableEnded) {
            ac.abort();
          }
        };
        res.on('close', onResClose);

        try {
          const commands = await reverseHub.pollCommands(
            agentId,
            timeoutMs,
            ac.signal,
          );
          if (!res.writableEnded) {
            sendJson(res, 200, { commands });
          }
        } finally {
          res.off('close', onResClose);
        }
        return;
      }
    }

    // -------------------------------------------------------------------------
    // Commands
    // -------------------------------------------------------------------------
    if (method === 'GET' && pathname === '/api/commands') {
      const agentId = url.searchParams.get('agentId') ?? undefined;
      const taskId = url.searchParams.get('taskId') ?? undefined;
      const statusParam = url.searchParams.get('status') ?? undefined;
      const status = statusParam
        ? ControlCommandStatusSchema.parse(statusParam)
        : undefined;
      sendJson(res, 200, {
        commands: reverseHub.listCommands({ agentId, taskId, status }),
      });
      return;
    }

    const commandMatch = /^\/api\/commands\/([^/]+)(?:\/([^/]+))?$/.exec(pathname);
    if (commandMatch) {
      const commandId = decodeSegment(commandMatch[1]!);
      const action = commandMatch[2];

      if (!action && method === 'GET') {
        const command = reverseHub.getCommand(commandId);
        if (!command) {
          throw notFound(
            `Control command not found: ${commandId}`,
            'COMMAND_NOT_FOUND',
          );
        }
        sendJson(res, 200, { command });
        return;
      }

      if (action === 'ack' && method === 'POST') {
        const body = await readJsonBody(req);
        const result = reverseHub.ackCommand(commandId, body as never);
        sendJson(res, 200, result);
        return;
      }
    }

    throw notFound(`Route not found: ${method} ${pathname}`, 'ROUTE_NOT_FOUND');
  };

  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((err) => {
      const daemonErr = toDaemonError(err);
      sendJson(res, daemonErr.statusCode, {
        error: daemonErr.message,
        code: daemonErr.code,
        ...(daemonErr.details !== undefined ? { details: daemonErr.details } : {}),
      });
    });
  });

  // ---------------------------------------------------------------------------
  // WebSocket Server (/ws)
  // ---------------------------------------------------------------------------
  const wss = new WebSocketServer({
    server,
    path: DEFAULT_WS_PATH,
    verifyClient: (info, done) => {
      const origin = info.req.headers.origin;
      if (origin !== undefined && !isAllowedLocalOrigin(origin)) {
        done(false, 403, 'Forbidden: Origin not allowed');
        return;
      }
      done(true);
    },
  });

  const sendWsEvent = (ws: WebSocket, event: WebSocketServerEvent): void => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
    }
  };

  const broadcastEvent = (event: WebSocketServerEvent): void => {
    if (wss.clients.size === 0) {
      return;
    }
    const serialized = JSON.stringify(event);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    }
  };

  const unsubscribeStoreEvents = store.onEvent(broadcastEvent);

  wss.on('connection', (ws) => {
    sendWsEvent(ws, {
      type: 'state.snapshot',
      payload: store.getSnapshot(reverseHub.listAgents(), reverseHub.listCommands()),
      timestamp: new Date().toISOString(),
    });

    ws.on('message', (rawData) => {
      const text =
        typeof rawData === 'string'
          ? rawData
          : Array.isArray(rawData)
            ? Buffer.concat(rawData).toString('utf8')
            : Buffer.from(rawData as ArrayBuffer).toString('utf8');

      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        sendWsEvent(ws, {
          type: 'error',
          payload: {
            message: 'Invalid JSON WebSocket message',
            code: 'INVALID_WS_JSON',
          },
          timestamp: new Date().toISOString(),
        });
        return;
      }

      const parsed = WebSocketClientMessageSchema.safeParse(json);
      if (!parsed.success) {
        sendWsEvent(ws, {
          type: 'error',
          payload: {
            message: 'Unsupported WebSocket client message',
            code: 'INVALID_WS_MESSAGE',
          },
          timestamp: new Date().toISOString(),
        });
        return;
      }

      const msg = parsed.data;
      const now = new Date().toISOString();

      if (msg.type === 'ping') {
        sendWsEvent(ws, {
          type: 'heartbeat',
          payload: { serverTime: now },
          timestamp: now,
        });
        return;
      }

      if (msg.type === 'request_snapshot') {
        sendWsEvent(ws, {
          type: 'state.snapshot',
          payload: store.getSnapshot(
            reverseHub.listAgents(),
            reverseHub.listCommands(),
          ),
          timestamp: now,
        });
        return;
      }

      if (msg.type === 'subscribe_logs' && msg.runId) {
        const logs = store.getRunLogs(msg.runId);
        for (const entry of logs) {
          sendWsEvent(ws, {
            type: 'run.log',
            payload: entry,
            timestamp: entry.timestamp,
          });
        }
      }
    });
  });

  // ---------------------------------------------------------------------------
  // Start listening
  // ---------------------------------------------------------------------------
  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(requestedPort, host);
  });

  const address = server.address() as AddressInfo | null;
  boundPort = address ? address.port : requestedPort;
  daemonUrl = buildDaemonUrl(host, boundPort);
  wsUrl = buildDaemonWsUrl(host, boundPort);
  mcpHttpUrl = buildMcpHttpUrl(daemonUrl);

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) {
      return;
    }
    closed = true;

    unsubscribeStoreEvents();
    reverseHub.close();
    await Promise.all([agentRunner.shutdown(), tmuxRunner.shutdown()]);

    if (mcpHttpHandler?.close) {
      try {
        await mcpHttpHandler.close();
      } catch {
        // Ignore MCP handler shutdown error.
      }
    }

    for (const client of wss.clients) {
      try {
        client.terminate();
      } catch {
        // Ignore terminate error.
      }
    }

    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });

    server.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  };

  return {
    host,
    port: boundPort,
    daemonUrl,
    wsUrl,
    mcpHttpUrl,
    server,
    wss,
    store,
    agentRunner,
    tmuxRunner,
    reverseHub,
    setMcpHttpHandler: (handler?: McpHttpHandler) => {
      mcpHttpHandler = handler;
    },
    close,
  };
}
