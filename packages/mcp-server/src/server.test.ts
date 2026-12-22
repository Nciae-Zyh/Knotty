import {
  createDefaultAgentProfiles,
  createDefaultAppearanceSettings,
  type AgentLogEntry,
  type AgentProfile,
  type AgentRun,
  type AppearanceSettings,
  type ConnectedAgent,
  type ControlCommand,
  type Task,
  type WorkspacePreset,
} from '@knotty/shared';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { KnottyBridgeClient } from './bridge-client.js';
import {
  createKnottyMcpServer,
  KNOTTY_MCP_PROMPT_NAMES,
  KNOTTY_MCP_RESOURCE_URIS,
  KNOTTY_MCP_TOOL_NAMES,
} from './server.js';

interface MockDaemonState {
  tasks: Task[];
  workspaces: WorkspacePreset[];
  settings: AppearanceSettings;
  profiles: AgentProfile[];
  runs: AgentRun[];
  logs: AgentLogEntry[];
  agents: ConnectedAgent[];
  commands: ControlCommand[];
}

function createMockDaemonBridge(): {
  client: KnottyBridgeClient;
  state: MockDaemonState;
} {
  let idSeq = 1;
  const nextId = (prefix: string): string => `${prefix}_${idSeq++}`;
  const now = (): string => new Date().toISOString();

  const state: MockDaemonState = {
    tasks: [],
    workspaces: [
      {
        id: 'ws_knotty',
        name: 'Knotty',
        path: '/Users/dev/Knotty',
        defaultAgentProfileId: 'claude',
        color: '#C8553D',
        lastUsedAt: null,
      },
    ],
    settings: createDefaultAppearanceSettings('/Users/dev/Knotty'),
    profiles: createDefaultAgentProfiles().map((p) => ({
      ...p,
      detected: p.id === 'claude' || p.id === 'shell',
    })),
    runs: [],
    logs: [],
    agents: [],
    commands: [],
  };

  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

  const enqueueCommand = (
    agentId: string,
    type: ControlCommand['type'],
    taskId: string | null,
    payload: Record<string, unknown>,
  ): ControlCommand => {
    const cmd: ControlCommand = {
      id: nextId('cmd'),
      agentId,
      taskId,
      type,
      payload,
      status: 'queued',
      createdAt: now(),
      deliveredAt: null,
      ackedAt: null,
      result: null,
    };
    state.commands.push(cmd);
    return cmd;
  };

  const dispatchInternal = (
    task: Task,
    opts?: {
      workingDir?: string | null;
      agentTarget?: Task['agentTarget'];
      agentOptions?: Task['agentOptions'];
      resumeSessionId?: string | null;
      promptOverride?: string;
    },
  ): { task: Task; run?: AgentRun; command?: ControlCommand } => {
    if (opts?.workingDir !== undefined) {
      task.workingDir = opts.workingDir;
    }
    if (opts?.agentTarget !== undefined) {
      task.agentTarget = opts.agentTarget;
    }
    if (opts?.agentOptions !== undefined) {
      task.agentOptions = opts.agentOptions;
    }
    if (opts?.resumeSessionId !== undefined) {
      task.resumeSessionId = opts.resumeSessionId;
    }
    task.status = 'in_progress';
    task.updatedAt = now();

    if (task.agentTarget.kind === 'mcp') {
      const command = enqueueCommand(task.agentTarget.agentId, 'dispatch_task', task.id, {
        title: task.title,
        description: task.description,
        workingDir: task.workingDir,
        promptOverride: opts?.promptOverride,
        agentOptions: task.agentOptions ?? null,
      });
      return { task, command };
    }

    const profileId = task.agentTarget.kind === 'cli' ? task.agentTarget.profileId : 'shell';
    const run: AgentRun = {
      id: nextId('run'),
      taskId: task.id,
      targetKind: 'cli',
      targetId: profileId,
      workingDir: task.workingDir ?? state.settings.defaultWorkingDir,
      pid: 4242,
      status: 'running',
      startedAt: now(),
      endedAt: null,
      exitCode: null,
      error: null,
    };
    task.activeRunId = run.id;
    state.runs.push(run);
    return { task, run };
  };

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = url.pathname;
    const body =
      typeof init?.body === 'string' && init.body.length > 0
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};

    if (method === 'GET' && path === '/api/health') {
      return json({ ok: true, protocolVersion: '1.0.0' });
    }

    if (method === 'GET' && path === '/api/tasks') {
      const status = url.searchParams.get('status');
      const priority = url.searchParams.get('priority');
      const workingDir = url.searchParams.get('workingDir');
      const tasks = state.tasks.filter((t) => {
        if (status && t.status !== status) return false;
        if (priority && t.priority !== priority) return false;
        if (workingDir && t.workingDir !== workingDir) return false;
        return true;
      });
      return json({ tasks });
    }

    if (method === 'POST' && path === '/api/tasks') {
      const task: Task = {
        id: nextId('task'),
        title: String(body.title),
        description: typeof body.description === 'string' ? body.description : '',
        status: 'pending',
        priority: body.priority === 'high' ? 'high' : 'normal',
        workingDir:
          typeof body.workingDir === 'string' || body.workingDir === null
            ? (body.workingDir as string | null)
            : null,
        agentTarget: (body.agentTarget as Task['agentTarget']) ?? { kind: 'none' },
        agentOptions: (body.agentOptions as Task['agentOptions']) ?? null,
        resumeSessionId:
          typeof body.resumeSessionId === 'string' ? body.resumeSessionId : null,
        progress: null,
        progressNote: null,
        activeRunId: null,
        order: state.tasks.length,
        createdAt: now(),
        updatedAt: now(),
        completedAt: null,
      };
      state.tasks.push(task);
      if (body.autoDispatch === true && task.agentTarget.kind !== 'none') {
        return json(dispatchInternal(task), 201);
      }
      return json({ task }, 201);
    }

    if (method === 'POST' && path === '/api/tasks/clear-completed') {
      const clearedIds = state.tasks.filter((t) => t.status === 'completed').map((t) => t.id);
      state.tasks = state.tasks.filter((t) => t.status !== 'completed');
      return json({ clearedIds, remainingCount: state.tasks.length });
    }

    const taskActionMatch = path.match(/^\/api\/tasks\/([^/]+)\/(dispatch|pause|resume|cancel|steer|progress|focus)$/);
    if (method === 'POST' && taskActionMatch) {
      const taskId = decodeURIComponent(taskActionMatch[1]!);
      const action = taskActionMatch[2]!;
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) return json({ error: `Task ${taskId} not found` }, 404);

      if (action === 'focus') {
        const recentRun = state.runs.find((r) => r.taskId === taskId);
        if (recentRun?.tmuxSession && recentRun.tmuxWindowId) {
          return json({
            focused: true,
            mechanism: 'iterm2',
            session: recentRun.tmuxSession,
            windowId: recentRun.tmuxWindowId,
            message: `Focused tmux window ${recentRun.tmuxWindowId}`,
          });
        }
        return json({
          focused: true,
          mechanism: 'antigravity',
          session: null,
          windowId: null,
          message: 'Activated Antigravity Desktop',
        });
      }

      if (action === 'dispatch') {
        const res = dispatchInternal(task, {
          workingDir: body.workingDir as string | null | undefined,
          agentTarget: (body.agentTarget ?? body.target) as Task['agentTarget'] | undefined,
          agentOptions: body.agentOptions as Task['agentOptions'] | undefined,
          resumeSessionId: body.resumeSessionId as string | null | undefined,
          promptOverride: (body.followUpPrompt ?? body.promptOverride) as string | undefined,
        });
        if (body.freshSession === true) {
          task.resumeSessionId = null;
          task.sessionProfileId = null;
        }
        return json(res);
      }

      if (action === 'progress') {
        if (body.progress !== undefined) task.progress = body.progress as number | null;
        if (body.progressNote !== undefined) task.progressNote = body.progressNote as string | null;
        if (body.status !== undefined) task.status = body.status as Task['status'];
        if (body.agentActivity !== undefined) {
          task.agentActivity = body.agentActivity as Task['agentActivity'];
        }
        if (body.agentActivityDetail !== undefined) {
          task.agentActivityDetail = body.agentActivityDetail as string | null;
        }
        if (typeof body.log === 'string') {
          state.logs.push({
            id: nextId('log'),
            runId: task.activeRunId ?? 'mcp',
            taskId: task.id,
            stream: (body.stream as AgentLogEntry['stream']) ?? 'stdout',
            text: body.log,
            timestamp: now(),
          });
        }
        task.updatedAt = now();
        return json({ task });
      }

      const run = state.runs.find((r) => r.id === task.activeRunId);
      let command: ControlCommand | undefined;
      if (task.agentTarget.kind === 'mcp') {
        command = enqueueCommand(
          task.agentTarget.agentId,
          action as ControlCommand['type'],
          task.id,
          action === 'steer' ? { message: body.message } : {},
        );
      }
      if (action === 'pause') {
        task.status = 'paused';
        if (run) run.status = 'paused';
      } else if (action === 'resume') {
        task.status = 'in_progress';
        if (run) run.status = 'running';
      } else if (action === 'cancel') {
        task.status = 'pending';
        if (run) run.status = 'cancelled';
      } else if (action === 'steer') {
        task.progressNote = `Steered: ${String(body.message)}`;
      }
      task.updatedAt = now();
      return json({ task, run, command });
    }

    const taskMatch = path.match(/^\/api\/tasks\/([^/]+)$/);
    if (taskMatch) {
      const taskId = decodeURIComponent(taskMatch[1]!);
      const task = state.tasks.find((t) => t.id === taskId);
      if (!task) return json({ error: `Task ${taskId} not found` }, 404);

      if (method === 'GET') {
        return json({
          task,
          runs: state.runs.filter((r) => r.taskId === taskId),
          logs: state.logs.filter((l) => l.taskId === taskId),
        });
      }
      if (method === 'PATCH') {
        Object.assign(task, body, { updatedAt: now() });
        return json({ task });
      }
      if (method === 'DELETE') {
        state.tasks = state.tasks.filter((t) => t.id !== taskId);
        return json({ deleted: true, id: taskId });
      }
    }

    if (method === 'GET' && path === '/api/workspaces') {
      return json({ workspaces: state.workspaces });
    }
    if (method === 'POST' && path === '/api/workspaces') {
      const ws: WorkspacePreset = {
        id: nextId('ws'),
        name: String(body.name),
        path: String(body.path),
        defaultAgentProfileId: (body.defaultAgentProfileId as string | null) ?? null,
        color: typeof body.color === 'string' ? body.color : '#C8553D',
        lastUsedAt: null,
      };
      state.workspaces.push(ws);
      return json({ workspace: ws }, 201);
    }
    const wsMatch = path.match(/^\/api\/workspaces\/([^/]+)$/);
    if (wsMatch) {
      const wsId = decodeURIComponent(wsMatch[1]!);
      const ws = state.workspaces.find((w) => w.id === wsId);
      if (!ws) return json({ error: `Workspace ${wsId} not found` }, 404);
      if (method === 'PATCH') {
        Object.assign(ws, body);
        return json({ workspace: ws });
      }
      if (method === 'DELETE') {
        state.workspaces = state.workspaces.filter((w) => w.id !== wsId);
        return json({ deleted: true, id: wsId });
      }
    }

    if (method === 'GET' && path === '/api/settings') {
      return json({ settings: state.settings });
    }
    if (method === 'PATCH' && path === '/api/settings') {
      Object.assign(state.settings, body);
      return json({ settings: state.settings });
    }

    if (method === 'GET' && path === '/api/agent-profiles') {
      return json({ profiles: state.profiles });
    }

    if (method === 'GET' && path === '/api/agent-sessions') {
      const profileFilter = url.searchParams.get('profileId');
      const queryFilter = url.searchParams.get('query')?.toLowerCase() ?? '';
      const baseSessions = [
        {
          id: 'd723c71b-02f4-4049-bbdb-27cf51fcc14a',
          profileId: 'antigravity',
          agentName: 'Antigravity (agy)',
          title: 'API Auth and Caching Refactor',
          preview: null,
          workingDir: null,
          updatedAt: '2026-12-22T04:01:00.000Z',
          status: 'active' as const,
          sizeText: '9.7 MB',
          alreadyImportedTaskId:
            state.tasks.find((t) => t.resumeSessionId === 'd723c71b-02f4-4049-bbdb-27cf51fcc14a')
              ?.id ?? null,
        },
        {
          id: '01a29b60-c1e4-7a10-b9b2-51779bb50ee8',
          profileId: 'codex',
          agentName: 'OpenAI Codex',
          title: '分析项目构成',
          preview: null,
          workingDir: '/Users/dev/Knotty',
          updatedAt: '2026-12-22T01:32:22.000Z',
          status: 'idle' as const,
          sizeText: null,
          alreadyImportedTaskId:
            state.tasks.find((t) => t.resumeSessionId === '01a29b60-c1e4-7a10-b9b2-51779bb50ee8')
              ?.id ?? null,
        },
      ].filter((s) => {
        if (profileFilter && profileFilter !== 'all' && s.profileId !== profileFilter) {
          return false;
        }
        if (queryFilter && !`${s.title} ${s.id} ${s.workingDir ?? ''}`.toLowerCase().includes(queryFilter)) {
          return false;
        }
        return true;
      });
      return json({ sessions: baseSessions, scannedAt: now() });
    }

    if (method === 'POST' && path === '/api/agent-sessions/import') {
      const task: Task = {
        id: nextId('task'),
        title: String(body.title),
        description: typeof body.description === 'string' ? body.description : '',
        status: 'pending',
        priority: body.priority === 'high' ? 'high' : 'normal',
        workingDir:
          typeof body.workingDir === 'string' && body.workingDir.trim()
            ? body.workingDir
            : state.settings.defaultWorkingDir || null,
        agentTarget: { kind: 'cli', profileId: String(body.profileId) },
        agentOptions: (body.agentOptions as Task['agentOptions']) ?? null,
        resumeSessionId: String(body.sessionId),
        progress: null,
        progressNote: null,
        activeRunId: null,
        order: state.tasks.length,
        createdAt: now(),
        updatedAt: now(),
        completedAt: null,
      };
      state.tasks.push(task);
      if (body.autoDispatch === true) {
        return json(dispatchInternal(task), 201);
      }
      return json({ task }, 201);
    }

    if (method === 'GET' && path === '/api/agents') {
      return json({ agents: state.agents });
    }
    if (method === 'POST' && path === '/api/agents/register') {
      const id = typeof body.id === 'string' ? body.id : nextId('agent');
      const existing = state.agents.find((a) => a.id === id);
      if (existing) {
        Object.assign(existing, {
          name: String(body.name),
          clientType: typeof body.clientType === 'string' ? body.clientType : existing.clientType,
          workingDir: (body.workingDir as string | null | undefined) ?? existing.workingDir,
          capabilities: Array.isArray(body.capabilities)
            ? (body.capabilities as string[])
            : existing.capabilities,
          status: 'idle',
          lastHeartbeatAt: now(),
        });
        return json({ agent: existing });
      }
      const agent: ConnectedAgent = {
        id,
        name: String(body.name),
        clientType: typeof body.clientType === 'string' ? body.clientType : 'mcp-client',
        workingDir: (body.workingDir as string | null | undefined) ?? null,
        capabilities: Array.isArray(body.capabilities) ? (body.capabilities as string[]) : [],
        status: 'idle',
        currentTaskId: null,
        registeredAt: now(),
        lastHeartbeatAt: now(),
      };
      state.agents.push(agent);
      return json({ agent }, 201);
    }

    const agentSubMatch = path.match(/^\/api\/agents\/([^/]+)\/(heartbeat|commands|poll)$/);
    if (agentSubMatch) {
      const agentId = decodeURIComponent(agentSubMatch[1]!);
      const sub = agentSubMatch[2]!;
      const agent = state.agents.find((a) => a.id === agentId);
      if (!agent) return json({ error: `Agent ${agentId} not found` }, 404);

      if (method === 'POST' && sub === 'heartbeat') {
        Object.assign(agent, body, { lastHeartbeatAt: now() });
        return json({ agent });
      }
      if (method === 'GET' && sub === 'commands') {
        return json({ commands: state.commands.filter((c) => c.agentId === agentId) });
      }
      if (method === 'POST' && sub === 'commands') {
        const command = enqueueCommand(
          agentId,
          body.type as ControlCommand['type'],
          (body.taskId as string | null | undefined) ?? null,
          (body.payload as Record<string, unknown> | undefined) ?? {},
        );
        return json({ command }, 201);
      }
      if (method === 'GET' && sub === 'poll') {
        const queued = state.commands.filter((c) => c.agentId === agentId && c.status === 'queued');
        for (const cmd of queued) {
          cmd.status = 'delivered';
          cmd.deliveredAt = now();
        }
        return json({ commands: queued });
      }
    }

    const ackMatch = path.match(/^\/api\/commands\/([^/]+)\/ack$/);
    if (method === 'POST' && ackMatch) {
      const cmdId = decodeURIComponent(ackMatch[1]!);
      const cmd = state.commands.find((c) => c.id === cmdId);
      if (!cmd) return json({ error: `Command ${cmdId} not found` }, 404);
      cmd.status = body.status === 'failed' ? 'failed' : 'acked';
      cmd.ackedAt = now();
      cmd.result = (body.result as ControlCommand['result']) ?? null;
      const task = cmd.taskId ? (state.tasks.find((t) => t.id === cmd.taskId) ?? null) : null;
      return json({ command: cmd, task });
    }

    return json({ error: `Unhandled mock daemon route: ${method} ${path}` }, 404);
  };

  return {
    client: new KnottyBridgeClient({ daemonUrl: 'http://127.0.0.1:47891', fetchImpl }),
    state,
  };
}

async function connectInMemoryClient(bridge: KnottyBridgeClient): Promise<{
  mcpClient: Client;
  cleanup: () => Promise<void>;
}> {
  const mcpServer = createKnottyMcpServer(bridge);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const mcpClient = new Client({ name: 'knotty-test-client', version: '1.0.0' });

  await Promise.all([mcpServer.connect(serverTransport), mcpClient.connect(clientTransport)]);

  return {
    mcpClient,
    cleanup: async () => {
      await Promise.allSettled([mcpClient.close(), mcpServer.close()]);
    },
  };
}

describe('createKnottyMcpServer (InMemoryTransport)', () => {
  it('registers all 21 MCP tools, 4 resources, and 2 prompts with valid schemas', async () => {
    const { client: bridge } = createMockDaemonBridge();
    const { mcpClient, cleanup } = await connectInMemoryClient(bridge);

    try {
      const { tools } = await mcpClient.listTools();
      const toolNames = tools.map((t) => t.name);
      expect(toolNames).toHaveLength(KNOTTY_MCP_TOOL_NAMES.length);
      expect(new Set(toolNames)).toEqual(new Set(KNOTTY_MCP_TOOL_NAMES));

      for (const tool of tools) {
        expect(tool.description?.length).toBeGreaterThan(10);
        expect(tool.inputSchema.type).toBe('object');
      }

      const { resources } = await mcpClient.listResources();
      expect(resources.map((r) => r.uri).sort()).toEqual(
        Object.values(KNOTTY_MCP_RESOURCE_URIS).sort(),
      );

      const { prompts } = await mcpClient.listPrompts();
      expect(prompts.map((p) => p.name).sort()).toEqual([...KNOTTY_MCP_PROMPT_NAMES].sort());
    } finally {
      await cleanup();
    }
  });

  it('executes full task & knot CRUD, tie_knot, untie_knot, delete_task, and clear_completed', async () => {
    const { client: bridge } = createMockDaemonBridge();
    const { mcpClient, cleanup } = await connectInMemoryClient(bridge);

    try {
      const created1 = await mcpClient.callTool({
        name: 'create_task',
        arguments: {
          title: 'Refactor cord SVG',
          description: 'Improve linen braid detail',
          priority: 'high',
          workingDir: '/Users/dev/Knotty',
          agentOptions: {
            model: 'gpt-5.4',
            effort: 'xhigh',
            permissionMode: 'auto',
            workflow: '/goal',
            extraFlags: ['--search'],
          },
        },
      });
      expect(created1.isError).toBeFalsy();
      const task1 = (created1.structuredContent as { task: Task }).task;
      expect(task1.workingDir).toBe('/Users/dev/Knotty');
      expect(task1.priority).toBe('high');
      expect(task1.agentOptions?.workflow).toBe('/goal');

      const created2 = await mcpClient.callTool({
        name: 'create_task',
        arguments: {
          title: 'Temporary scratch task',
          workingDir: '/tmp/other',
        },
      });
      const task2 = (created2.structuredContent as { task: Task }).task;

      const filtered = await mcpClient.callTool({
        name: 'list_tasks',
        arguments: { priority: 'high', workingDir: '/Users/dev/Knotty' },
      });
      expect((filtered.structuredContent as { count: number }).count).toBe(1);

      const updated = await mcpClient.callTool({
        name: 'update_task',
        arguments: {
          id: task1.id,
          progress: 40,
          progressNote: 'SVG pattern drafted',
        },
      });
      expect((updated.structuredContent as { task: Task }).task.progress).toBe(40);

      const tied = await mcpClient.callTool({
        name: 'tie_knot',
        arguments: { id: task1.id, note: 'All knots polished' },
      });
      const tiedData = tied.structuredContent as { task: Task; knot: { visualState: string } };
      expect(tiedData.task.status).toBe('completed');
      expect(tiedData.task.progress).toBe(100);
      expect(tiedData.task.progressNote).toBe('All knots polished');
      expect(tiedData.knot.visualState).toBe('tight');

      const untied = await mcpClient.callTool({
        name: 'untie_knot',
        arguments: { id: task1.id },
      });
      const untiedData = untied.structuredContent as { task: Task; knot: { visualState: string } };
      expect(untiedData.task.status).toBe('pending');
      expect(untiedData.knot.visualState).toBe('loop');

      // Re-tie task1 so clear_completed clears it
      await mcpClient.callTool({ name: 'tie_knot', arguments: { id: task1.id } });

      const cleared = await mcpClient.callTool({ name: 'clear_completed', arguments: {} });
      expect(cleared.structuredContent).toMatchObject({
        clearedIds: [task1.id],
        clearedCount: 1,
        remainingCount: 1,
      });

      const deleted = await mcpClient.callTool({ name: 'delete_task', arguments: { id: task2.id } });
      expect(deleted.structuredContent).toEqual({ deleted: true, id: task2.id });
    } finally {
      await cleanup();
    }
  });

  it('manages workspaces and live appearance/opacity settings', async () => {
    const { client: bridge } = createMockDaemonBridge();
    const { mcpClient, cleanup } = await connectInMemoryClient(bridge);

    try {
      const initialWs = await mcpClient.callTool({ name: 'list_workspaces', arguments: {} });
      expect((initialWs.structuredContent as { count: number }).count).toBe(1);

      const createdWs = await mcpClient.callTool({
        name: 'upsert_workspace',
        arguments: {
          name: 'Backend API',
          path: '/Users/dev/api',
          defaultAgentProfileId: 'codex',
          color: '#3D5A80',
        },
      });
      const createdWsData = createdWs.structuredContent as {
        action: string;
        workspace: WorkspacePreset;
      };
      expect(createdWsData.action).toBe('created');
      expect(createdWsData.workspace.name).toBe('Backend API');

      // Matching path upserts instead of duplicating
      const upsertedByPath = await mcpClient.callTool({
        name: 'upsert_workspace',
        arguments: {
          name: 'Backend API v2',
          path: '/Users/dev/api/',
        },
      });
      expect((upsertedByPath.structuredContent as { action: string }).action).toBe('updated');

      // Explicit id updates directly
      const updatedById = await mcpClient.callTool({
        name: 'upsert_workspace',
        arguments: {
          id: createdWsData.workspace.id,
          name: 'Backend API Final',
          path: '/Users/dev/api-v2',
        },
      });
      expect(
        (updatedById.structuredContent as { workspace: WorkspacePreset }).workspace.name,
      ).toBe('Backend API Final');

      const appearance = await mcpClient.callTool({
        name: 'update_appearance',
        arguments: {
          cordOpacity: 0.35,
          panelOpacity: 0.72,
          hoverOpacityBoost: true,
          hoverOpacityTarget: 0.94,
          dockEdge: 'left',
          knotLayout: 'chronological',
          soundEnabled: false,
          theme: 'dark',
          defaultWorkingDir: '/Users/dev/api-v2',
          executionMode: 'background',
          panelWidthMode: 'compact',
          language: 'zh-CN',
        },
      });
      expect(appearance.isError).toBeFalsy();
      expect((appearance.structuredContent as { settings: AppearanceSettings }).settings).toMatchObject({
        cordOpacity: 0.35,
        panelOpacity: 0.72,
        hoverOpacityBoost: true,
        hoverOpacityTarget: 0.94,
        dockEdge: 'left',
        knotLayout: 'chronological',
        soundEnabled: false,
        theme: 'dark',
        defaultWorkingDir: '/Users/dev/api-v2',
        executionMode: 'background',
        panelWidthMode: 'compact',
        language: 'zh-CN',
      });

      const switchToEn = await mcpClient.callTool({
        name: 'update_appearance',
        arguments: { language: 'en' },
      });
      expect(switchToEn.isError).toBeFalsy();
      expect((switchToEn.structuredContent as { settings: AppearanceSettings }).settings.language).toBe('en');

      // Invalid opacity below minimum returns error
      const invalidAppearance = await mcpClient.callTool({
        name: 'update_appearance',
        arguments: { cordOpacity: 0.02 },
      });
      expect(invalidAppearance.isError).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it('runs the full bidirectional reverse-control loop and CLI task controls', async () => {
    const { client: bridge, state } = createMockDaemonBridge();
    const { mcpClient, cleanup } = await connectInMemoryClient(bridge);

    try {
      // 1. External MCP agent registers session & sends heartbeat
      const reg = await mcpClient.callTool({
        name: 'register_agent_session',
        arguments: {
          id: 'ext_agent_1',
          name: 'Antigravity Coding Agent',
          clientType: 'antigravity',
          workingDir: '/Users/dev/Knotty',
          capabilities: ['dispatch_task', 'pause', 'resume', 'steer', 'cancel', 'change_workdir'],
        },
      });
      const agent = (reg.structuredContent as { agent: ConnectedAgent }).agent;
      expect(agent.id).toBe('ext_agent_1');

      const hb = await mcpClient.callTool({
        name: 'heartbeat_agent_session',
        arguments: {
          agentId: agent.id,
          status: 'idle',
          workingDir: '/Users/dev/Knotty',
          currentTaskId: null,
        },
      });
      expect((hb.structuredContent as { agent: ConnectedAgent }).agent.status).toBe('idle');

      // 2. list_agents returns both CLI profiles and the live connected MCP agent
      const listedAgents = await mcpClient.callTool({ name: 'list_agents', arguments: {} });
      const listedData = listedAgents.structuredContent as {
        profiles: AgentProfile[];
        agents: ConnectedAgent[];
        summary: { profileCount: number; detectedProfileCount: number; connectedAgentCount: number };
      };
      expect(listedData.profiles.length).toBeGreaterThanOrEqual(5);
      expect(listedData.summary.detectedProfileCount).toBe(2);
      expect(listedData.agents).toHaveLength(1);
      expect(listedData.agents[0]?.id).toBe('ext_agent_1');

      // 3. Create task and dispatch it to the external MCP agent
      const created = await mcpClient.callTool({
        name: 'create_task',
        arguments: {
          title: 'Implement reverse control',
          workingDir: '/Users/dev/Knotty',
        },
      });
      const mcpTask = (created.structuredContent as { task: Task }).task;

      const dispatched = await mcpClient.callTool({
        name: 'dispatch_task_to_agent',
        arguments: {
          taskId: mcpTask.id,
          workingDir: '/Users/dev/Knotty',
          agentTarget: { kind: 'mcp', agentId: agent.id },
          agentOptions: {
            model: 'gemini-2.5-pro-xhigh',
            workflow: '/swarm',
          },
          promptOverride: 'Focus on Streamable HTTP tests',
        },
      });
      const dispatchData = dispatched.structuredContent as {
        task: Task;
        command: ControlCommand;
      };
      expect(dispatchData.task.status).toBe('in_progress');
      expect(dispatchData.task.agentOptions).toEqual({
        model: 'gemini-2.5-pro-xhigh',
        workflow: '/swarm',
      });
      expect(dispatchData.command.type).toBe('dispatch_task');
      expect(dispatchData.command.payload.agentOptions).toEqual({
        model: 'gemini-2.5-pro-xhigh',
        workflow: '/swarm',
      });

      // 4. Reverse-control: send steer + change_workdir commands directly to the agent
      const steered = await mcpClient.callTool({
        name: 'control_agent',
        arguments: {
          agentId: agent.id,
          taskId: mcpTask.id,
          action: 'steer',
          instruction: 'Also verify CORS headers',
        },
      });
      expect((steered.structuredContent as { command: ControlCommand }).command.type).toBe('steer');

      const chdir = await mcpClient.callTool({
        name: 'control_agent',
        arguments: {
          agentId: agent.id,
          taskId: mcpTask.id,
          action: 'change_workdir',
          workingDir: '/Users/dev/Knotty/packages/mcp-server',
        },
      });
      expect((chdir.structuredContent as { task: Task }).task.workingDir).toBe(
        '/Users/dev/Knotty/packages/mcp-server',
      );

      // 5. External agent calls wait_for_command and receives queued commands
      const polled = await mcpClient.callTool({
        name: 'wait_for_command',
        arguments: { agentId: agent.id, timeoutMs: 500 },
      });
      const polledData = polled.structuredContent as {
        timedOut: boolean;
        count: number;
        commands: ControlCommand[];
      };
      expect(polledData.timedOut).toBe(false);
      expect(polledData.commands.map((c) => c.type)).toEqual([
        'dispatch_task',
        'steer',
        'change_workdir',
      ]);

      // 6. Agent streams live progress & logs onto the Knotty card
      const prog = await mcpClient.callTool({
        name: 'report_agent_progress',
        arguments: {
          taskId: mcpTask.id,
          progress: 75,
          progressNote: 'Running Streamable HTTP checks',
          status: 'in_progress',
          log: 'All 18 tools verified',
        },
      });
      expect((prog.structuredContent as { task: Task }).task.progress).toBe(75);
      expect(state.logs).toHaveLength(1);
      expect(state.logs[0]?.text).toBe('All 18 tools verified');

      // 7. Agent acknowledges commands
      const ack = await mcpClient.callTool({
        name: 'ack_command',
        arguments: {
          commandId: polledData.commands[0]!.id,
          status: 'acked',
          result: { summary: 'Dispatched task accepted' },
        },
      });
      expect((ack.structuredContent as { command: ControlCommand }).command.status).toBe('acked');

      // 8. Also test task-level CLI control_agent (pause, resume, steer, cancel) + validation errors
      const cliTaskRes = await mcpClient.callTool({
        name: 'create_task',
        arguments: {
          title: 'Run shell check',
          workingDir: '/Users/dev/Knotty',
          agentTarget: { kind: 'cli', profileId: 'shell' },
          autoDispatch: true,
        },
      });
      const cliTask = (cliTaskRes.structuredContent as { task: Task }).task;
      expect(cliTask.status).toBe('in_progress');

      const paused = await mcpClient.callTool({
        name: 'control_agent',
        arguments: { taskId: cliTask.id, action: 'pause' },
      });
      expect((paused.structuredContent as { task: Task }).task.status).toBe('paused');

      const resumed = await mcpClient.callTool({
        name: 'control_agent',
        arguments: { taskId: cliTask.id, action: 'resume' },
      });
      expect((resumed.structuredContent as { task: Task }).task.status).toBe('in_progress');

      const cancelled = await mcpClient.callTool({
        name: 'control_agent',
        arguments: { taskId: cliTask.id, action: 'cancel' },
      });
      expect((cancelled.structuredContent as { task: Task }).task.status).toBe('pending');

      const focused = await mcpClient.callTool({
        name: 'focus_task',
        arguments: { taskId: mcpTask.id },
      });
      expect(focused.isError).toBeFalsy();
      expect(focused.structuredContent).toMatchObject({
        focused: true,
        mechanism: 'antigravity',
        taskId: mcpTask.id,
      });

      const missingTarget = await mcpClient.callTool({
        name: 'control_agent',
        arguments: { action: 'pause' },
      });
      expect(missingTarget.isError).toBe(true);

      const missingInstruction = await mcpClient.callTool({
        name: 'control_agent',
        arguments: { taskId: cliTask.id, action: 'steer' },
      });
      expect(missingInstruction.isError).toBe(true);

      // 9. Discover & import external historical agent sessions via MCP
      const listedSessions = await mcpClient.callTool({
        name: 'list_external_sessions',
        arguments: { profileId: 'codex', query: '分析' },
      });
      expect(listedSessions.isError).toBeFalsy();
      const listedSessionsData = listedSessions.structuredContent as {
        count: number;
        sessions: Array<{ id: string; profileId: string; alreadyImportedTaskId: string | null }>;
      };
      expect(listedSessionsData.count).toBe(1);
      expect(listedSessionsData.sessions[0]?.id).toBe('01a29b60-c1e4-7a10-b9b2-51779bb50ee8');

      const importedSession = await mcpClient.callTool({
        name: 'import_external_session',
        arguments: {
          sessionId: '01a29b60-c1e4-7a10-b9b2-51779bb50ee8',
          profileId: 'codex',
          title: '分析项目构成',
          workingDir: '/Users/dev/Knotty',
          autoDispatch: true,
        },
      });
      expect(importedSession.isError).toBeFalsy();
      const importedData = importedSession.structuredContent as {
        task: Task;
        run: AgentRun | null;
      };
      expect(importedData.task.resumeSessionId).toBe('01a29b60-c1e4-7a10-b9b2-51779bb50ee8');
      expect(importedData.task.agentTarget).toEqual({ kind: 'cli', profileId: 'codex' });
      expect(importedData.run?.targetId).toBe('codex');
    } finally {
      await cleanup();
    }
  });

  it('serves all 4 MCP resources and both MCP prompts with valid structured content', async () => {
    const { client: bridge } = createMockDaemonBridge();
    const { mcpClient, cleanup } = await connectInMemoryClient(bridge);

    try {
      await mcpClient.callTool({
        name: 'create_task',
        arguments: { title: 'Inspect resources', workingDir: '/Users/dev/Knotty' },
      });

      const tasksRes = await mcpClient.readResource({ uri: KNOTTY_MCP_RESOURCE_URIS.tasks });
      const tasksText = tasksRes.contents[0] && 'text' in tasksRes.contents[0] ? tasksRes.contents[0].text : '';
      const tasksJson = JSON.parse(tasksText) as { tasks: Task[]; knots: unknown[] };
      expect(tasksJson.tasks).toHaveLength(1);
      expect(tasksJson.knots).toHaveLength(1);

      const agentsRes = await mcpClient.readResource({ uri: KNOTTY_MCP_RESOURCE_URIS.agents });
      const agentsText = agentsRes.contents[0] && 'text' in agentsRes.contents[0] ? agentsRes.contents[0].text : '';
      const agentsJson = JSON.parse(agentsText) as { profiles: AgentProfile[]; agents: ConnectedAgent[] };
      expect(agentsJson.profiles.length).toBeGreaterThanOrEqual(5);
      expect(Array.isArray(agentsJson.agents)).toBe(true);

      const wsRes = await mcpClient.readResource({ uri: KNOTTY_MCP_RESOURCE_URIS.workspaces });
      const wsText = wsRes.contents[0] && 'text' in wsRes.contents[0] ? wsRes.contents[0].text : '';
      const wsJson = JSON.parse(wsText) as { workspaces: WorkspacePreset[] };
      expect(wsJson.workspaces).toHaveLength(1);

      const settingsRes = await mcpClient.readResource({ uri: KNOTTY_MCP_RESOURCE_URIS.settings });
      const settingsText =
        settingsRes.contents[0] && 'text' in settingsRes.contents[0] ? settingsRes.contents[0].text : '';
      const settingsJson = JSON.parse(settingsText) as { settings: AppearanceSettings };
      expect(settingsJson.settings.cordOpacity).toBe(0.85);

      const workNextPrompt = await mcpClient.getPrompt({
        name: 'knotty_work_next',
        arguments: { workingDir: '/Users/dev/Knotty' },
      });
      expect(workNextPrompt.messages).toHaveLength(1);
      const workNextText =
        workNextPrompt.messages[0]?.content.type === 'text'
          ? workNextPrompt.messages[0].content.text
          : '';
      expect(workNextText).toContain('/Users/dev/Knotty');
      expect(workNextText).toContain('tie_knot');
      expect(workNextText).toContain('report_agent_progress');

      const listenPrompt = await mcpClient.getPrompt({
        name: 'knotty_listen_loop',
        arguments: { agentName: 'Cursor Worker', workingDir: '/Users/dev/Knotty' },
      });
      expect(listenPrompt.messages).toHaveLength(1);
      const listenText =
        listenPrompt.messages[0]?.content.type === 'text'
          ? listenPrompt.messages[0].content.text
          : '';
      expect(listenText).toContain('Cursor Worker');
      expect(listenText).toContain('register_agent_session');
      expect(listenText).toContain('wait_for_command');
      expect(listenText).toContain('ack_command');
    } finally {
      await cleanup();
    }
  });

  it('returns clear tool error when daemon is unreachable instead of crashing', async () => {
    const offlineBridge = new KnottyBridgeClient({
      daemonUrl: 'http://127.0.0.1:47891',
      fetchImpl: async () => {
        const err = new TypeError('fetch failed');
        (err as TypeError & { cause?: unknown }).cause = { code: 'ECONNREFUSED' };
        throw err;
      },
    });
    const { mcpClient, cleanup } = await connectInMemoryClient(offlineBridge);

    try {
      const result = await mcpClient.callTool({ name: 'list_tasks', arguments: {} });
      expect(result.isError).toBe(true);
      const firstContent = Array.isArray(result.content) ? result.content[0] : undefined;
      const errText =
        firstContent && firstContent.type === 'text' ? firstContent.text : '';
      expect(errText).toContain('Cannot reach Knotty daemon');
      expect(errText).toContain('KNOTTY_DAEMON_URL');
    } finally {
      await cleanup();
    }
  });

  it('forwards freshSession, followUpPrompt, and inner-agent activity fields across dispatch, update_task, and report_agent_progress', async () => {
    const { client: bridge } = createMockDaemonBridge();
    const { mcpClient, cleanup } = await connectInMemoryClient(bridge);

    try {
      const created = await mcpClient.callTool({
        name: 'create_task',
        arguments: {
          title: 'Session-aware task',
          agentTarget: { kind: 'cli', profileId: 'codex' },
          resumeSessionId: '01a29b60-c1e4-7a10-b9b2-51779bb50ee8',
        },
      });
      const taskId = (created.structuredContent as { task: Task }).task.id;

      const updated = await mcpClient.callTool({
        name: 'update_task',
        arguments: {
          id: taskId,
          sessionProfileId: 'codex',
          initialPromptDispatched: true,
          agentActivity: 'turn_completed',
          agentActivityDetail: 'Initial plan verified',
        },
      });
      const updatedTask = (updated.structuredContent as { task: Task }).task;
      expect(updatedTask.sessionProfileId).toBe('codex');
      expect(updatedTask.initialPromptDispatched).toBe(true);
      expect(updatedTask.agentActivity).toBe('turn_completed');
      expect(updatedTask.agentActivityDetail).toBe('Initial plan verified');

      const reported = await mcpClient.callTool({
        name: 'report_agent_progress',
        arguments: {
          taskId,
          progress: 65,
          progressNote: 'Waiting on confirmation',
          agentActivity: 'needs_input',
          agentActivityDetail: '是否继续执行迁移脚本？',
        },
      });
      const reportedTask = (reported.structuredContent as { task: Task }).task;
      expect(reportedTask.agentActivity).toBe('needs_input');
      expect(reportedTask.agentActivityDetail).toBe('是否继续执行迁移脚本？');

      const dispatched = await mcpClient.callTool({
        name: 'dispatch_task_to_agent',
        arguments: {
          taskId,
          freshSession: true,
          followUpPrompt: 'Start clean verification run',
        },
      });
      const dispatchedTask = (dispatched.structuredContent as { task: Task }).task;
      expect(dispatchedTask.resumeSessionId).toBeNull();
      expect(dispatchedTask.sessionProfileId).toBeNull();
    } finally {
      await cleanup();
    }
  });
});
