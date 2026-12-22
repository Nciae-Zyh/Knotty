import crypto from 'node:crypto';
import {
  AGENT_HEARTBEAT_TIMEOUT_MS,
  AckControlCommandInputSchema,
  AgentHeartbeatInputSchema,
  ConnectedAgentSchema,
  ControlCommandSchema,
  CreateControlCommandInputSchema,
  DEFAULT_COMMAND_POLL_TIMEOUT_MS,
  DispatchTaskInputSchema,
  ImportExternalSessionInputSchema,
  RegisterAgentInputSchema,
  SteerTaskInputSchema,
  extractMcpClientType,
  formatPromptWithWorkflow,
  isAntigravityAgent,
  isAntigravityDesktopMcpTarget,
  type AckControlCommandInput,
  type AgentHeartbeatInput,
  type AgentRun,
  type ConnectedAgent,
  type ControlCommand,
  type ControlCommandStatus,
  type ControlCommandType,
  type DispatchTaskInput,
  type ImportExternalSessionInput,
  type RegisterAgentInput,
  type Task,
  type TaskFocusResponse,
  type TaskScreenResponse,
} from '@knotty/shared';
import { resolveAntigravityModelId } from './agent-capabilities.js';
import type { AgentRunner, CliControlResult } from './agent-runner.js';
import { badRequest, conflict, notFound } from './errors.js';
import type { KnottyStore } from './store.js';
import type { TmuxRunner } from './tmux-runner.js';

export interface ReverseControlHubOptions {
  store: KnottyStore;
  agentRunner: AgentRunner;
  tmuxRunner?: TmuxRunner;
  heartbeatTimeoutMs?: number;
  reaperIntervalMs?: number;
  maxCommands?: number;
}

export interface TaskControlResult {
  task: Task;
  run?: AgentRun;
  command?: ControlCommand;
}

export interface CommandFilterOptions {
  agentId?: string;
  taskId?: string;
  status?: ControlCommandStatus;
}

interface PollWaiter {
  deliver: (commands: ControlCommand[]) => void;
  cancel: () => void;
}

const MAX_POLL_TIMEOUT_MS = 60_000;

export class ReverseControlHub {
  private readonly store: KnottyStore;
  private readonly agentRunner: AgentRunner;
  private readonly tmuxRunner?: TmuxRunner;
  private readonly heartbeatTimeoutMs: number;
  private readonly maxCommands: number;

  private agents = new Map<string, ConnectedAgent>();
  private commands: ControlCommand[] = [];
  private commandsById = new Map<string, ControlCommand>();
  private pollWaiters = new Map<string, PollWaiter[]>();
  private reaperTimer: ReturnType<typeof setInterval> | null = null;
  private unsubscribeStore: (() => void) | null = null;

  constructor(options: ReverseControlHubOptions) {
    this.store = options.store;
    this.agentRunner = options.agentRunner;
    this.tmuxRunner = options.tmuxRunner;
    this.heartbeatTimeoutMs =
      options.heartbeatTimeoutMs ?? AGENT_HEARTBEAT_TIMEOUT_MS;
    this.maxCommands = options.maxCommands ?? 500;

    this.unsubscribeStore = this.store.onEvent((event) => {
      if (event.type === 'task.updated') {
        const task = event.payload;
        if (task.status !== 'in_progress' && task.status !== 'paused') {
          this.releaseAgentsForTask(task.id);
        }
      } else if (event.type === 'task.deleted') {
        this.releaseAgentsForTask(event.payload.id);
      }
    });

    const reaperIntervalMs =
      options.reaperIntervalMs ??
      Math.min(10_000, Math.max(500, Math.floor(this.heartbeatTimeoutMs / 3)));

    this.reaperTimer = setInterval(() => {
      this.reapStaleAgents();
    }, reaperIntervalMs);
    this.reaperTimer.unref?.();
  }

  private releaseAgentsForTask(taskId: string): void {
    const now = new Date().toISOString();
    for (const agent of this.agents.values()) {
      if (agent.currentTaskId !== taskId) {
        continue;
      }
      agent.currentTaskId = null;
      if (agent.status !== 'disconnected') {
        agent.status = 'idle';
      }
      this.store.emitEvent({
        type: 'agent.updated',
        payload: { ...agent, capabilities: [...agent.capabilities] },
        timestamp: now,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Connected External MCP Agent Registry
  // ---------------------------------------------------------------------------

  listAgents(): ConnectedAgent[] {
    return [...this.agents.values()].map((agent) => ({
      ...agent,
      capabilities: [...agent.capabilities],
    }));
  }

  getAgent(agentId: string): ConnectedAgent | undefined {
    const found = this.agents.get(agentId);
    return found ? { ...found, capabilities: [...found.capabilities] } : undefined;
  }

  private getAgentOrThrow(agentId: string): ConnectedAgent {
    const found = this.agents.get(agentId);
    if (!found) {
      throw notFound(`Connected agent not found: ${agentId}`, 'AGENT_NOT_FOUND');
    }
    return found;
  }

  registerAgent(rawInput: RegisterAgentInput): ConnectedAgent {
    const parsed = RegisterAgentInputSchema.parse(rawInput);
    const now = new Date().toISOString();
    const id = parsed.id ?? crypto.randomUUID();
    const existing = this.agents.get(id);

    const agent: ConnectedAgent = ConnectedAgentSchema.parse({
      id,
      name: parsed.name,
      clientType: parsed.clientType,
      workingDir: parsed.workingDir ? parsed.workingDir.trim() || null : null,
      capabilities: [...parsed.capabilities],
      status: 'idle',
      currentTaskId: existing?.currentTaskId ?? null,
      registeredAt: existing?.registeredAt ?? now,
      lastHeartbeatAt: now,
    });

    this.agents.set(id, agent);
    this.store.emitEvent({
      type: 'agent.connected',
      payload: { ...agent, capabilities: [...agent.capabilities] },
      timestamp: now,
    });

    return { ...agent, capabilities: [...agent.capabilities] };
  }

  heartbeatAgent(
    agentId: string,
    rawInput: AgentHeartbeatInput = {},
  ): ConnectedAgent {
    const existing = this.getAgentOrThrow(agentId);
    const parsed = AgentHeartbeatInputSchema.parse(rawInput);
    const now = new Date().toISOString();

    const nextStatus =
      parsed.status ??
      (existing.status === 'disconnected' ? 'idle' : existing.status);

    const updated: ConnectedAgent = ConnectedAgentSchema.parse({
      ...existing,
      status: nextStatus,
      currentTaskId:
        parsed.currentTaskId !== undefined
          ? parsed.currentTaskId
          : existing.currentTaskId,
      workingDir:
        parsed.workingDir !== undefined
          ? parsed.workingDir
            ? parsed.workingDir.trim() || null
            : null
          : existing.workingDir,
      capabilities:
        parsed.capabilities !== undefined
          ? [...parsed.capabilities]
          : [...existing.capabilities],
      lastHeartbeatAt: now,
    });

    this.agents.set(agentId, updated);
    this.store.emitEvent({
      type: 'agent.updated',
      payload: { ...updated, capabilities: [...updated.capabilities] },
      timestamp: now,
    });

    return { ...updated, capabilities: [...updated.capabilities] };
  }

  disconnectAgent(agentId: string): boolean {
    if (!this.agents.has(agentId)) {
      throw notFound(`Connected agent not found: ${agentId}`, 'AGENT_NOT_FOUND');
    }

    this.cancelWaitersForAgent(agentId);
    this.agents.delete(agentId);
    this.store.emitEvent({
      type: 'agent.disconnected',
      payload: { id: agentId },
      timestamp: new Date().toISOString(),
    });
    return true;
  }

  reapStaleAgents(nowMs = Date.now()): string[] {
    const reaped: string[] = [];

    for (const agent of this.agents.values()) {
      if (agent.status === 'disconnected') {
        continue;
      }
      // Never reap an agent that is actively long-polling for commands; keep its heartbeat fresh.
      const activeWaiters = this.pollWaiters.get(agent.id);
      if (activeWaiters && activeWaiters.length > 0) {
        agent.lastHeartbeatAt = new Date(nowMs).toISOString();
        continue;
      }
      const lastSeenMs = Date.parse(agent.lastHeartbeatAt);
      if (Number.isNaN(lastSeenMs) || nowMs - lastSeenMs > this.heartbeatTimeoutMs) {
        agent.status = 'disconnected';
        this.cancelWaitersForAgent(agent.id);
        reaped.push(agent.id);
        const ts = new Date(nowMs).toISOString();
        this.store.emitEvent({
          type: 'agent.updated',
          payload: { ...agent, capabilities: [...agent.capabilities] },
          timestamp: ts,
        });
        this.store.emitEvent({
          type: 'agent.disconnected',
          payload: { id: agent.id },
          timestamp: ts,
        });
      }
    }

    return reaped;
  }

  // ---------------------------------------------------------------------------
  // Command Queue & Instant Long-Poll Hub
  // ---------------------------------------------------------------------------

  listCommands(filters: CommandFilterOptions = {}): ControlCommand[] {
    return this.commands
      .filter((cmd) => {
        if (filters.agentId && cmd.agentId !== filters.agentId) {
          return false;
        }
        if (filters.taskId && cmd.taskId !== filters.taskId) {
          return false;
        }
        if (filters.status && cmd.status !== filters.status) {
          return false;
        }
        return true;
      })
      .map((cmd) => ({ ...cmd, payload: { ...cmd.payload } }));
  }

  getCommand(commandId: string): ControlCommand | undefined {
    const found = this.commandsById.get(commandId);
    return found ? { ...found, payload: { ...found.payload } } : undefined;
  }

  enqueueCommand(
    agentId: string,
    type: ControlCommandType,
    payload: Record<string, unknown> = {},
    taskId: string | null = null,
  ): ControlCommand {
    const agent = this.getAgentOrThrow(agentId);
    if (agent.status === 'disconnected') {
      throw conflict(
        `Agent ${agent.name} (${agentId}) is disconnected`,
        'AGENT_DISCONNECTED',
      );
    }

    const parsed = CreateControlCommandInputSchema.parse({
      agentId,
      taskId,
      type,
      payload,
    });

    const now = new Date().toISOString();
    const command: ControlCommand = ControlCommandSchema.parse({
      id: crypto.randomUUID(),
      agentId: parsed.agentId,
      taskId: parsed.taskId,
      type: parsed.type,
      payload: { ...parsed.payload },
      status: 'queued',
      createdAt: now,
      deliveredAt: null,
      ackedAt: null,
      result: null,
    });

    this.commands.push(command);
    this.commandsById.set(command.id, command);
    this.trimCommands();

    this.store.emitEvent({
      type: 'command.created',
      payload: { ...command, payload: { ...command.payload } },
      timestamp: now,
    });

    // Immediately wake up any active long-poller for this agent.
    this.flushQueuedCommandsToWaiter(agentId);

    return { ...command, payload: { ...command.payload } };
  }

  private trimCommands(): void {
    if (this.commands.length <= this.maxCommands) {
      return;
    }
    const overflow = this.commands.length - this.maxCommands;
    const removed = this.commands.splice(0, overflow);
    for (const cmd of removed) {
      this.commandsById.delete(cmd.id);
    }
  }

  private drainQueuedCommandsForAgent(agentId: string): ControlCommand[] {
    const queued = this.commands.filter(
      (cmd) => cmd.agentId === agentId && cmd.status === 'queued',
    );
    if (queued.length === 0) {
      return [];
    }

    const now = new Date().toISOString();
    const delivered: ControlCommand[] = [];

    for (const cmd of queued) {
      cmd.status = 'delivered';
      cmd.deliveredAt = now;
      const snapshot: ControlCommand = { ...cmd, payload: { ...cmd.payload } };
      delivered.push(snapshot);
      this.store.emitEvent({
        type: 'command.updated',
        payload: snapshot,
        timestamp: now,
      });
    }

    return delivered;
  }

  private flushQueuedCommandsToWaiter(agentId: string): void {
    const queue = this.pollWaiters.get(agentId);
    if (!queue || queue.length === 0) {
      return;
    }

    const delivered = this.drainQueuedCommandsForAgent(agentId);
    if (delivered.length === 0) {
      return;
    }

    // Deliver to the oldest active poller (FIFO) to avoid duplicate delivery.
    const waiter = queue.shift()!;
    if (queue.length === 0) {
      this.pollWaiters.delete(agentId);
    }
    waiter.deliver(delivered);
  }

  private cancelWaitersForAgent(agentId: string): void {
    const queue = this.pollWaiters.get(agentId);
    if (!queue) {
      return;
    }
    this.pollWaiters.delete(agentId);
    for (const waiter of queue) {
      waiter.cancel();
    }
  }

  pollCommands(
    agentId: string,
    timeoutMs: number = DEFAULT_COMMAND_POLL_TIMEOUT_MS,
    signal?: AbortSignal,
  ): Promise<ControlCommand[]> {
    const agent = this.getAgentOrThrow(agentId);
    const now = new Date().toISOString();
    const wasDisconnected = agent.status === 'disconnected';
    agent.lastHeartbeatAt = now;
    if (wasDisconnected) {
      agent.status = 'idle';
      this.store.emitEvent({
        type: 'agent.updated',
        payload: { ...agent, capabilities: [...agent.capabilities] },
        timestamp: now,
      });
    }

    // Immediate delivery if queued commands are already waiting.
    const immediate = this.drainQueuedCommandsForAgent(agentId);
    if (immediate.length > 0) {
      return Promise.resolve(immediate);
    }

    const clampedTimeout = Number.isFinite(timeoutMs)
      ? Math.max(0, Math.min(timeoutMs, MAX_POLL_TIMEOUT_MS))
      : DEFAULT_COMMAND_POLL_TIMEOUT_MS;

    if (clampedTimeout === 0 || signal?.aborted) {
      return Promise.resolve([]);
    }

    return new Promise<ControlCommand[]>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const removeFromQueue = () => {
        const list = this.pollWaiters.get(agentId);
        if (!list) {
          return;
        }
        const idx = list.indexOf(waiter);
        if (idx !== -1) {
          list.splice(idx, 1);
        }
        if (list.length === 0) {
          this.pollWaiters.delete(agentId);
        }
      };

      const finish = (commands: ControlCommand[], refreshHeartbeat: boolean) => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
        removeFromQueue();
        if (refreshHeartbeat) {
          const currentAgent = this.agents.get(agentId);
          if (currentAgent && currentAgent.status !== 'disconnected') {
            currentAgent.lastHeartbeatAt = new Date().toISOString();
          }
        }
        resolve(commands);
      };

      const onAbort = () => {
        finish([], false);
      };

      const waiter: PollWaiter = {
        deliver: (commands) => finish(commands, true),
        cancel: () => finish([], false),
      };

      let list = this.pollWaiters.get(agentId);
      if (!list) {
        list = [];
        this.pollWaiters.set(agentId, list);
      }
      list.push(waiter);

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      timer = setTimeout(() => {
        finish([], true);
      }, clampedTimeout);
    });
  }

  ackCommand(
    commandId: string,
    rawInput: AckControlCommandInput = {},
  ): { command: ControlCommand; task?: Task } {
    const command = this.commandsById.get(commandId);
    if (!command) {
      throw notFound(`Control command not found: ${commandId}`, 'COMMAND_NOT_FOUND');
    }

    const parsed = AckControlCommandInputSchema.parse(rawInput);
    const now = new Date().toISOString();

    command.status = parsed.status;
    command.ackedAt = now;
    command.result = parsed.result;

    const commandSnapshot: ControlCommand = {
      ...command,
      payload: { ...command.payload },
    };

    this.store.emitEvent({
      type: 'command.updated',
      payload: commandSnapshot,
      timestamp: now,
    });

    const agent = this.agents.get(command.agentId);
    let agentChanged = false;
    if (agent) {
      agent.lastHeartbeatAt = now;
      if (agent.status === 'disconnected') {
        agent.status = 'idle';
        agentChanged = true;
      }
    }

    // Extract optional structured result metadata
    let resultStatus: string | undefined;
    let resultNote: string | undefined;
    let resultProgress: number | undefined;
    let resultCompleted = false;

    if (typeof parsed.result === 'string' && parsed.result.trim().length > 0) {
      resultNote = parsed.result.trim();
    } else if (parsed.result && typeof parsed.result === 'object') {
      const resObj = parsed.result as Record<string, unknown>;
      if (typeof resObj.status === 'string') {
        resultStatus = resObj.status;
      }
      if (resObj.completed === true) {
        resultCompleted = true;
      }
      if (typeof resObj.progress === 'number' && Number.isFinite(resObj.progress)) {
        resultProgress = Math.max(0, Math.min(100, resObj.progress));
      }
      for (const key of ['note', 'progressNote', 'message', 'summary', 'error']) {
        if (typeof resObj[key] === 'string' && (resObj[key] as string).trim().length > 0) {
          resultNote = (resObj[key] as string).trim();
          break;
        }
      }
    }

    let updatedTask: Task | undefined;
    const existingTask = command.taskId ? this.store.getTask(command.taskId) : undefined;

    if (command.type === 'change_workdir') {
      const nextDir =
        typeof command.payload.workingDir === 'string'
          ? command.payload.workingDir.trim() || null
          : undefined;
      if (parsed.status === 'acked' && nextDir !== undefined) {
        if (agent) {
          agent.workingDir = nextDir;
          agentChanged = true;
        }
        if (existingTask) {
          updatedTask = this.store.updateTask(existingTask.id, {
            workingDir: nextDir,
            progressNote: resultNote ?? `Working directory changed to ${nextDir ?? 'default'}`,
          });
        }
      }
    } else if (existingTask) {
      if (parsed.status === 'failed') {
        if (command.type === 'dispatch_task') {
          updatedTask = this.store.updateTask(existingTask.id, {
            status: 'failed',
            progressNote: resultNote ?? 'MCP agent failed dispatched task',
          });
          if (agent && agent.currentTaskId === existingTask.id) {
            agent.status = 'idle';
            agent.currentTaskId = null;
            agentChanged = true;
          }
        } else {
          updatedTask = this.store.updateTask(existingTask.id, {
            progressNote: resultNote ?? `Command '${command.type}' failed`,
          });
        }
      } else {
        // parsed.status === 'acked'
        switch (command.type) {
          case 'dispatch_task': {
            if (resultStatus === 'completed' || resultCompleted) {
              updatedTask = this.store.updateTask(existingTask.id, {
                status: 'completed',
                progress: resultProgress ?? 100,
                completedAt: now,
                progressNote: resultNote ?? 'Completed by MCP agent',
              });
              if (agent && agent.currentTaskId === existingTask.id) {
                agent.status = 'idle';
                agent.currentTaskId = null;
                agentChanged = true;
              }
            } else if (resultStatus === 'failed') {
              updatedTask = this.store.updateTask(existingTask.id, {
                status: 'failed',
                progressNote: resultNote ?? 'Failed in MCP agent',
              });
              if (agent && agent.currentTaskId === existingTask.id) {
                agent.status = 'idle';
                agent.currentTaskId = null;
                agentChanged = true;
              }
            } else if (resultStatus === 'paused') {
              updatedTask = this.store.updateTask(existingTask.id, {
                status: 'paused',
                progress: resultProgress ?? existingTask.progress,
                progressNote: resultNote ?? 'Paused in MCP agent',
              });
              if (agent) {
                agent.status = 'paused';
                agentChanged = true;
              }
            } else {
              updatedTask = this.store.updateTask(existingTask.id, {
                status: 'in_progress',
                progress: resultProgress ?? existingTask.progress,
                progressNote: resultNote ?? existingTask.progressNote,
              });
              if (agent) {
                agent.status = 'busy';
                agent.currentTaskId = existingTask.id;
                agentChanged = true;
              }
            }
            break;
          }
          case 'pause': {
            updatedTask = this.store.updateTask(existingTask.id, {
              status: 'paused',
              progressNote: resultNote ?? 'Paused by MCP agent',
            });
            if (agent) {
              agent.status = 'paused';
              agentChanged = true;
            }
            break;
          }
          case 'resume': {
            updatedTask = this.store.updateTask(existingTask.id, {
              status: 'in_progress',
              progressNote: resultNote ?? 'Resumed by MCP agent',
            });
            if (agent) {
              agent.status = 'busy';
              agent.currentTaskId = existingTask.id;
              agentChanged = true;
            }
            break;
          }
          case 'cancel': {
            updatedTask = this.store.updateTask(existingTask.id, {
              status: 'pending',
              activeRunId: null,
              progressNote: resultNote ?? 'Cancelled by MCP agent',
            });
            if (agent && agent.currentTaskId === existingTask.id) {
              agent.status = 'idle';
              agent.currentTaskId = null;
              agentChanged = true;
            }
            break;
          }
          case 'steer': {
            if (resultNote) {
              updatedTask = this.store.updateTask(existingTask.id, {
                progressNote: resultNote,
              });
              this.store.appendLog({
                runId: existingTask.activeRunId ?? `task:${existingTask.id}`,
                taskId: existingTask.id,
                stream: 'system',
                text: `MCP agent acknowledged steer: ${resultNote}`,
              });
            }
            break;
          }
        }
      }
    }

    if (agent && agentChanged) {
      this.store.emitEvent({
        type: 'agent.updated',
        payload: { ...agent, capabilities: [...agent.capabilities] },
        timestamp: now,
      });
    }

    return updatedTask
      ? { command: commandSnapshot, task: updatedTask }
      : { command: commandSnapshot };
  }

  // ---------------------------------------------------------------------------
  // Virtual MCP Client Resolution (e.g. 'mcp-client:antigravity')
  // ---------------------------------------------------------------------------

  private findBestOnlineMcpAgentForClient(
    clientType: string,
    options: {
      workingDir?: string | null;
      taskId?: string | null;
      preferIdle?: boolean;
    } = {},
  ): ConnectedAgent | undefined {
    const needle = clientType.trim().toLowerCase();
    if (!needle) {
      return undefined;
    }

    const normalizedTargetDir = options.workingDir
      ? options.workingDir.trim().replace(/\/+$/, '')
      : '';

    const candidates: ConnectedAgent[] = [];
    for (const agent of this.agents.values()) {
      if (agent.status === 'disconnected') {
        continue;
      }
      const ct = agent.clientType.trim().toLowerCase();
      const nm = agent.name.trim().toLowerCase();
      if (ct === needle || ct.includes(needle) || nm.includes(needle)) {
        candidates.push(agent);
      }
    }

    if (candidates.length === 0) {
      return undefined;
    }

    const score = (agent: ConnectedAgent): number => {
      let s = 0;
      if (options.taskId && agent.currentTaskId === options.taskId) {
        s += 100;
      }
      if (options.preferIdle && agent.status === 'idle') {
        s += 10;
      }
      if (normalizedTargetDir && agent.workingDir) {
        const agentDir = agent.workingDir.trim().replace(/\/+$/, '');
        if (agentDir === normalizedTargetDir) {
          s += 5;
        }
      }
      if (agent.clientType.trim().toLowerCase() === needle) {
        s += 2;
      }
      return s;
    };

    candidates.sort((a, b) => {
      const diff = score(b) - score(a);
      if (diff !== 0) {
        return diff;
      }
      return Date.parse(b.lastHeartbeatAt) - Date.parse(a.lastHeartbeatAt);
    });

    return candidates[0];
  }

  private resolveTargetMcpAgent(
    agentId: string,
    options: {
      workingDir?: string | null;
      taskId?: string | null;
      preferIdle?: boolean;
    } = {},
  ): ConnectedAgent {
    const clientType = extractMcpClientType(agentId);
    if (clientType) {
      const online = this.findBestOnlineMcpAgentForClient(clientType, options);
      if (!online) {
        if (clientType === 'antigravity') {
          throw conflict(
            'Antigravity Desktop is offline: type /knotty in Antigravity Desktop to connect before dispatching',
            'ANTIGRAVITY_DESKTOP_OFFLINE',
          );
        }
        throw conflict(
          `MCP client '${clientType}' is not currently online`,
          'MCP_CLIENT_OFFLINE',
        );
      }
      return online;
    }

    const agent = this.getAgentOrThrow(agentId);
    if (agent.status === 'disconnected') {
      throw conflict(
        `MCP agent ${agent.name} (${agent.id}) is disconnected`,
        'AGENT_DISCONNECTED',
      );
    }
    return agent;
  }

  private tryResolveOnlineMcpAgent(
    agentId: string,
    options: { workingDir?: string | null; taskId?: string | null } = {},
  ): ConnectedAgent | undefined {
    const clientType = extractMcpClientType(agentId);
    if (clientType) {
      return this.findBestOnlineMcpAgentForClient(clientType, options);
    }
    const agent = this.agents.get(agentId);
    if (agent && agent.status !== 'disconnected') {
      return agent;
    }
    return undefined;
  }

  // ---------------------------------------------------------------------------
  // Unified Task-Level Reverse Control Routing (CLI or MCP)
  // ---------------------------------------------------------------------------

  dispatchTask(
    taskId: string,
    rawInput: DispatchTaskInput = {},
  ): TaskControlResult {
    const parsed = DispatchTaskInputSchema.parse(rawInput);
    const task = this.store.getTask(taskId);
    if (!task) {
      throw notFound(`Task not found: ${taskId}`, 'TASK_NOT_FOUND');
    }

    const target = parsed.agentTarget ?? parsed.target ?? task.agentTarget;
    if (target.kind === 'none') {
      throw badRequest(
        'Cannot dispatch task without an assigned CLI or MCP agent target',
        'NO_AGENT_TARGET',
      );
    }

    if (target.kind === 'cli') {
      const effectiveMode =
        parsed.executionMode ?? this.store.getSettings().executionMode;
      const useTmux =
        effectiveMode === 'tmux' && Boolean(this.tmuxRunner?.isAvailable);

      if (useTmux && this.tmuxRunner) {
        if (this.agentRunner.hasActiveRunForTask(taskId)) {
          throw conflict(
            `Task ${taskId} already has an active CLI run`,
            'RUN_ALREADY_ACTIVE',
          );
        }
        return this.tmuxRunner.dispatchTask(taskId, {
          agentTarget: target,
          ...(parsed.agentOptions !== undefined
            ? { agentOptions: parsed.agentOptions }
            : {}),
          ...(parsed.resumeSessionId !== undefined
            ? { resumeSessionId: parsed.resumeSessionId }
            : {}),
          ...(parsed.freshSession !== undefined
            ? { freshSession: parsed.freshSession }
            : {}),
          ...(parsed.followUpPrompt !== undefined
            ? { followUpPrompt: parsed.followUpPrompt }
            : {}),
          workingDir: parsed.workingDir,
          promptOverride: parsed.promptOverride,
        });
      }

      if (
        this.tmuxRunner?.hasActiveRunForTask(taskId) ||
        this.agentRunner.hasActiveRunForTask(taskId)
      ) {
        throw conflict(
          `Task ${taskId} already has an active CLI run`,
          'RUN_ALREADY_ACTIVE',
        );
      }

      return this.agentRunner.dispatchTask(taskId, {
        agentTarget: target,
        ...(parsed.agentOptions !== undefined
          ? { agentOptions: parsed.agentOptions }
          : {}),
        ...(parsed.resumeSessionId !== undefined
          ? { resumeSessionId: parsed.resumeSessionId }
          : {}),
        ...(parsed.freshSession !== undefined
          ? { freshSession: parsed.freshSession }
          : {}),
        ...(parsed.followUpPrompt !== undefined
          ? { followUpPrompt: parsed.followUpPrompt }
          : {}),
        workingDir: parsed.workingDir,
        promptOverride: parsed.promptOverride,
      });
    }

    // MCP target dispatch (supports both direct agentId and virtual 'mcp-client:<client>' targets)
    const workingDir =
      parsed.workingDir !== undefined
        ? parsed.workingDir?.trim() || null
        : task.workingDir ?? (this.store.getSettings().defaultWorkingDir.trim() || null);

    const agent = this.resolveTargetMcpAgent(target.agentId, {
      workingDir,
      taskId,
      preferIdle: true,
    });

    const effectiveAgentOptions =
      parsed.agentOptions !== undefined
        ? parsed.agentOptions
        : (task.agentOptions ?? null);

    const explicitFollowUp =
      parsed.followUpPrompt?.trim() || parsed.promptOverride?.trim() || '';
    const rawPrompt =
      explicitFollowUp ||
      (task.description.trim()
        ? `${task.title}\n\n${task.description}`
        : task.title);
    const prompt = formatPromptWithWorkflow(
      rawPrompt,
      effectiveAgentOptions?.workflow,
    );

    const now = new Date().toISOString();
    const updatedTask = this.store.updateTask(taskId, {
      agentTarget: target,
      ...(parsed.agentOptions !== undefined
        ? { agentOptions: parsed.agentOptions }
        : {}),
      ...(parsed.freshSession
        ? {
            resumeSessionId: null,
            sessionProfileId: target.agentId,
            sessionBoundAt: now,
          }
        : {
            ...(parsed.resumeSessionId !== undefined
              ? { resumeSessionId: parsed.resumeSessionId }
              : {}),
            sessionProfileId: target.agentId,
            sessionBoundAt: task.sessionBoundAt ?? now,
          }),
      initialPromptDispatched: true,
      agentActivity: 'working',
      agentActivityDetail: `Dispatched to ${agent.name}`,
      agentActivityUpdatedAt: now,
      workingDir,
      status: 'in_progress',
      completedAt: null,
      progressNote: `Dispatched to ${agent.name}`,
    });

    agent.status = 'busy';
    agent.currentTaskId = taskId;
    this.store.emitEvent({
      type: 'agent.updated',
      payload: { ...agent, capabilities: [...agent.capabilities] },
      timestamp: now,
    });

    const isAntigravityMcp =
      isAntigravityDesktopMcpTarget(target) || isAntigravityAgent(agent);
    const resolvedModel = isAntigravityMcp
      ? resolveAntigravityModelId(
          updatedTask.agentOptions?.model,
          updatedTask.agentOptions?.effort,
        )
      : (updatedTask.agentOptions?.model ?? null);

    const command = this.enqueueCommand(
      agent.id,
      'dispatch_task',
      {
        taskId: updatedTask.id,
        title: updatedTask.title,
        description: updatedTask.description,
        priority: updatedTask.priority,
        workingDir: updatedTask.workingDir,
        prompt,
        agentOptions: updatedTask.agentOptions ?? null,
        resumeSessionId: updatedTask.resumeSessionId ?? null,
        resolvedModel,
      },
      updatedTask.id,
    );

    this.store.appendLog({
      runId: `mcp:${agent.id}:${updatedTask.id}`,
      taskId: updatedTask.id,
      stream: 'system',
      text: `Dispatched to MCP agent ${agent.name} (${agent.id})`,
    });

    return {
      task: updatedTask,
      command,
    };
  }

  importExternalSession(
    rawInput: ImportExternalSessionInput,
  ): TaskControlResult {
    const parsed = ImportExternalSessionInputSchema.parse(rawInput);
    const profile = this.store.getAgentProfile(parsed.profileId);
    if (!profile) {
      throw notFound(
        `Agent profile not found: ${parsed.profileId}`,
        'PROFILE_NOT_FOUND',
      );
    }

    const workingDir =
      parsed.workingDir?.trim() ||
      this.store.getSettings().defaultWorkingDir.trim() ||
      null;
    const now = new Date().toISOString();

    const created = this.store.createTask({
      title: parsed.title,
      description: parsed.description,
      priority: parsed.priority,
      workingDir,
      agentTarget: { kind: 'cli', profileId: profile.id },
      agentOptions: parsed.agentOptions ?? null,
      resumeSessionId: parsed.sessionId,
      sessionProfileId: profile.id,
      sessionBoundAt: now,
      initialPromptDispatched: true,
    });

    if (parsed.autoDispatch) {
      const explicitFollowUp =
        parsed.followUpPrompt?.trim() || parsed.description.trim() || undefined;
      try {
        return this.dispatchTask(created.id, {
          executionMode: parsed.executionMode,
          ...(explicitFollowUp ? { followUpPrompt: explicitFollowUp } : {}),
        });
      } catch (dispatchError) {
        try {
          this.store.deleteTask(created.id);
        } catch {
          // Ignore rollback failure.
        }
        throw dispatchError;
      }
    }

    return { task: created };
  }

  pauseTask(taskId: string): TaskControlResult {
    const task = this.store.getTask(taskId);
    if (!task) {
      throw notFound(`Task not found: ${taskId}`, 'TASK_NOT_FOUND');
    }

    if (this.tmuxRunner?.hasActiveRunForTask(taskId)) {
      return this.tmuxRunner.pause(taskId);
    }

    if (this.agentRunner.hasActiveRunForTask(taskId)) {
      return this.agentRunner.pause(taskId);
    }

    if (task.agentTarget.kind === 'mcp') {
      const agent = this.resolveTargetMcpAgent(task.agentTarget.agentId, {
        workingDir: task.workingDir,
        taskId,
      });
      const command = this.enqueueCommand(
        agent.id,
        'pause',
        { taskId },
        taskId,
      );
      const updatedTask = this.store.updateTask(taskId, {
        status: 'paused',
        progressNote: 'Pause requested',
      });
      agent.status = 'paused';
      this.store.emitEvent({
        type: 'agent.updated',
        payload: { ...agent, capabilities: [...agent.capabilities] },
        timestamp: new Date().toISOString(),
      });
      this.store.appendLog({
        runId: `mcp:${agent.id}:${taskId}`,
        taskId,
        stream: 'system',
        text: `Sent pause command to MCP agent ${agent.name} (${agent.id})`,
      });
      return { task: updatedTask, command };
    }

    if (task.agentTarget.kind === 'cli') {
      throw conflict(
        `No active CLI process to pause for task ${taskId}`,
        'NO_ACTIVE_RUN',
      );
    }

    const updatedTask = this.store.updateTask(taskId, { status: 'paused' });
    return { task: updatedTask };
  }

  resumeTask(taskId: string): TaskControlResult {
    const task = this.store.getTask(taskId);
    if (!task) {
      throw notFound(`Task not found: ${taskId}`, 'TASK_NOT_FOUND');
    }

    if (this.tmuxRunner?.hasActiveRunForTask(taskId)) {
      return this.tmuxRunner.resume(taskId);
    }

    if (this.agentRunner.hasActiveRunForTask(taskId)) {
      return this.agentRunner.resume(taskId);
    }

    if (task.agentTarget.kind === 'mcp') {
      const agent = this.resolveTargetMcpAgent(task.agentTarget.agentId, {
        workingDir: task.workingDir,
        taskId,
      });
      const command = this.enqueueCommand(
        agent.id,
        'resume',
        { taskId },
        taskId,
      );
      const updatedTask = this.store.updateTask(taskId, {
        status: 'in_progress',
        progressNote: 'Resume requested',
      });
      agent.status = 'busy';
      agent.currentTaskId = taskId;
      this.store.emitEvent({
        type: 'agent.updated',
        payload: { ...agent, capabilities: [...agent.capabilities] },
        timestamp: new Date().toISOString(),
      });
      this.store.appendLog({
        runId: `mcp:${agent.id}:${taskId}`,
        taskId,
        stream: 'system',
        text: `Sent resume command to MCP agent ${agent.name} (${agent.id})`,
      });
      return { task: updatedTask, command };
    }

    if (task.agentTarget.kind === 'cli') {
      throw conflict(
        `No active CLI process to resume for task ${taskId}`,
        'NO_ACTIVE_RUN',
      );
    }

    const updatedTask = this.store.updateTask(taskId, { status: 'in_progress' });
    return { task: updatedTask };
  }

  steerTask(
    taskId: string,
    rawInput: { message?: string; instruction?: string },
  ): TaskControlResult {
    const task = this.store.getTask(taskId);
    if (!task) {
      throw notFound(`Task not found: ${taskId}`, 'TASK_NOT_FOUND');
    }

    const normalizedMessage = rawInput.message ?? rawInput.instruction;
    const { message } = SteerTaskInputSchema.parse({ message: normalizedMessage });

    if (this.tmuxRunner?.hasActiveRunForTask(taskId)) {
      return this.tmuxRunner.steer(taskId, message);
    }

    if (this.agentRunner.hasActiveRunForTask(taskId)) {
      return this.agentRunner.steer(taskId, message);
    }

    // Even if tracking was detached or daemon restarted, allow steering any still-open tmux window!
    if (this.tmuxRunner?.isAvailable) {
      const recentRun = this.store.listRuns({ taskId })[0];
      if (
        recentRun?.tmuxSession &&
        recentRun.tmuxWindowId &&
        this.tmuxRunner.hasWindow(recentRun.tmuxSession, recentRun.tmuxWindowId)
      ) {
        return this.tmuxRunner.steerDetachedRun(recentRun, message);
      }
    }

    if (task.agentTarget.kind === 'mcp') {
      const agent = this.resolveTargetMcpAgent(task.agentTarget.agentId, {
        workingDir: task.workingDir,
        taskId,
      });
      const command = this.enqueueCommand(
        agent.id,
        'steer',
        { taskId, message, instruction: message },
        taskId,
      );
      const updatedTask = this.store.updateTask(taskId, {
        progressNote: `Steered: ${message.slice(0, 120)}`,
      });
      this.store.appendLog({
        runId: `mcp:${agent.id}:${taskId}`,
        taskId,
        stream: 'steer',
        text: message,
      });
      return { task: updatedTask, command };
    }

    throw conflict(
      `Task ${taskId} has no active CLI run or connected MCP agent to steer`,
      'NO_ACTIVE_TARGET',
    );
  }

  cancelTask(taskId: string): TaskControlResult {
    const task = this.store.getTask(taskId);
    if (!task) {
      throw notFound(`Task not found: ${taskId}`, 'TASK_NOT_FOUND');
    }

    if (this.tmuxRunner?.hasActiveRunForTask(taskId)) {
      return this.tmuxRunner.cancel(taskId);
    }

    if (this.agentRunner.hasActiveRunForTask(taskId)) {
      return this.agentRunner.cancel(taskId);
    }

    if (task.agentTarget.kind === 'mcp') {
      const agent = this.tryResolveOnlineMcpAgent(task.agentTarget.agentId, {
        workingDir: task.workingDir,
        taskId,
      });
      let command: ControlCommand | undefined;
      if (agent) {
        command = this.enqueueCommand(
          agent.id,
          'cancel',
          { taskId },
          taskId,
        );
        if (agent.currentTaskId === taskId) {
          agent.status = 'idle';
          agent.currentTaskId = null;
          this.store.emitEvent({
            type: 'agent.updated',
            payload: { ...agent, capabilities: [...agent.capabilities] },
            timestamp: new Date().toISOString(),
          });
        }
      }
      const targetRef = agent?.id ?? task.agentTarget.agentId;
      const updatedTask = this.store.updateTask(taskId, {
        status: 'pending',
        activeRunId: null,
        progressNote: 'Cancelled by user',
      });
      this.store.appendLog({
        runId: `mcp:${targetRef}:${taskId}`,
        taskId,
        stream: 'system',
        text: `Cancelled task on MCP agent ${agent ? `${agent.name} (${agent.id})` : targetRef}`,
      });
      return command ? { task: updatedTask, command } : { task: updatedTask };
    }

    const updatedTask = this.store.updateTask(taskId, {
      status: 'pending',
      activeRunId: null,
      progressNote: 'Cancelled by user',
    });
    return { task: updatedTask };
  }

  pauseRun(runId: string): CliControlResult {
    if (this.tmuxRunner?.hasActiveRun(runId)) {
      return this.tmuxRunner.pause(runId);
    }
    return this.agentRunner.pause(runId);
  }

  resumeRun(runId: string): CliControlResult {
    if (this.tmuxRunner?.hasActiveRun(runId)) {
      return this.tmuxRunner.resume(runId);
    }
    return this.agentRunner.resume(runId);
  }

  steerRun(runId: string, message: string): CliControlResult {
    if (this.tmuxRunner?.hasActiveRun(runId)) {
      return this.tmuxRunner.steer(runId, message);
    }
    return this.agentRunner.steer(runId, message);
  }

  cancelRun(runId: string): CliControlResult {
    if (this.tmuxRunner?.hasActiveRun(runId)) {
      return this.tmuxRunner.cancel(runId);
    }
    return this.agentRunner.cancel(runId);
  }

  async getTaskScreen(taskId: string): Promise<TaskScreenResponse> {
    const task = this.store.getTask(taskId);
    if (!task) {
      throw notFound(`Task not found: ${taskId}`, 'TASK_NOT_FOUND');
    }

    const activeRun = task.activeRunId ? this.store.getRun(task.activeRunId) : undefined;
    const recentRun = activeRun ?? this.store.listRuns({ taskId })[0];

    if (!recentRun || (!recentRun.tmuxPaneId && !recentRun.tmuxWindowId) || !this.tmuxRunner) {
      return {
        available: false,
        ansiScreen: '',
        plainScreen: '',
        cols: 0,
        rows: 0,
        paneDead: false,
        paneDeadStatus: null,
        session: recentRun?.tmuxSession ?? null,
        windowId: recentRun?.tmuxWindowId ?? null,
        windowName: recentRun?.tmuxWindowName ?? null,
        paneId: recentRun?.tmuxPaneId ?? null,
      };
    }

    return this.tmuxRunner.captureScreen(recentRun);
  }

  async focusTask(taskId: string): Promise<TaskFocusResponse> {
    const task = this.store.getTask(taskId);
    if (!task) {
      throw notFound(`Task not found: ${taskId}`, 'TASK_NOT_FOUND');
    }

    const activeRun = task.activeRunId ? this.store.getRun(task.activeRunId) : undefined;
    const recentRun = activeRun ?? this.store.listRuns({ taskId })[0];

    if (recentRun?.tmuxSession && recentRun.tmuxWindowId && this.tmuxRunner) {
      if (!this.tmuxRunner.isAvailable) {
        throw conflict(
          'tmux is not available on this host to focus the task window',
          'TMUX_UNAVAILABLE',
        );
      }
      if (this.tmuxRunner.hasWindow(recentRun.tmuxSession, recentRun.tmuxWindowId)) {
        return this.tmuxRunner.focusWindow(recentRun);
      }
      if (task.agentTarget.kind !== 'mcp') {
        throw conflict(
          `tmux window ${recentRun.tmuxWindowId} in session "${recentRun.tmuxSession}" is no longer open`,
          'TMUX_WINDOW_CLOSED',
        );
      }
    }

    if (task.agentTarget.kind === 'mcp') {
      const boundAgent = this.getAgent(task.agentTarget.agentId);
      const isAntigravity =
        isAntigravityDesktopMcpTarget(task.agentTarget) ||
        (boundAgent ? isAntigravityAgent(boundAgent) : false) ||
        task.agentTarget.agentId.toLowerCase().includes('antigravity') ||
        /\bagy\b/i.test(task.agentTarget.agentId);

      if (isAntigravity && this.tmuxRunner) {
        return this.tmuxRunner.focusAntigravityApp();
      }
    }

    throw conflict(
      `Task ${taskId} has no live interactive tmux window or focusable app`,
      'NO_FOCUSABLE_WINDOW',
    );
  }

  close(): void {
    if (this.unsubscribeStore) {
      this.unsubscribeStore();
      this.unsubscribeStore = null;
    }

    if (this.reaperTimer) {
      clearInterval(this.reaperTimer);
      this.reaperTimer = null;
    }

    for (const agentId of [...this.pollWaiters.keys()]) {
      this.cancelWaitersForAgent(agentId);
    }
  }
}
