export {
  KnottyBridgeClient,
  KnottyBridgeError,
  type AckCommandResponse,
  type ClearCompletedResponse,
  type CreateTaskRequest,
  type DaemonHealthResponse,
  type DeleteResponse,
  type KnottyBridgeClientOptions,
  type ListTasksFilter,
  type ReportTaskProgressInput,
  type SendAgentCommandInput,
  type TaskDetailResponse,
  type TaskMutationResponse,
} from './bridge-client.js';

export {
  createKnottyMcpServer,
  KNOTTY_MCP_PROMPT_NAMES,
  KNOTTY_MCP_RESOURCE_URIS,
  KNOTTY_MCP_SERVER_NAME,
  KNOTTY_MCP_SERVER_VERSION,
  KNOTTY_MCP_TOOL_NAMES,
} from './server.js';

export {
  createMcpHttpHandler,
  isAllowedLocalOrigin,
  type McpHttpHandler,
  type McpHttpHandlerOptions,
} from './http-transport.js';
