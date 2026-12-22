import { z } from 'zod';
import { AgentProfileSchema } from './types/agent.js';
import { ConnectedAgentSchema, ControlCommandSchema } from './types/control.js';
import { AgentLogEntrySchema, AgentRunSchema } from './types/run.js';
import { AppearanceSettingsSchema } from './types/settings.js';
import { AppStateSnapshotSchema } from './types/snapshot.js';
import { TaskSchema } from './types/task.js';
import { WorkspacePresetSchema } from './types/workspace.js';

export const DEFAULT_DAEMON_HOST = '127.0.0.1';
export const DEFAULT_DAEMON_PORT = 47891;
export const DEFAULT_DAEMON_URL = `http://${DEFAULT_DAEMON_HOST}:${DEFAULT_DAEMON_PORT}`;
export const DEFAULT_WS_PATH = '/ws';
export const DEFAULT_MCP_HTTP_PATH = '/mcp';
export const DEFAULT_DAEMON_WS_URL = `ws://${DEFAULT_DAEMON_HOST}:${DEFAULT_DAEMON_PORT}${DEFAULT_WS_PATH}`;

export const KNOTTY_PROTOCOL_VERSION = '1.0.0';
export const AGENT_HEARTBEAT_TIMEOUT_MS = 45_000;
export const DEFAULT_COMMAND_POLL_TIMEOUT_MS = 25_000;

export function buildDaemonUrl(
  host: string = DEFAULT_DAEMON_HOST,
  port: number = DEFAULT_DAEMON_PORT,
): string {
  return `http://${host}:${port}`;
}

export function buildDaemonWsUrl(
  host: string = DEFAULT_DAEMON_HOST,
  port: number = DEFAULT_DAEMON_PORT,
): string {
  return `ws://${host}:${port}${DEFAULT_WS_PATH}`;
}

export function buildMcpHttpUrl(daemonUrl: string = DEFAULT_DAEMON_URL): string {
  return `${daemonUrl.replace(/\/+$/, '')}${DEFAULT_MCP_HTTP_PATH}`;
}

const enc = (value: string): string => encodeURIComponent(value);

export const REST_PATHS = {
  health: '/api/health',
  state: '/api/state',
  tasks: '/api/tasks',
  task: (id: string) => `/api/tasks/${enc(id)}`,
  taskReorder: '/api/tasks/reorder',
  taskDispatch: (id: string) => `/api/tasks/${enc(id)}/dispatch`,
  taskPause: (id: string) => `/api/tasks/${enc(id)}/pause`,
  taskResume: (id: string) => `/api/tasks/${enc(id)}/resume`,
  taskCancel: (id: string) => `/api/tasks/${enc(id)}/cancel`,
  taskSteer: (id: string) => `/api/tasks/${enc(id)}/steer`,
  taskFocus: (id: string) => `/api/tasks/${enc(id)}/focus`,
  taskScreen: (id: string) => `/api/tasks/${enc(id)}/screen`,
  workspaces: '/api/workspaces',
  workspace: (id: string) => `/api/workspaces/${enc(id)}`,
  settings: '/api/settings',
  agentProfiles: '/api/agent-profiles',
  agentProfile: (id: string) => `/api/agent-profiles/${enc(id)}`,
  agentCapabilities: '/api/agent-capabilities',
  agentSessions: '/api/agent-sessions',
  agentSessionImport: '/api/agent-sessions/import',
  runs: '/api/runs',
  run: (id: string) => `/api/runs/${enc(id)}`,
  runLogs: (id: string) => `/api/runs/${enc(id)}/logs`,
  runPause: (id: string) => `/api/runs/${enc(id)}/pause`,
  runResume: (id: string) => `/api/runs/${enc(id)}/resume`,
  runCancel: (id: string) => `/api/runs/${enc(id)}/cancel`,
  runSteer: (id: string) => `/api/runs/${enc(id)}/steer`,
  agents: '/api/agents',
  agent: (id: string) => `/api/agents/${enc(id)}`,
  agentRegister: '/api/agents/register',
  agentHeartbeat: (id: string) => `/api/agents/${enc(id)}/heartbeat`,
  agentCommands: (id: string) => `/api/agents/${enc(id)}/commands`,
  agentPoll: (id: string) => `/api/agents/${enc(id)}/poll`,
  commands: '/api/commands',
  command: (id: string) => `/api/commands/${enc(id)}`,
  commandAck: (id: string) => `/api/commands/${enc(id)}/ack`,
  mcpConfig: '/api/mcp/config',
  mcp: DEFAULT_MCP_HTTP_PATH,
  ws: DEFAULT_WS_PATH,
} as const;

export const TaskScreenResponseSchema = z.object({
  available: z.boolean(),
  ansiScreen: z.string(),
  plainScreen: z.string(),
  cols: z.number().int().nonnegative(),
  rows: z.number().int().nonnegative(),
  paneDead: z.boolean(),
  paneDeadStatus: z.number().int().nullable().optional(),
  session: z.string().nullable().optional(),
  windowId: z.string().nullable(),
  windowName: z.string().nullable().optional(),
  paneId: z.string().nullable(),
});
export type TaskScreenResponse = z.infer<typeof TaskScreenResponseSchema>;

export const WebSocketServerEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('state.snapshot'),
    payload: AppStateSnapshotSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('task.created'),
    payload: TaskSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('task.updated'),
    payload: TaskSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('task.deleted'),
    payload: z.object({ id: z.string().min(1) }),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('tasks.reordered'),
    payload: z.object({ taskIds: z.array(z.string().min(1)) }),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('workspace.created'),
    payload: WorkspacePresetSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('workspace.updated'),
    payload: WorkspacePresetSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('workspace.deleted'),
    payload: z.object({ id: z.string().min(1) }),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('settings.updated'),
    payload: AppearanceSettingsSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('agent_profiles.updated'),
    payload: z.array(AgentProfileSchema),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('run.started'),
    payload: AgentRunSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('run.updated'),
    payload: AgentRunSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('run.log'),
    payload: AgentLogEntrySchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('agent.connected'),
    payload: ConnectedAgentSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('agent.updated'),
    payload: ConnectedAgentSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('agent.disconnected'),
    payload: z.object({ id: z.string().min(1) }),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('command.created'),
    payload: ControlCommandSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('command.updated'),
    payload: ControlCommandSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('heartbeat'),
    payload: z.object({ serverTime: z.string() }),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('error'),
    payload: z.object({
      message: z.string(),
      code: z.string().optional(),
    }),
    timestamp: z.string(),
  }),
]);
export type WebSocketServerEvent = z.infer<typeof WebSocketServerEventSchema>;

export const WebSocketClientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ping') }),
  z.object({ type: z.literal('request_snapshot') }),
  z.object({
    type: z.literal('subscribe_logs'),
    runId: z.string().min(1).optional(),
  }),
]);
export type WebSocketClientMessage = z.infer<typeof WebSocketClientMessageSchema>;
