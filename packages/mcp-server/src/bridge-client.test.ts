import {
  createDefaultAgentProfiles,
  createDefaultAppearanceSettings,
  DEFAULT_DAEMON_URL,
  type AgentRun,
  type AppearanceSettings,
  type ConnectedAgent,
  type ControlCommand,
  type Task,
  type WorkspacePreset,
} from '@knotty/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KnottyBridgeClient, KnottyBridgeError } from './bridge-client.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task_1',
    title: 'Tie first knot',
    description: 'Build MCP bridge',
    status: 'pending',
    priority: 'normal',
    workingDir: '/tmp/knotty-proj',
    agentTarget: { kind: 'none' },
    progress: null,
    progressNote: null,
    activeRunId: null,
    order: 0,
    createdAt: '2026-12-21T08:00:00.000Z',
    updatedAt: '2026-12-21T08:00:00.000Z',
    completedAt: null,
    ...overrides,
  };
}

function makeAgent(overrides: Partial<ConnectedAgent> = {}): ConnectedAgent {
  return {
    id: 'agent_1',
    name: 'Claude Code MCP',
    clientType: 'claude-code',
    workingDir: '/tmp/knotty-proj',
    capabilities: ['dispatch_task', 'steer', 'pause', 'resume', 'cancel'],
    status: 'idle',
    currentTaskId: null,
    registeredAt: '2026-12-21T08:00:00.000Z',
    lastHeartbeatAt: '2026-12-21T08:00:00.000Z',
    ...overrides,
  };
}

function makeCommand(overrides: Partial<ControlCommand> = {}): ControlCommand {
  return {
    id: 'cmd_1',
    agentId: 'agent_1',
    taskId: 'task_1',
    type: 'dispatch_task',
    payload: { workingDir: '/tmp/knotty-proj' },
    status: 'queued',
    createdAt: '2026-12-21T08:01:00.000Z',
    deliveredAt: null,
    ackedAt: null,
    result: null,
    ...overrides,
  };
}

describe('KnottyBridgeClient', () => {
  const originalEnv = process.env.KNOTTY_DAEMON_URL;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.KNOTTY_DAEMON_URL;
    } else {
      process.env.KNOTTY_DAEMON_URL = originalEnv;
    }
  });

  it('resolves daemonUrl from options, env var, or DEFAULT_DAEMON_URL', () => {
    delete process.env.KNOTTY_DAEMON_URL;
    expect(new KnottyBridgeClient().daemonUrl).toBe(DEFAULT_DAEMON_URL);

    process.env.KNOTTY_DAEMON_URL = 'http://127.0.0.1:49999/';
    expect(new KnottyBridgeClient().daemonUrl).toBe('http://127.0.0.1:49999');

    expect(new KnottyBridgeClient('http://127.0.0.1:48888///').daemonUrl).toBe(
      'http://127.0.0.1:48888',
    );
    expect(new KnottyBridgeClient({ daemonUrl: 'http://localhost:47777/' }).daemonUrl).toBe(
      'http://localhost:47777',
    );
  });

  it('calls task, workspace, settings, agent, and reverse-control REST endpoints with exact contracts', async () => {
    const calls: Array<{ method: string; url: string; body: unknown }> = [];
    const sampleTask = makeTask();
    const sampleRun: AgentRun = {
      id: 'run_1',
      taskId: 'task_1',
      targetKind: 'cli',
      targetId: 'shell',
      workingDir: '/tmp/knotty-proj',
      pid: 12345,
      status: 'running',
      startedAt: '2026-12-21T08:01:00.000Z',
      endedAt: null,
      exitCode: null,
      error: null,
    };
    const sampleWorkspace: WorkspacePreset = {
      id: 'ws_1',
      name: 'Knotty',
      path: '/tmp/knotty-proj',
      defaultAgentProfileId: 'claude',
      color: '#C8553D',
      lastUsedAt: null,
    };
    const sampleSettings: AppearanceSettings = createDefaultAppearanceSettings('/tmp/knotty-proj');
    const sampleProfiles = createDefaultAgentProfiles();
    const sampleAgent = makeAgent();
    const sampleCommand = makeCommand();

    const fetchMock: typeof fetch = vi.fn(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method, url, body });

      const parsed = new URL(url);
      const key = `${method} ${parsed.pathname}`;

      switch (key) {
        case 'GET /api/health':
          return jsonResponse({ ok: true, protocolVersion: '1.0.0' });
        case 'GET /api/state':
          return jsonResponse({
            tasks: [sampleTask],
            workspaces: [sampleWorkspace],
            settings: sampleSettings,
            agentProfiles: sampleProfiles,
            runs: [sampleRun],
            connectedAgents: [sampleAgent],
            commands: [sampleCommand],
          });
        case 'GET /api/tasks':
          return jsonResponse({ tasks: [sampleTask] });
        case 'POST /api/tasks':
          return jsonResponse({ task: sampleTask, run: sampleRun }, 201);
        case 'GET /api/tasks/task_1':
          return jsonResponse({ task: sampleTask, runs: [sampleRun], logs: [] });
        case 'PATCH /api/tasks/task_1':
          return jsonResponse({ task: { ...sampleTask, status: 'completed' } });
        case 'DELETE /api/tasks/task_1':
          return jsonResponse({ deleted: true, id: 'task_1' });
        case 'POST /api/tasks/clear-completed':
          return jsonResponse({ clearedIds: ['task_1'], remainingCount: 0 });
        case 'POST /api/tasks/task_1/dispatch':
        case 'POST /api/tasks/task_1/pause':
        case 'POST /api/tasks/task_1/resume':
        case 'POST /api/tasks/task_1/cancel':
        case 'POST /api/tasks/task_1/steer':
          return jsonResponse({ task: sampleTask, run: sampleRun });
        case 'POST /api/tasks/task_1/focus':
          return jsonResponse({
            focused: true,
            mechanism: 'iterm2',
            session: 'knotty',
            windowId: '@1',
            message: 'Focused iTerm2 tab',
          });
        case 'POST /api/tasks/task_1/progress':
          return jsonResponse({ task: { ...sampleTask, progress: 50, progressNote: 'Halfway' } });
        case 'GET /api/workspaces':
          return jsonResponse({ workspaces: [sampleWorkspace] });
        case 'POST /api/workspaces':
        case 'PATCH /api/workspaces/ws_1':
          return jsonResponse({ workspace: sampleWorkspace });
        case 'DELETE /api/workspaces/ws_1':
          return jsonResponse({ deleted: true, id: 'ws_1' });
        case 'GET /api/settings':
        case 'PATCH /api/settings':
          return jsonResponse({ settings: { ...sampleSettings, cordOpacity: 0.4 } });
        case 'GET /api/agent-profiles':
          return jsonResponse({ profiles: sampleProfiles });
        case 'GET /api/agent-capabilities':
          return jsonResponse({
            capabilities: {
              codex: {
                targetId: 'codex',
                models: [{ value: 'gpt-5.4', label: 'GPT-5.4' }],
                defaultModel: 'gpt-5.4',
                efforts: [{ value: 'xhigh', label: 'XHigh' }],
                defaultEffort: 'xhigh',
                modes: [{ value: 'auto', label: 'Auto' }],
                defaultMode: 'auto',
                workflows: [{ value: '/goal', label: '/goal' }],
                toggles: [{ value: '--search', label: 'Search' }],
              },
            },
            updatedAt: '2026-12-22T01:00:00.000Z',
          });
        case 'GET /api/agent-sessions':
          return jsonResponse({
            sessions: [
              {
                id: 'sess-codex-1',
                profileId: 'codex',
                agentName: 'OpenAI Codex',
                title: 'Refactor auth flow',
                preview: 'Check token refresh',
                workingDir: '/tmp/knotty-proj',
                updatedAt: '2026-12-22T02:00:00.000Z',
                status: 'idle',
                sizeText: null,
                alreadyImportedTaskId: null,
              },
            ],
            scannedAt: '2026-12-22T02:01:00.000Z',
          });
        case 'POST /api/agent-sessions/import':
          return jsonResponse(
            {
              task: { ...sampleTask, resumeSessionId: 'sess-codex-1' },
              run: sampleRun,
            },
            201,
          );
        case 'GET /api/agents':
          return jsonResponse({ agents: [sampleAgent] });
        case 'POST /api/agents/register':
        case 'POST /api/agents/agent_1/heartbeat':
          return jsonResponse({ agent: sampleAgent });
        case 'DELETE /api/agents/agent_1':
          return jsonResponse({ deleted: true, id: 'agent_1' });
        case 'GET /api/agents/agent_1/commands':
          return jsonResponse({ commands: [sampleCommand] });
        case 'POST /api/agents/agent_1/commands':
          return jsonResponse({ command: sampleCommand });
        case 'GET /api/agents/agent_1/poll':
          return jsonResponse({ commands: [sampleCommand] });
        case 'POST /api/commands/cmd_1/ack':
          return jsonResponse({ command: { ...sampleCommand, status: 'acked' }, task: sampleTask });
        default:
          return jsonResponse({ error: `Unhandled route ${key}` }, 404);
      }
    });

    const client = new KnottyBridgeClient({
      daemonUrl: 'http://127.0.0.1:47891',
      fetchImpl: fetchMock,
    });

    expect((await client.getHealth()).ok).toBe(true);
    expect((await client.getState()).tasks).toHaveLength(1);
    expect(
      await client.listTasks({ status: 'pending', priority: 'high', workingDir: '/tmp/knotty-proj' }),
    ).toHaveLength(1);
    expect(
      (
        await client.createTask({
          title: 'Tie first knot',
          workingDir: '/tmp/knotty-proj',
          autoDispatch: true,
        })
      ).run?.id,
    ).toBe('run_1');
    expect((await client.getTask('task_1')).runs).toHaveLength(1);
    expect((await client.updateTask('task_1', { status: 'completed' })).status).toBe('completed');
    expect((await client.deleteTask('task_1')).deleted).toBe(true);
    expect((await client.clearCompletedTasks()).clearedIds).toEqual(['task_1']);
    await client.dispatchTask('task_1', { workingDir: '/tmp/knotty-proj' });
    await client.pauseTask('task_1');
    await client.resumeTask('task_1');
    await client.cancelTask('task_1');
    await client.steerTask('task_1', { message: 'Run unit tests' });
    expect((await client.focusTask('task_1')).mechanism).toBe('iterm2');
    expect((await client.reportTaskProgress('task_1', { progress: 50, log: 'step 1' })).progress).toBe(50);

    expect(await client.listWorkspaces()).toHaveLength(1);
    expect((await client.createWorkspace({ name: 'Knotty', path: '/tmp/knotty-proj' })).id).toBe('ws_1');
    expect((await client.updateWorkspace('ws_1', { name: 'Knotty 2' })).id).toBe('ws_1');
    expect((await client.deleteWorkspace('ws_1')).deleted).toBe(true);

    expect((await client.getSettings()).cordOpacity).toBe(0.4);
    expect((await client.updateSettings({ cordOpacity: 0.4 })).cordOpacity).toBe(0.4);
    expect(await client.listAgentProfiles()).toHaveLength(6);
    expect((await client.getAgentCapabilities()).capabilities.codex?.defaultModel).toBe(
      'gpt-5.4',
    );
    expect(
      (await client.listExternalSessions({ profileId: 'codex', query: 'auth', limit: 15 }))
        .sessions,
    ).toHaveLength(1);
    expect(
      (
        await client.importExternalSession({
          sessionId: 'sess-codex-1',
          profileId: 'codex',
          title: 'Refactor auth flow',
          autoDispatch: true,
        })
      ).task.resumeSessionId,
    ).toBe('sess-codex-1');

    expect(await client.listAgents()).toHaveLength(1);
    expect((await client.registerAgent({ name: 'Claude Code MCP' })).id).toBe('agent_1');
    expect((await client.heartbeatAgent('agent_1', { status: 'busy' })).id).toBe('agent_1');
    expect(await client.listAgentCommands('agent_1')).toHaveLength(1);
    expect(
      (
        await client.sendAgentCommand('agent_1', {
          type: 'steer',
          taskId: 'task_1',
          payload: { message: 'focus' },
        })
      ).id,
    ).toBe('cmd_1');
    expect(await client.pollAgentCommands('agent_1', 12000)).toHaveLength(1);
    expect((await client.ackCommand('cmd_1', { status: 'acked', result: 'ok' })).command.status).toBe(
      'acked',
    );
    expect((await client.disconnectAgent('agent_1')).deleted).toBe(true);

    const listTasksCall = calls.find((c) => c.url.includes('/api/tasks?'));
    expect(listTasksCall?.url).toContain('status=pending');
    expect(listTasksCall?.url).toContain('priority=high');
    expect(listTasksCall?.url).toContain('workingDir=%2Ftmp%2Fknotty-proj');

    const pollCall = calls.find((c) => c.url.includes('/api/agents/agent_1/poll'));
    expect(pollCall?.url).toContain('timeoutMs=12000');

    const sessionsCall = calls.find((c) => c.url.includes('/api/agent-sessions?'));
    expect(sessionsCall?.url).toContain('profileId=codex');
    expect(sessionsCall?.url).toContain('query=auth');
    expect(sessionsCall?.url).toContain('limit=15');
  });

  it('produces actionable KnottyBridgeError when the daemon is unreachable or returns an HTTP error', async () => {
    const unreachableFetch: typeof fetch = vi.fn(async () => {
      const err = new TypeError('fetch failed');
      (err as TypeError & { cause?: unknown }).cause = { code: 'ECONNREFUSED' };
      throw err;
    });

    const unreachableClient = new KnottyBridgeClient({
      daemonUrl: 'http://127.0.0.1:47891',
      fetchImpl: unreachableFetch,
    });

    await expect(unreachableClient.listTasks()).rejects.toMatchObject({
      name: 'KnottyBridgeError',
      isConnectionError: true,
      code: 'DAEMON_UNREACHABLE',
    });

    try {
      await unreachableClient.listTasks();
    } catch (error) {
      expect(error).toBeInstanceOf(KnottyBridgeError);
      expect((error as Error).message).toContain('http://127.0.0.1:47891');
      expect((error as Error).message).toContain('KNOTTY_DAEMON_URL');
      expect((error as Error).message).toContain('ECONNREFUSED');
    }

    const errorFetch: typeof fetch = vi.fn(async () =>
      jsonResponse({ error: 'Task not found', code: 'TASK_NOT_FOUND' }, 404),
    );
    const errorClient = new KnottyBridgeClient({ fetchImpl: errorFetch });

    await expect(errorClient.getTask('missing')).rejects.toMatchObject({
      name: 'KnottyBridgeError',
      status: 404,
      code: 'TASK_NOT_FOUND',
      isConnectionError: false,
    });
  });

  it('reports DAEMON_TIMEOUT when a request exceeds its timeout', async () => {
    const slowFetch: typeof fetch = vi.fn(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new Error('aborted'));
          });
        }),
    );

    const client = new KnottyBridgeClient({
      daemonUrl: 'http://127.0.0.1:47891',
      fetchImpl: slowFetch,
      defaultTimeoutMs: 25,
    });

    await expect(client.getHealth()).rejects.toMatchObject({
      name: 'KnottyBridgeError',
      code: 'DAEMON_TIMEOUT',
      isConnectionError: true,
    });
  });
});
