import {
  DEFAULT_COMMAND_POLL_TIMEOUT_MS,
  DEFAULT_DAEMON_URL,
  REST_PATHS,
  type AckControlCommandInput,
  type AgentActivityState,
  type AgentCapabilitiesResponse,
  type AgentHeartbeatInput,
  type AgentLogEntry,
  type AgentLogStream,
  type AgentProfile,
  type AgentRun,
  type AppearanceSettings,
  type AppStateSnapshot,
  type ConnectedAgent,
  type ControlCommand,
  type ControlCommandType,
  type CreateTaskInput,
  type CreateWorkspacePresetInput,
  type DispatchTaskInput,
  type ExecutionMode,
  type ExternalAgentSessionsResponse,
  type ImportExternalSessionInput,
  type RegisterAgentInput,
  type SteerTaskInput,
  type Task,
  type TaskFocusResponse,
  type TaskPriority,
  type TaskStatus,
  type UpdateAppearanceSettingsInput,
  type UpdateTaskInput,
  type UpdateWorkspacePresetInput,
  type WorkspacePreset,
} from '@knotty/shared';

export interface KnottyBridgeClientOptions {
  daemonUrl?: string;
  fetchImpl?: typeof fetch;
  defaultTimeoutMs?: number;
}

export interface DaemonHealthResponse {
  ok: boolean;
  protocolVersion?: string;
  daemonUrl?: string;
  wsUrl?: string;
  mcpHttpUrl?: string;
  mcpEnabled?: boolean;
  tmuxAvailable?: boolean;
  tmuxSession?: string;
  pid?: number;
  uptimeMs?: number;
  [key: string]: unknown;
}

export interface ListTasksFilter {
  status?: TaskStatus;
  priority?: TaskPriority;
  workingDir?: string;
}

export interface ListExternalSessionsFilter {
  profileId?: string;
  query?: string;
  limit?: number;
}

export type CreateTaskRequest = CreateTaskInput & {
  autoDispatch?: boolean;
  executionMode?: ExecutionMode;
};

export interface TaskMutationResponse {
  task: Task;
  run?: AgentRun | null;
  command?: ControlCommand | null;
}

export interface TaskDetailResponse {
  task: Task;
  runs: AgentRun[];
  logs: AgentLogEntry[];
}

export interface DeleteResponse {
  deleted: boolean;
  id: string;
}

export interface ClearCompletedResponse {
  clearedIds: string[];
  remainingCount: number;
}

export interface ReportTaskProgressInput {
  progress?: number | null;
  progressNote?: string | null;
  status?: TaskStatus;
  agentActivity?: AgentActivityState;
  agentActivityDetail?: string | null;
  log?: string;
  stream?: AgentLogStream;
}

export interface SendAgentCommandInput {
  type: ControlCommandType;
  taskId?: string | null;
  payload?: Record<string, unknown>;
}

export interface AckCommandResponse {
  command: ControlCommand;
  task?: Task | null;
}

export class KnottyBridgeError extends Error {
  readonly status?: number;
  readonly code?: string;
  readonly url: string;
  readonly isConnectionError: boolean;

  constructor(
    message: string,
    options: {
      url: string;
      status?: number;
      code?: string;
      isConnectionError?: boolean;
      cause?: unknown;
    },
  ) {
    super(message, { cause: options.cause });
    this.name = 'KnottyBridgeError';
    this.url = options.url;
    this.status = options.status;
    this.code = options.code;
    this.isConnectionError = options.isConnectionError ?? false;
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const LONG_POLL_TIMEOUT_BUFFER_MS = 10_000;

function normalizeDaemonUrl(url?: string): string {
  const raw = url?.trim() || process.env.KNOTTY_DAEMON_URL?.trim() || DEFAULT_DAEMON_URL;
  return raw.replace(/\/+$/, '');
}

function extractErrorDetails(body: unknown): { message?: string; code?: string } {
  if (typeof body === 'string') {
    const trimmed = body.trim();
    return trimmed ? { message: trimmed } : {};
  }
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    const rawError = record.error;
    const rawMessage = record.message;
    const rawCode = record.code;

    if (typeof rawMessage === 'string' && rawMessage.trim()) {
      return {
        message: rawMessage.trim(),
        code: typeof rawCode === 'string' ? rawCode : undefined,
      };
    }
    if (typeof rawError === 'string' && rawError.trim()) {
      return {
        message: rawError.trim(),
        code: typeof rawCode === 'string' ? rawCode : undefined,
      };
    }
    if (rawError && typeof rawError === 'object') {
      const nested = rawError as Record<string, unknown>;
      return {
        message: typeof nested.message === 'string' ? nested.message.trim() : undefined,
        code: typeof nested.code === 'string' ? nested.code : undefined,
      };
    }
  }
  return {};
}

function describeFetchError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const cause = (error as Error & { cause?: unknown }).cause;
  if (cause && typeof cause === 'object') {
    const causeRecord = cause as Record<string, unknown>;
    const code = typeof causeRecord.code === 'string' ? causeRecord.code : undefined;
    const msg = typeof causeRecord.message === 'string' ? causeRecord.message : undefined;
    if (code && msg) {
      return `${code}: ${msg}`;
    }
    if (code) {
      return `${error.message} (${code})`;
    }
    if (msg) {
      return `${error.message} (${msg})`;
    }
  }
  return error.message;
}

function createRequestSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;

  const timer =
    timeoutMs > 0 && Number.isFinite(timeoutMs)
      ? setTimeout(() => {
          timedOut = true;
          controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
        }, timeoutMs)
      : undefined;

  const onExternalAbort = (): void => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

export class KnottyBridgeClient {
  readonly daemonUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly defaultTimeoutMs: number;

  constructor(options?: string | KnottyBridgeClientOptions) {
    const normalizedOptions: KnottyBridgeClientOptions =
      typeof options === 'string' ? { daemonUrl: options } : (options ?? {});
    this.daemonUrl = normalizeDaemonUrl(normalizedOptions.daemonUrl);
    this.fetchImpl = normalizedOptions.fetchImpl ?? globalThis.fetch;
    this.defaultTimeoutMs = normalizedOptions.defaultTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    options?: {
      query?: Record<string, string | number | undefined>;
      body?: unknown;
      timeoutMs?: number;
      signal?: AbortSignal;
    },
  ): Promise<T> {
    const urlObj = new URL(`${this.daemonUrl}${path}`);
    if (options?.query) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value !== undefined && value !== '') {
          urlObj.searchParams.set(key, String(value));
        }
      }
    }
    const url = urlObj.toString();

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    let encodedBody: string | undefined;
    if (options?.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      encodedBody = JSON.stringify(options.body);
    }

    const timeoutMs = options?.timeoutMs ?? this.defaultTimeoutMs;
    const { signal, cleanup, didTimeout } = createRequestSignal(timeoutMs, options?.signal);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        body: encodedBody,
        signal,
      });
    } catch (error) {
      cleanup();
      if (didTimeout()) {
        throw new KnottyBridgeError(
          `Knotty daemon at ${this.daemonUrl} did not respond within ${timeoutMs}ms (${method} ${path}). Verify that the Knotty daemon is running and responsive.`,
          {
            url,
            code: 'DAEMON_TIMEOUT',
            isConnectionError: true,
            cause: error,
          },
        );
      }
      if (options?.signal?.aborted) {
        throw new KnottyBridgeError(`Request to Knotty daemon was aborted (${method} ${path}).`, {
          url,
          code: 'REQUEST_ABORTED',
          isConnectionError: false,
          cause: error,
        });
      }
      const reason = describeFetchError(error);
      throw new KnottyBridgeError(
        `Cannot reach Knotty daemon at ${this.daemonUrl} (${reason}). Start the Knotty desktop app or daemon (default ${DEFAULT_DAEMON_URL}), or set KNOTTY_DAEMON_URL.`,
        {
          url,
          code: 'DAEMON_UNREACHABLE',
          isConnectionError: true,
          cause: error,
        },
      );
    }

    try {
      const contentType = response.headers.get('content-type') ?? '';
      const rawText = await response.text();
      let parsedBody: unknown = undefined;

      if (rawText.length > 0) {
        if (contentType.includes('application/json')) {
          try {
            parsedBody = JSON.parse(rawText);
          } catch {
            parsedBody = rawText;
          }
        } else {
          try {
            parsedBody = JSON.parse(rawText);
          } catch {
            parsedBody = rawText;
          }
        }
      }

      if (!response.ok) {
        const details = extractErrorDetails(parsedBody);
        const detailText = details.message ?? (response.statusText || `HTTP ${response.status}`);
        throw new KnottyBridgeError(
          `Knotty daemon returned HTTP ${response.status} for ${method} ${path}: ${detailText}`,
          {
            url,
            status: response.status,
            code: details.code ?? `HTTP_${response.status}`,
            isConnectionError: false,
          },
        );
      }

      return parsedBody as T;
    } finally {
      cleanup();
    }
  }

  // ---- Health & Snapshot ----

  async getHealth(): Promise<DaemonHealthResponse> {
    return this.request<DaemonHealthResponse>('GET', REST_PATHS.health);
  }

  async getState(): Promise<AppStateSnapshot> {
    return this.request<AppStateSnapshot>('GET', REST_PATHS.state);
  }

  // ---- Tasks ----

  async listTasks(filter?: ListTasksFilter): Promise<Task[]> {
    const res = await this.request<{ tasks: Task[] }>('GET', REST_PATHS.tasks, {
      query: {
        status: filter?.status,
        priority: filter?.priority,
        workingDir: filter?.workingDir,
      },
    });
    return res.tasks;
  }

  async createTask(input: CreateTaskRequest): Promise<TaskMutationResponse> {
    return this.request<TaskMutationResponse>('POST', REST_PATHS.tasks, {
      body: input,
    });
  }

  async getTask(id: string): Promise<TaskDetailResponse> {
    return this.request<TaskDetailResponse>('GET', REST_PATHS.task(id));
  }

  async updateTask(id: string, input: UpdateTaskInput): Promise<Task> {
    const res = await this.request<{ task: Task }>('PATCH', REST_PATHS.task(id), {
      body: input,
    });
    return res.task;
  }

  async deleteTask(id: string): Promise<DeleteResponse> {
    const res = await this.request<DeleteResponse | undefined>('DELETE', REST_PATHS.task(id));
    return res ?? { deleted: true, id };
  }

  async clearCompletedTasks(): Promise<ClearCompletedResponse> {
    return this.request<ClearCompletedResponse>('POST', `${REST_PATHS.tasks}/clear-completed`);
  }

  async reorderTasks(taskIds: string[]): Promise<Task[]> {
    const res = await this.request<{ tasks: Task[] }>('POST', REST_PATHS.taskReorder, {
      body: { taskIds },
    });
    return res.tasks;
  }

  async dispatchTask(id: string, input?: DispatchTaskInput): Promise<TaskMutationResponse> {
    return this.request<TaskMutationResponse>('POST', REST_PATHS.taskDispatch(id), {
      body: input ?? {},
    });
  }

  async pauseTask(id: string): Promise<TaskMutationResponse> {
    return this.request<TaskMutationResponse>('POST', REST_PATHS.taskPause(id));
  }

  async resumeTask(id: string): Promise<TaskMutationResponse> {
    return this.request<TaskMutationResponse>('POST', REST_PATHS.taskResume(id));
  }

  async cancelTask(id: string): Promise<TaskMutationResponse> {
    return this.request<TaskMutationResponse>('POST', REST_PATHS.taskCancel(id));
  }

  async steerTask(id: string, input: SteerTaskInput): Promise<TaskMutationResponse> {
    return this.request<TaskMutationResponse>('POST', REST_PATHS.taskSteer(id), {
      body: input,
    });
  }

  async focusTask(id: string): Promise<TaskFocusResponse> {
    return this.request<TaskFocusResponse>('POST', REST_PATHS.taskFocus(id));
  }

  async reportTaskProgress(id: string, input: ReportTaskProgressInput): Promise<Task> {
    const res = await this.request<{ task: Task }>('POST', `${REST_PATHS.task(id)}/progress`, {
      body: input,
    });
    return res.task;
  }

  // ---- Workspaces ----

  async listWorkspaces(): Promise<WorkspacePreset[]> {
    const res = await this.request<{ workspaces: WorkspacePreset[] }>('GET', REST_PATHS.workspaces);
    return res.workspaces;
  }

  async createWorkspace(input: CreateWorkspacePresetInput): Promise<WorkspacePreset> {
    const res = await this.request<{ workspace: WorkspacePreset }>('POST', REST_PATHS.workspaces, {
      body: input,
    });
    return res.workspace;
  }

  async updateWorkspace(id: string, input: UpdateWorkspacePresetInput): Promise<WorkspacePreset> {
    const res = await this.request<{ workspace: WorkspacePreset }>(
      'PATCH',
      REST_PATHS.workspace(id),
      {
        body: input,
      },
    );
    return res.workspace;
  }

  async deleteWorkspace(id: string): Promise<DeleteResponse> {
    const res = await this.request<DeleteResponse | undefined>(
      'DELETE',
      REST_PATHS.workspace(id),
    );
    return res ?? { deleted: true, id };
  }

  // ---- Settings ----

  async getSettings(): Promise<AppearanceSettings> {
    const res = await this.request<{ settings: AppearanceSettings }>('GET', REST_PATHS.settings);
    return res.settings;
  }

  async updateSettings(input: UpdateAppearanceSettingsInput): Promise<AppearanceSettings> {
    const res = await this.request<{ settings: AppearanceSettings }>('PATCH', REST_PATHS.settings, {
      body: input,
    });
    return res.settings;
  }

  // ---- Local CLI Agent Profiles & Capabilities ----

  async listAgentProfiles(): Promise<AgentProfile[]> {
    const res = await this.request<{ profiles: AgentProfile[] }>('GET', REST_PATHS.agentProfiles);
    return res.profiles;
  }

  async getAgentCapabilities(): Promise<AgentCapabilitiesResponse> {
    return this.request<AgentCapabilitiesResponse>('GET', REST_PATHS.agentCapabilities);
  }

  // ---- External Historical Agent Sessions ----

  async listExternalSessions(
    filter?: ListExternalSessionsFilter,
  ): Promise<ExternalAgentSessionsResponse> {
    return this.request<ExternalAgentSessionsResponse>('GET', REST_PATHS.agentSessions, {
      query: {
        profileId: filter?.profileId,
        query: filter?.query,
        limit: filter?.limit,
      },
    });
  }

  async importExternalSession(
    input: ImportExternalSessionInput,
  ): Promise<TaskMutationResponse> {
    return this.request<TaskMutationResponse>('POST', REST_PATHS.agentSessionImport, {
      body: input,
    });
  }

  // ---- Connected External MCP Agents & Reverse-Control Commands ----

  async listAgents(): Promise<ConnectedAgent[]> {
    const res = await this.request<{ agents: ConnectedAgent[] }>('GET', REST_PATHS.agents);
    return res.agents;
  }

  async getAgent(id: string): Promise<ConnectedAgent> {
    const res = await this.request<{ agent: ConnectedAgent }>('GET', REST_PATHS.agent(id));
    return res.agent;
  }

  async registerAgent(input: RegisterAgentInput): Promise<ConnectedAgent> {
    const res = await this.request<{ agent: ConnectedAgent }>('POST', REST_PATHS.agentRegister, {
      body: input,
    });
    return res.agent;
  }

  async disconnectAgent(id: string): Promise<DeleteResponse> {
    const res = await this.request<DeleteResponse | undefined>('DELETE', REST_PATHS.agent(id));
    return res ?? { deleted: true, id };
  }

  async heartbeatAgent(id: string, input?: AgentHeartbeatInput): Promise<ConnectedAgent> {
    const res = await this.request<{ agent: ConnectedAgent }>(
      'POST',
      REST_PATHS.agentHeartbeat(id),
      {
        body: input ?? {},
      },
    );
    return res.agent;
  }

  async listAgentCommands(id: string): Promise<ControlCommand[]> {
    const res = await this.request<{ commands: ControlCommand[] }>(
      'GET',
      REST_PATHS.agentCommands(id),
    );
    return res.commands;
  }

  async sendAgentCommand(id: string, input: SendAgentCommandInput): Promise<ControlCommand> {
    const res = await this.request<{ command: ControlCommand }>(
      'POST',
      REST_PATHS.agentCommands(id),
      {
        body: {
          agentId: id,
          type: input.type,
          taskId: input.taskId ?? null,
          payload: input.payload ?? {},
        },
      },
    );
    return res.command;
  }

  async pollAgentCommands(
    id: string,
    timeoutMs: number = DEFAULT_COMMAND_POLL_TIMEOUT_MS,
    signal?: AbortSignal,
  ): Promise<ControlCommand[]> {
    const clampedTimeout = Math.max(0, Math.min(55_000, Math.trunc(timeoutMs)));
    const res = await this.request<{ commands: ControlCommand[] }>('GET', REST_PATHS.agentPoll(id), {
      query: { timeoutMs: clampedTimeout },
      timeoutMs: Math.max(this.defaultTimeoutMs, clampedTimeout + LONG_POLL_TIMEOUT_BUFFER_MS),
      signal,
    });
    return res.commands;
  }

  async ackCommand(id: string, input: AckControlCommandInput): Promise<AckCommandResponse> {
    return this.request<AckCommandResponse>('POST', REST_PATHS.commandAck(id), {
      body: input,
    });
  }
}
