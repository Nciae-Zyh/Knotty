import {
  DEFAULT_DAEMON_URL,
  DEFAULT_DAEMON_WS_URL,
  REST_PATHS,
  WebSocketServerEventSchema,
  type AgentCapabilitiesResponse,
  type AgentLogEntry,
  type AgentProfile,
  type AgentRun,
  type AppearanceSettings,
  type AppStateSnapshot,
  type ConnectedAgent,
  type ControlCommand,
  type CreateAgentProfileInput,
  type CreateControlCommandInput,
  type CreateTaskInput,
  type CreateWorkspacePresetInput,
  type DispatchTaskInput,
  type ExecutionMode,
  type ExternalAgentSessionsResponse,
  type ImportExternalSessionInput,
  type McpClientConfigs,
  type Task,
  type TaskFocusResponse,
  type TaskScreenResponse,
  type UpdateAgentProfileInput,
  type UpdateAppearanceSettingsInput,
  type UpdateTaskInput,
  type UpdateWorkspacePresetInput,
  type WebSocketServerEvent,
  type WorkspacePreset,
} from '@knotty/shared';

export interface McpConfigResponse {
  daemonUrl: string;
  mcpHttpUrl: string;
  mcpCliPath: string;
  configs: McpClientConfigs;
}

export interface TaskMutationResponse {
  task: Task;
  run?: AgentRun;
  command?: ControlCommand;
}

export class KnottyApiClient {
  readonly baseUrl: string;
  readonly wsUrl: string;

  constructor(baseUrl = DEFAULT_DAEMON_URL, wsUrl = DEFAULT_DAEMON_WS_URL) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.wsUrl = wsUrl;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errBody = (await res.json()) as { error?: string; message?: string };
        detail = errBody.error || errBody.message || detail;
      } catch {
        // ignore JSON parse failure
      }
      throw new Error(detail);
    }
    return (await res.json()) as T;
  }

  async getHealth(): Promise<{
    ok: boolean;
    mcpEnabled?: boolean;
    tmuxAvailable?: boolean;
    tmuxSession?: string;
  }> {
    return this.request(REST_PATHS.health);
  }

  async getState(): Promise<AppStateSnapshot> {
    return this.request<AppStateSnapshot>(REST_PATHS.state);
  }

  async createTask(
    input: CreateTaskInput & { autoDispatch?: boolean; executionMode?: ExecutionMode },
  ): Promise<TaskMutationResponse> {
    return this.request<TaskMutationResponse>(REST_PATHS.tasks, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async getTaskDetail(id: string): Promise<{
    task: Task;
    runs: AgentRun[];
    logs: AgentLogEntry[];
  }> {
    return this.request<{ task: Task; runs: AgentRun[]; logs: AgentLogEntry[] }>(
      REST_PATHS.task(id),
    );
  }

  async updateTask(id: string, input: UpdateTaskInput): Promise<{ task: Task }> {
    return this.request<{ task: Task }>(REST_PATHS.task(id), {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  async unbindTaskSession(id: string): Promise<{ task: Task }> {
    return this.updateTask(id, {
      resumeSessionId: null,
      sessionProfileId: null,
      sessionBoundAt: null,
      initialPromptDispatched: false,
    });
  }

  async deleteTask(id: string): Promise<{ deleted: boolean; id: string }> {
    return this.request<{ deleted: boolean; id: string }>(REST_PATHS.task(id), {
      method: 'DELETE',
    });
  }

  async clearCompleted(): Promise<{ clearedIds: string[]; remainingCount: number }> {
    return this.request<{ clearedIds: string[]; remainingCount: number }>(
      '/api/tasks/clear-completed',
      {
        method: 'POST',
      },
    );
  }

  async dispatchTask(id: string, input?: DispatchTaskInput): Promise<TaskMutationResponse> {
    return this.request<TaskMutationResponse>(REST_PATHS.taskDispatch(id), {
      method: 'POST',
      body: JSON.stringify(input ?? {}),
    });
  }

  async pauseTask(id: string): Promise<TaskMutationResponse> {
    return this.request<TaskMutationResponse>(REST_PATHS.taskPause(id), {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  async resumeTask(id: string): Promise<TaskMutationResponse> {
    return this.request<TaskMutationResponse>(REST_PATHS.taskResume(id), {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  async cancelTask(id: string): Promise<TaskMutationResponse> {
    return this.request<TaskMutationResponse>(REST_PATHS.taskCancel(id), {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  async steerTask(id: string, message: string): Promise<TaskMutationResponse> {
    return this.request<TaskMutationResponse>(REST_PATHS.taskSteer(id), {
      method: 'POST',
      body: JSON.stringify({ message }),
    });
  }

  async focusTask(id: string): Promise<TaskFocusResponse> {
    return this.request<TaskFocusResponse>(REST_PATHS.taskFocus(id), {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  async getTaskScreen(id: string): Promise<TaskScreenResponse> {
    return this.request<TaskScreenResponse>(REST_PATHS.taskScreen(id));
  }

  async createWorkspace(
    input: CreateWorkspacePresetInput,
  ): Promise<{ workspace: WorkspacePreset }> {
    return this.request<{ workspace: WorkspacePreset }>(REST_PATHS.workspaces, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async updateWorkspace(
    id: string,
    input: UpdateWorkspacePresetInput,
  ): Promise<{ workspace: WorkspacePreset }> {
    return this.request<{ workspace: WorkspacePreset }>(REST_PATHS.workspace(id), {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  async deleteWorkspace(id: string): Promise<{ deleted: boolean; id: string }> {
    return this.request<{ deleted: boolean; id: string }>(REST_PATHS.workspace(id), {
      method: 'DELETE',
    });
  }

  async updateSettings(
    input: UpdateAppearanceSettingsInput,
  ): Promise<{ settings: AppearanceSettings }> {
    return this.request<{ settings: AppearanceSettings }>(REST_PATHS.settings, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  async createAgentProfile(
    input: CreateAgentProfileInput,
  ): Promise<{ profile: AgentProfile }> {
    return this.request<{ profile: AgentProfile }>(REST_PATHS.agentProfiles, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async updateAgentProfile(
    id: string,
    input: UpdateAgentProfileInput,
  ): Promise<{ profile: AgentProfile }> {
    return this.request<{ profile: AgentProfile }>(REST_PATHS.agentProfile(id), {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  async deleteAgentProfile(id: string): Promise<{ deleted: boolean; id: string }> {
    return this.request<{ deleted: boolean; id: string }>(REST_PATHS.agentProfile(id), {
      method: 'DELETE',
    });
  }

  async getRunLogs(runId: string): Promise<AgentLogEntry[]> {
    const res = await this.request<{ logs?: AgentLogEntry[] } | AgentLogEntry[]>(
      REST_PATHS.runLogs(runId),
    );
    if (Array.isArray(res)) return res;
    return res.logs ?? [];
  }

  async getAgents(): Promise<ConnectedAgent[]> {
    const res = await this.request<{ agents?: ConnectedAgent[] } | ConnectedAgent[]>(
      REST_PATHS.agents,
    );
    if (Array.isArray(res)) return res;
    return res.agents ?? [];
  }

  async sendAgentCommand(
    agentId: string,
    input: Omit<CreateControlCommandInput, 'agentId'>,
  ): Promise<{ command: ControlCommand }> {
    return this.request<{ command: ControlCommand }>(REST_PATHS.agentCommands(agentId), {
      method: 'POST',
      body: JSON.stringify({
        agentId,
        ...input,
      }),
    });
  }

  async getMcpConfig(): Promise<McpConfigResponse> {
    return this.request<McpConfigResponse>(REST_PATHS.mcpConfig);
  }

  async getAgentCapabilities(refresh = false): Promise<AgentCapabilitiesResponse> {
    const suffix = refresh ? '?refresh=1' : '';
    return this.request<AgentCapabilitiesResponse>(`${REST_PATHS.agentCapabilities}${suffix}`);
  }

  async listExternalSessions(params?: {
    profileId?: string;
    query?: string;
    limit?: number;
  }): Promise<ExternalAgentSessionsResponse> {
    const search = new URLSearchParams();
    if (params?.profileId && params.profileId !== 'all') {
      search.set('profileId', params.profileId);
    }
    if (params?.query?.trim()) {
      search.set('query', params.query.trim());
    }
    if (typeof params?.limit === 'number' && params.limit > 0) {
      search.set('limit', String(Math.trunc(params.limit)));
    }
    const qs = search.toString();
    return this.request<ExternalAgentSessionsResponse>(
      `${REST_PATHS.agentSessions}${qs ? `?${qs}` : ''}`,
    );
  }

  async importExternalSession(
    input: ImportExternalSessionInput,
  ): Promise<TaskMutationResponse> {
    return this.request<TaskMutationResponse>(REST_PATHS.agentSessionImport, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }
}

export class KnottySocket {
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private retryDelayMs = 1000;

  constructor(
    private readonly url: string,
    private readonly onEvent: (event: WebSocketServerEvent) => void,
    private readonly onConnectionChange: (connected: boolean) => void,
  ) {}

  connect(): void {
    this.disposed = false;
    this.openSocket();
  }

  private openSocket(): void {
    if (this.disposed || typeof WebSocket === 'undefined') return;
    try {
      const ws = new WebSocket(this.url);
      this.ws = ws;

      ws.onopen = () => {
        this.retryDelayMs = 1000;
        this.onConnectionChange(true);
      };

      ws.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(String(msg.data));
          const result = WebSocketServerEventSchema.safeParse(parsed);
          if (result.success) {
            this.onEvent(result.data);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
        }
        this.onConnectionChange(false);
        this.scheduleReconnect();
      };

      ws.onerror = () => {
        // onclose will handle reconnect
      };
    } catch {
      this.onConnectionChange(false);
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer) return;
    const delay = this.retryDelayMs;
    this.retryDelayMs = Math.min(8000, Math.round(this.retryDelayMs * 1.6));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
