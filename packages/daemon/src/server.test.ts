import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WebSocketServerEvent } from '@knotty/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startKnottyDaemon, type KnottyDaemonHandle } from './server.js';

async function jsonFetch<T = Record<string, unknown>>(
  url: string,
  init?: RequestInit,
): Promise<{ status: number; data: T; headers: Headers }> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json()) as T;
  return { status: res.status, data, headers: res.headers };
}

function connectWs(wsUrl: string): Promise<{
  ws: WebSocket;
  events: WebSocketServerEvent[];
  waitForEvent: (
    predicate: (event: WebSocketServerEvent) => boolean,
    timeoutMs?: number,
  ) => Promise<WebSocketServerEvent>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const events: WebSocketServerEvent[] = [];
    const waiters: Array<{
      predicate: (event: WebSocketServerEvent) => boolean;
      resolve: (event: WebSocketServerEvent) => void;
    }> = [];

    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as WebSocketServerEvent;
      events.push(parsed);
      for (let i = waiters.length - 1; i >= 0; i--) {
        const waiter = waiters[i]!;
        if (waiter.predicate(parsed)) {
          waiters.splice(i, 1);
          waiter.resolve(parsed);
        }
      }
    });

    ws.once('open', () => {
      const waitForEvent = (
        predicate: (event: WebSocketServerEvent) => boolean,
        timeoutMs = 5_000,
      ): Promise<WebSocketServerEvent> => {
        const existing = events.find(predicate);
        if (existing) {
          return Promise.resolve(existing);
        }
        return new Promise((res, rej) => {
          const timer = setTimeout(() => {
            const idx = waiters.findIndex((w) => w.resolve === onMatch);
            if (idx !== -1) {
              waiters.splice(idx, 1);
            }
            rej(new Error(`Timed out waiting for WebSocket event after ${timeoutMs}ms`));
          }, timeoutMs);

          const onMatch = (event: WebSocketServerEvent) => {
            clearTimeout(timer);
            res(event);
          };

          waiters.push({ predicate, resolve: onMatch });
        });
      };

      resolve({ ws, events, waitForEvent });
    });

    ws.once('error', reject);
  });
}

describe('Knotty Daemon HTTP/WebSocket Server & MCP Reverse-Control', () => {
  let tmpDir: string;
  let workDir: string;
  let daemon: KnottyDaemonHandle;
  let focusCalls: Array<{ session: string; windowId: string }>;
  let openedApps: string[];

  beforeEach(async () => {
    tmpDir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'knotty-daemon-test-')),
    );
    workDir = path.join(tmpDir, 'workspace-one');
    fs.mkdirSync(workDir, { recursive: true });
    focusCalls = [];
    openedApps = [];

    daemon = await startKnottyDaemon({
      host: '127.0.0.1',
      port: 0,
      statePath: path.join(tmpDir, 'state.json'),
      defaultWorkingDir: workDir,
      heartbeatTimeoutMs: 5_000,
      reaperIntervalMs: 1_000,
      killGraceMs: 400,
      tmuxSessionName: `knotty-srv-test-${process.pid}-${Date.now()}`,
      tmuxPollIntervalMs: 120,
      focusTerminalImpl: async (req) => {
        focusCalls.push({ session: req.session, windowId: req.windowId });
        return {
          focused: true,
          mechanism: 'iterm2',
          session: req.session,
          windowId: req.windowId,
          message: `Focused ${req.session}:${req.windowId}`,
        };
      },
      openAppImpl: async (appName) => {
        openedApps.push(appName);
      },
    });
  });

  afterEach(async () => {
    await daemon.close();
    daemon.tmuxRunner.killSessionForTesting();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves health, state, CORS, MCP config, and 501 when MCP handler is unmounted', async () => {
    const health = await jsonFetch<{
      ok: boolean;
      protocolVersion: string;
      daemonUrl: string;
      wsUrl: string;
      mcpHttpUrl: string;
      mcpEnabled: boolean;
      tmuxAvailable: boolean;
      tmuxSession: string;
      pid: number;
      uptimeMs: number;
    }>(`${daemon.daemonUrl}/api/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });

    expect(health.status).toBe(200);
    expect(health.data.ok).toBe(true);
    expect(health.data.daemonUrl).toBe(daemon.daemonUrl);
    expect(health.data.wsUrl).toBe(daemon.wsUrl);
    expect(health.data.mcpEnabled).toBe(false);
    expect(typeof health.data.tmuxAvailable).toBe('boolean');
    expect(health.data.tmuxSession).toBe(daemon.tmuxRunner.sessionName);
    expect(health.headers.get('access-control-allow-origin')).toBe(
      'http://localhost:5173',
    );

    const mcpUnmounted = await jsonFetch(`${daemon.daemonUrl}/mcp`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    expect(mcpUnmounted.status).toBe(501);

    // Mount custom MCP handler dynamically and verify delegation
    daemon.setMcpHttpHandler((_req, res) => {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ mounted: true }));
      return true;
    });

    const mcpMounted = await jsonFetch<{ mounted: boolean }>(`${daemon.daemonUrl}/mcp`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    expect(mcpMounted.status).toBe(200);
    expect(mcpMounted.data.mounted).toBe(true);

    const mcpConfig = await jsonFetch<{
      daemonUrl: string;
      mcpHttpUrl: string;
      mcpCliPath: string;
      configs: {
        antigravity: { client: string };
        claudeCode: { client: string };
        claudeDesktop: { client: string };
        cursor: { client: string };
      };
    }>(`${daemon.daemonUrl}/api/mcp/config`);
    expect(mcpConfig.status).toBe(200);
    expect(mcpConfig.data.daemonUrl).toBe(daemon.daemonUrl);
    expect(mcpConfig.data.mcpHttpUrl).toBe(daemon.mcpHttpUrl);
    expect(mcpConfig.data.configs.antigravity.client).toBe('antigravity');
    expect(mcpConfig.data.configs.claudeCode.client).toBe('claudeCode');
  });

  it('handles full external MCP reverse-control lifecycle with instant long-poll wakeup & WS broadcasts', async () => {
    const client = await connectWs(daemon.wsUrl);
    try {
      // Initial snapshot sent immediately on WS connection
      const snapshotEvent = await client.waitForEvent(
        (ev) => ev.type === 'state.snapshot',
      );
      expect(snapshotEvent.type).toBe('state.snapshot');

      // Ping -> heartbeat
      client.ws.send(JSON.stringify({ type: 'ping' }));
      const heartbeatEvent = await client.waitForEvent((ev) => ev.type === 'heartbeat');
      expect(heartbeatEvent.type).toBe('heartbeat');

      // 1. External MCP agent registers
      const regRes = await jsonFetch<{ agent: { id: string; name: string; status: string } }>(
        `${daemon.daemonUrl}/api/agents/register`,
        {
          method: 'POST',
          body: JSON.stringify({
            id: 'claude-desktop-1',
            name: 'Claude Session',
            clientType: 'claude-code',
            workingDir: workDir,
            capabilities: ['dispatch_task', 'steer', 'pause', 'resume', 'cancel'],
          }),
        },
      );
      expect(regRes.status).toBe(201);
      expect(regRes.data.agent.id).toBe('claude-desktop-1');

      await client.waitForEvent(
        (ev) => ev.type === 'agent.connected' && ev.payload.id === 'claude-desktop-1',
      );

      // 2. Start long-poll BEFORE dispatching any command (10s timeout, should wake instantaneously!)
      const pollStartedAt = Date.now();
      const pollPromise = jsonFetch<{
        commands: Array<{ id: string; type: string; status: string; taskId: string | null; payload: Record<string, unknown> }>;
      }>(`${daemon.daemonUrl}/api/agents/claude-desktop-1/poll?timeoutMs=10000`);

      // Slight delay to guarantee poll is parked in the hub
      await new Promise((resolve) => setTimeout(resolve, 60));

      // 3. Create task assigned to MCP agent with autoDispatch: true
      const createRes = await jsonFetch<{
        task: { id: string; status: string; workingDir: string | null };
        command: { id: string; type: string; status: string };
      }>(`${daemon.daemonUrl}/api/tasks`, {
        method: 'POST',
        body: JSON.stringify({
          title: 'Refactor auth middleware',
          description: 'Use strict JWT validation',
          priority: 'high',
          workingDir: workDir,
          agentTarget: { kind: 'mcp', agentId: 'claude-desktop-1' },
          autoDispatch: true,
        }),
      });
      expect(createRes.status).toBe(201);
      expect(createRes.data.task.status).toBe('in_progress');
      expect(createRes.data.command.type).toBe('dispatch_task');

      // 4. Long-poll should resolve instantaneously (< 1.5s, far below 10s timeout!)
      const pollRes = await pollPromise;
      const elapsedMs = Date.now() - pollStartedAt;
      expect(elapsedMs).toBeLessThan(1_500);
      expect(pollRes.status).toBe(200);
      expect(pollRes.data.commands).toHaveLength(1);
      expect(pollRes.data.commands[0]!.type).toBe('dispatch_task');
      expect(pollRes.data.commands[0]!.status).toBe('delivered');
      expect(pollRes.data.commands[0]!.payload.workingDir).toBe(workDir);

      // Verify WebSocket saw command.created and command.updated (delivered)
      await client.waitForEvent(
        (ev) =>
          ev.type === 'command.created' && ev.payload.id === createRes.data.command.id,
      );
      await client.waitForEvent(
        (ev) =>
          ev.type === 'command.updated' &&
          ev.payload.id === createRes.data.command.id &&
          ev.payload.status === 'delivered',
      );

      // 5. Steer the MCP task while another long-poll is active
      const steerPollPromise = jsonFetch<{
        commands: Array<{ id: string; type: string; payload: Record<string, unknown> }>;
      }>(`${daemon.daemonUrl}/api/agents/claude-desktop-1/poll?timeoutMs=10000`);
      await new Promise((resolve) => setTimeout(resolve, 40));

      const steerRes = await jsonFetch<{
        task: { id: string; progressNote: string | null };
        command: { id: string; type: string };
      }>(`${daemon.daemonUrl}/api/tasks/${createRes.data.task.id}/steer`, {
        method: 'POST',
        body: JSON.stringify({ message: 'Also add unit tests for expired tokens' }),
      });
      expect(steerRes.status).toBe(200);
      expect(steerRes.data.command.type).toBe('steer');

      const steerPollRes = await steerPollPromise;
      expect(steerPollRes.data.commands).toHaveLength(1);
      expect(steerPollRes.data.commands[0]!.type).toBe('steer');
      expect(steerPollRes.data.commands[0]!.payload.message).toBe(
        'Also add unit tests for expired tokens',
      );

      // 6. Agent reports progress + live log line
      const progressRes = await jsonFetch<{ task: { progress: number | null; progressNote: string | null } }>(
        `${daemon.daemonUrl}/api/tasks/${createRes.data.task.id}/progress`,
        {
          method: 'POST',
          body: JSON.stringify({
            progress: 65,
            progressNote: 'Writing expired token tests',
            log: 'Added test case: rejects expired JWT',
          }),
        },
      );
      expect(progressRes.status).toBe(200);
      expect(progressRes.data.task.progress).toBe(65);

      await client.waitForEvent(
        (ev) =>
          ev.type === 'run.log' &&
          ev.payload.text === 'Added test case: rejects expired JWT',
      );

      // 7. Agent acknowledges dispatch_task as completed -> automatically ties the knot!
      const ackRes = await jsonFetch<{
        command: { id: string; status: string };
        task?: { id: string; status: string; progress: number | null };
      }>(`${daemon.daemonUrl}/api/commands/${createRes.data.command.id}/ack`, {
        method: 'POST',
        body: JSON.stringify({
          status: 'acked',
          result: { status: 'completed', note: 'All JWT tests passing' },
        }),
      });
      expect(ackRes.status).toBe(200);
      expect(ackRes.data.command.status).toBe('acked');
      expect(ackRes.data.task?.status).toBe('completed');
      expect(ackRes.data.task?.progress).toBe(100);

      await client.waitForEvent(
        (ev) =>
          ev.type === 'task.updated' &&
          ev.payload.id === createRes.data.task.id &&
          ev.payload.status === 'completed',
      );

      // Verify GET /api/tasks/:id returns task + logs
      const detail = await jsonFetch<{
        task: { id: string; status: string };
        runs: unknown[];
        logs: Array<{ text: string }>;
      }>(`${daemon.daemonUrl}/api/tasks/${createRes.data.task.id}`);
      expect(detail.status).toBe(200);
      expect(detail.data.task.status).toBe('completed');
      expect(detail.data.logs.some((l) => l.text.includes('rejects expired JWT'))).toBe(
        true,
      );
    } finally {
      client.ws.close();
    }
  });

  it('reaps stale agents when heartbeat times out and supports settings/workspaces/clear-completed REST routes', async () => {
    const wsRes = await jsonFetch<{ workspace: { id: string; name: string } }>(
      `${daemon.daemonUrl}/api/workspaces`,
      {
        method: 'POST',
        body: JSON.stringify({ name: 'Alpha', path: workDir }),
      },
    );
    expect(wsRes.status).toBe(201);

    const patchSettings = await jsonFetch<{ settings: { cordOpacity: number } }>(
      `${daemon.daemonUrl}/api/settings`,
      {
        method: 'PATCH',
        body: JSON.stringify({ cordOpacity: 0.35 }),
      },
    );
    expect(patchSettings.status).toBe(200);
    expect(patchSettings.data.settings.cordOpacity).toBe(0.35);

    // Create two tasks, complete one, clear completed
    const t1 = await jsonFetch<{ task: { id: string } }>(`${daemon.daemonUrl}/api/tasks`, {
      method: 'POST',
      body: JSON.stringify({ title: 'Done task', status: 'completed' }),
    });
    const t2 = await jsonFetch<{ task: { id: string } }>(`${daemon.daemonUrl}/api/tasks`, {
      method: 'POST',
      body: JSON.stringify({ title: 'Open task' }),
    });

    const cleared = await jsonFetch<{ clearedIds: string[]; remainingCount: number }>(
      `${daemon.daemonUrl}/api/tasks/clear-completed`,
      { method: 'POST' },
    );
    expect(cleared.status).toBe(200);
    expect(cleared.data.clearedIds).toEqual([t1.data.task.id]);
    expect(cleared.data.remainingCount).toBe(1);

    // Register an agent, then force stale reap in the future
    await jsonFetch(`${daemon.daemonUrl}/api/agents/register`, {
      method: 'POST',
      body: JSON.stringify({ id: 'stale-agent', name: 'Stale Agent' }),
    });
    const reaped = daemon.reverseHub.reapStaleAgents(Date.now() + 60_000);
    expect(reaped).toEqual(['stale-agent']);
    expect(daemon.reverseHub.getAgent('stale-agent')?.status).toBe('disconnected');

    // Clean delete task & workspace
    const delTask = await jsonFetch<{ deleted: boolean }>(
      `${daemon.daemonUrl}/api/tasks/${t2.data.task.id}`,
      { method: 'DELETE' },
    );
    expect(delTask.status).toBe(200);
    expect(delTask.data.deleted).toBe(true);

    const delWs = await jsonFetch<{ deleted: boolean }>(
      `${daemon.daemonUrl}/api/workspaces/${wsRes.data.workspace.id}`,
      { method: 'DELETE' },
    );
    expect(delWs.status).toBe(200);
    expect(delWs.data.deleted).toBe(true);
  });

  it('dispatches a real local CLI task over HTTP and streams run.log over WebSocket', async () => {
    const client = await connectWs(daemon.wsUrl);
    try {
      await client.waitForEvent((ev) => ev.type === 'state.snapshot');

      const created = await jsonFetch<{
        task: { id: string };
        run: { id: string };
      }>(`${daemon.daemonUrl}/api/tasks`, {
        method: 'POST',
        body: JSON.stringify({
          title: 'HTTP shell dispatch',
          description: 'pwd && echo "LIVE_WS_LINE"',
          workingDir: workDir,
          agentTarget: { kind: 'cli', profileId: 'shell' },
          autoDispatch: true,
          executionMode: 'background',
        }),
      });
      expect(created.status).toBe(201);
      expect(created.data.run.id).toBeTruthy();

      await client.waitForEvent(
        (ev) => ev.type === 'run.log' && ev.payload.text === 'LIVE_WS_LINE',
      );
      await client.waitForEvent(
        (ev) =>
          ev.type === 'task.updated' &&
          ev.payload.id === created.data.task.id &&
          ev.payload.status === 'completed',
      );

      const logsRes = await jsonFetch<{ logs: Array<{ text: string }> }>(
        `${daemon.daemonUrl}/api/runs/${created.data.run.id}/logs`,
      );
      expect(logsRes.status).toBe(200);
      expect(logsRes.data.logs.some((l) => l.text === workDir)).toBe(true);
      expect(logsRes.data.logs.some((l) => l.text === 'LIVE_WS_LINE')).toBe(true);
    } finally {
      client.ws.close();
    }
  });

  it('supports run-level HTTP pause/resume/steer/cancel, custom profiles CRUD, and clean aborted long-poll cleanup', async () => {
    // Custom agent profile CRUD via HTTP
    const createProfile = await jsonFetch<{ profile: { id: string; detected?: boolean } }>(
      `${daemon.daemonUrl}/api/agent-profiles`,
      {
        method: 'POST',
        body: JSON.stringify({
          id: 'custom-sh',
          name: 'Custom Shell',
          command: '/bin/sh',
          argsTemplate: ['-lc', '{{prompt}}'],
        }),
      },
    );
    expect(createProfile.status).toBe(201);
    expect(createProfile.data.profile.detected).toBe(true);

    const patchProfile = await jsonFetch<{ profile: { description: string } }>(
      `${daemon.daemonUrl}/api/agent-profiles/custom-sh`,
      {
        method: 'PATCH',
        body: JSON.stringify({ description: 'Patched shell runner' }),
      },
    );
    expect(patchProfile.status).toBe(200);
    expect(patchProfile.data.profile.description).toBe('Patched shell runner');

    // Auto-dispatch with invalid workingDir fails cleanly and does not leak orphan tasks
    const badDispatch = await jsonFetch<{ error: string; code: string }>(
      `${daemon.daemonUrl}/api/tasks`,
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Bad dir',
          workingDir: path.join(tmpDir, 'nonexistent-folder'),
          agentTarget: { kind: 'cli', profileId: 'custom-sh' },
          autoDispatch: true,
        }),
      },
    );
    expect(badDispatch.status).toBe(400);
    expect(badDispatch.data.code).toBe('INVALID_WORKDIR');
    const tasksAfterBad = await jsonFetch<{ tasks: unknown[] }>(
      `${daemon.daemonUrl}/api/tasks`,
    );
    expect(tasksAfterBad.data.tasks).toHaveLength(0);

    // Run-level HTTP controls (pause, steer, resume, cancel)
    const runTask = await jsonFetch<{
      task: { id: string };
      run: { id: string };
    }>(`${daemon.daemonUrl}/api/tasks`, {
      method: 'POST',
      body: JSON.stringify({
        title: 'Run HTTP control test',
        description: 'echo "GO"; sleep 30',
        workingDir: workDir,
        agentTarget: { kind: 'cli', profileId: 'custom-sh' },
        autoDispatch: true,
        executionMode: 'background',
      }),
    });
    expect(runTask.status).toBe(201);
    const runId = runTask.data.run.id;

    const pauseRes = await jsonFetch<{ run: { status: string } }>(
      `${daemon.daemonUrl}/api/runs/${runId}/pause`,
      { method: 'POST' },
    );
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.data.run.status).toBe('paused');

    const resumeRes = await jsonFetch<{ run: { status: string } }>(
      `${daemon.daemonUrl}/api/runs/${runId}/resume`,
      { method: 'POST' },
    );
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.data.run.status).toBe('running');

    const cancelRes = await jsonFetch<{ run: { status: string } }>(
      `${daemon.daemonUrl}/api/runs/${runId}/cancel`,
      { method: 'POST' },
    );
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.data.run.status).toBe('cancelled');

    const delProfile = await jsonFetch<{ deleted: boolean }>(
      `${daemon.daemonUrl}/api/agent-profiles/custom-sh`,
      { method: 'DELETE' },
    );
    expect(delProfile.status).toBe(200);
    expect(delProfile.data.deleted).toBe(true);

    // Aborted long-poll cleans up without hanging
    await jsonFetch(`${daemon.daemonUrl}/api/agents/register`, {
      method: 'POST',
      body: JSON.stringify({ id: 'abort-agent', name: 'Abort Test Agent' }),
    });
    const ac = new AbortController();
    const abortedPoll = fetch(
      `${daemon.daemonUrl}/api/agents/abort-agent/poll?timeoutMs=30000`,
      { signal: ac.signal },
    ).catch((err) => err as Error);
    await new Promise((resolve) => setTimeout(resolve, 40));
    ac.abort();
    const err = await abortedPoll;
    expect(err).toBeInstanceOf(Error);

    // Verify mounted MCP handler close() hook is called on shutdown
    let handlerClosed = false;
    const mockMcpHandler = Object.assign(
      () => false,
      {
        close: () => {
          handlerClosed = true;
        },
      },
    );
    daemon.setMcpHttpHandler(mockMcpHandler);
    await daemon.close();
    expect(handlerClosed).toBe(true);
  });

  it('blocks cross-origin CSRF on REST/MCP and cross-origin WS hijacking with 403, and omits ACAO:* when no Origin header is sent', async () => {
    // 1. Disallowed cross-origin REST POST (even with text/plain, no preflight) -> 403
    const evilPost = await fetch(`${daemon.daemonUrl}/api/tasks`, {
      method: 'POST',
      headers: {
        Origin: 'https://evil.example.com',
        'Content-Type': 'text/plain',
      },
      body: JSON.stringify({ title: 'CSRF attack' }),
    });
    expect(evilPost.status).toBe(403);
    expect(evilPost.headers.get('access-control-allow-origin')).toBeNull();

    // Verify task was NOT created
    const tasksRes = await jsonFetch<{ tasks: unknown[] }>(`${daemon.daemonUrl}/api/tasks`);
    expect(tasksRes.data.tasks).toHaveLength(0);
    // No Origin header -> omit Access-Control-Allow-Origin (no wildcard *)
    expect(tasksRes.headers.get('access-control-allow-origin')).toBeNull();

    // 2. Disallowed cross-origin OPTIONS preflight & /mcp -> 403
    const evilOptions = await fetch(`${daemon.daemonUrl}/api/tasks`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(evilOptions.status).toBe(403);
    expect(evilOptions.headers.get('access-control-allow-origin')).toBeNull();

    let mcpCalled = false;
    daemon.setMcpHttpHandler(() => {
      mcpCalled = true;
      return true;
    });
    const evilMcp = await fetch(`${daemon.daemonUrl}/mcp`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example.com', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(evilMcp.status).toBe(403);
    expect(mcpCalled).toBe(false);

    // 3. Disallowed cross-origin WebSocket upgrade -> 403 rejected before snapshot
    const wsRejectStatus = await new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(daemon.wsUrl, {
        headers: { Origin: 'https://evil.example.com' },
      });
      ws.once('unexpected-response', (_req, res) => {
        resolve(res.statusCode ?? 0);
      });
      ws.once('open', () => {
        ws.close();
        reject(new Error('Expected cross-origin WebSocket connection to be rejected'));
      });
      ws.once('error', () => {
        // Ignore error after unexpected-response
      });
    });
    expect(wsRejectStatus).toBe(403);
  });

  it('keeps actively long-polling agents alive across heartbeatTimeoutMs and releases busy MCP agents on tie_knot or task delete', async () => {
    // Dedicated short-timeout daemon mirroring prod (poll > heartbeatTimeoutMs)
    const shortDaemon = await startKnottyDaemon({
      host: '127.0.0.1',
      port: 0,
      statePath: path.join(tmpDir, 'short-state.json'),
      defaultWorkingDir: workDir,
      heartbeatTimeoutMs: 250,
      reaperIntervalMs: 80,
    });

    try {
      await jsonFetch(`${shortDaemon.daemonUrl}/api/agents/register`, {
        method: 'POST',
        body: JSON.stringify({ id: 'poll-keeper', name: 'Long Poll Agent' }),
      });

      // Poll for 650ms (well over 250ms heartbeat timeout) — must NOT be reaped!
      const pollPromise = jsonFetch<{ commands: Array<{ type: string }> }>(
        `${shortDaemon.daemonUrl}/api/agents/poll-keeper/poll?timeoutMs=650`,
      );

      // Wait past heartbeatTimeoutMs + multiple reaper ticks while poll is open
      await new Promise((resolve) => setTimeout(resolve, 420));
      expect(shortDaemon.reverseHub.getAgent('poll-keeper')?.status).toBe('idle');

      // Enqueue command while still alive -> should wake poll immediately
      const created = await jsonFetch<{ task: { id: string } }>(
        `${shortDaemon.daemonUrl}/api/tasks`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: 'Task to tie externally',
            agentTarget: { kind: 'mcp', agentId: 'poll-keeper' },
            autoDispatch: true,
          }),
        },
      );
      expect(created.status).toBe(201);
      const pollRes = await pollPromise;
      expect(pollRes.data.commands).toHaveLength(1);
      expect(pollRes.data.commands[0]!.type).toBe('dispatch_task');
      expect(shortDaemon.reverseHub.getAgent('poll-keeper')?.status).toBe('busy');
      expect(shortDaemon.reverseHub.getAgent('poll-keeper')?.currentTaskId).toBe(
        created.data.task.id,
      );

      // Complete task via PATCH (simulating tie_knot or desktop checkbox) -> agent becomes idle!
      await jsonFetch(`${shortDaemon.daemonUrl}/api/tasks/${created.data.task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'completed' }),
      });
      expect(shortDaemon.reverseHub.getAgent('poll-keeper')?.status).toBe('idle');
      expect(shortDaemon.reverseHub.getAgent('poll-keeper')?.currentTaskId).toBeNull();

      // Dispatch another task and DELETE it -> agent also becomes idle!
      const created2 = await jsonFetch<{ task: { id: string } }>(
        `${shortDaemon.daemonUrl}/api/tasks`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: 'Task to delete',
            agentTarget: { kind: 'mcp', agentId: 'poll-keeper' },
            autoDispatch: true,
          }),
        },
      );
      expect(shortDaemon.reverseHub.getAgent('poll-keeper')?.status).toBe('busy');

      await jsonFetch(`${shortDaemon.daemonUrl}/api/tasks/${created2.data.task.id}`, {
        method: 'DELETE',
      });
      expect(shortDaemon.reverseHub.getAgent('poll-keeper')?.status).toBe('idle');
      expect(shortDaemon.reverseHub.getAgent('poll-keeper')?.currentTaskId).toBeNull();
    } finally {
      await shortDaemon.close();
    }
  });

  it('dynamically resolves virtual Antigravity Desktop MCP target (mcp-client:antigravity) when online and returns 409 ANTIGRAVITY_DESKTOP_OFFLINE when offline', async () => {
    const secondDir = path.join(tmpDir, 'workspace-two');
    fs.mkdirSync(secondDir, { recursive: true });

    // 1. Create a pending task bound to virtual Antigravity Desktop MCP target
    const createRes = await jsonFetch<{
      task: {
        id: string;
        status: string;
        agentTarget: { kind: string; agentId?: string };
      };
    }>(`${daemon.daemonUrl}/api/tasks`, {
      method: 'POST',
      body: JSON.stringify({
        title: 'Build feature in Antigravity Desktop',
        workingDir: workDir,
        agentTarget: { kind: 'mcp', agentId: 'mcp-client:antigravity' },
      }),
    });
    expect(createRes.status).toBe(201);
    const taskId = createRes.data.task.id;

    // 2. Dispatch while NO Antigravity MCP agent is online -> 409 ANTIGRAVITY_DESKTOP_OFFLINE, task stays pending intact!
    const offlineDispatch = await jsonFetch<{ error: string; code: string }>(
      `${daemon.daemonUrl}/api/tasks/${taskId}/dispatch`,
      { method: 'POST', body: JSON.stringify({}) },
    );
    expect(offlineDispatch.status).toBe(409);
    expect(offlineDispatch.data.code).toBe('ANTIGRAVITY_DESKTOP_OFFLINE');
    expect(offlineDispatch.data.error).toContain('/knotty');

    const taskAfterOffline = await jsonFetch<{
      task: { status: string; agentTarget: { kind: string; agentId?: string } };
    }>(`${daemon.daemonUrl}/api/tasks/${taskId}`);
    expect(taskAfterOffline.status).toBe(200);
    expect(taskAfterOffline.data.task.status).toBe('pending');
    expect(taskAfterOffline.data.task.agentTarget).toEqual({
      kind: 'mcp',
      agentId: 'mcp-client:antigravity',
    });

    // 3. Register two Antigravity sessions (one in another dir, one matching workDir & idle) plus a non-Antigravity agent
    await jsonFetch(`${daemon.daemonUrl}/api/agents/register`, {
      method: 'POST',
      body: JSON.stringify({
        id: 'cursor-1',
        name: 'Cursor Session',
        clientType: 'cursor',
        workingDir: workDir,
      }),
    });
    await jsonFetch(`${daemon.daemonUrl}/api/agents/register`, {
      method: 'POST',
      body: JSON.stringify({
        id: 'agy-other-dir',
        name: 'Antigravity Other',
        clientType: 'antigravity',
        workingDir: secondDir,
      }),
    });
    await jsonFetch(`${daemon.daemonUrl}/api/agents/register`, {
      method: 'POST',
      body: JSON.stringify({
        id: 'agy-matching-dir',
        name: 'Antigravity Desktop',
        clientType: 'antigravity',
        workingDir: workDir,
      }),
    });

    // Start long-poll on the matching Antigravity session before dispatching
    const pollStartedAt = Date.now();
    const pollPromise = jsonFetch<{
      commands: Array<{ id: string; agentId: string; type: string; taskId: string | null }>;
    }>(`${daemon.daemonUrl}/api/agents/agy-matching-dir/poll?timeoutMs=10000`);
    await new Promise((resolve) => setTimeout(resolve, 50));

    // 4. Dispatch now succeeds and binds dynamically to agy-matching-dir!
    const onlineDispatch = await jsonFetch<{
      task: {
        id: string;
        status: string;
        agentTarget: { kind: string; agentId?: string };
      };
      command: { id: string; agentId: string; type: string };
    }>(`${daemon.daemonUrl}/api/tasks/${taskId}/dispatch`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    expect(onlineDispatch.status).toBe(200);
    expect(onlineDispatch.data.task.status).toBe('in_progress');
    expect(onlineDispatch.data.task.agentTarget).toEqual({
      kind: 'mcp',
      agentId: 'mcp-client:antigravity',
    });
    expect(onlineDispatch.data.command.agentId).toBe('agy-matching-dir');
    expect(onlineDispatch.data.command.type).toBe('dispatch_task');

    // Long-poll wakes immediately with the dispatch command
    const pollRes = await pollPromise;
    expect(Date.now() - pollStartedAt).toBeLessThan(1_500);
    expect(pollRes.data.commands).toHaveLength(1);
    expect(pollRes.data.commands[0]!.agentId).toBe('agy-matching-dir');
    expect(pollRes.data.commands[0]!.taskId).toBe(taskId);

    // 5. Steer, pause, resume, and cancel also route dynamically to agy-matching-dir
    const steerRes = await jsonFetch<{ command: { agentId: string; type: string } }>(
      `${daemon.daemonUrl}/api/tasks/${taskId}/steer`,
      { method: 'POST', body: JSON.stringify({ message: 'Keep changes minimal' }) },
    );
    expect(steerRes.status).toBe(200);
    expect(steerRes.data.command.agentId).toBe('agy-matching-dir');
    expect(steerRes.data.command.type).toBe('steer');

    const pauseRes = await jsonFetch<{ command: { agentId: string; type: string } }>(
      `${daemon.daemonUrl}/api/tasks/${taskId}/pause`,
      { method: 'POST' },
    );
    expect(pauseRes.status).toBe(200);
    expect(pauseRes.data.command.agentId).toBe('agy-matching-dir');

    const resumeRes = await jsonFetch<{ command: { agentId: string; type: string } }>(
      `${daemon.daemonUrl}/api/tasks/${taskId}/resume`,
      { method: 'POST' },
    );
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.data.command.agentId).toBe('agy-matching-dir');

    const cancelRes = await jsonFetch<{
      task: { status: string };
      command?: { agentId: string; type: string };
    }>(`${daemon.daemonUrl}/api/tasks/${taskId}/cancel`, { method: 'POST' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.data.task.status).toBe('pending');
    expect(cancelRes.data.command?.agentId).toBe('agy-matching-dir');
  });

  it('routes CLI dispatch via executionMode (tmux vs background) and supports POST /api/tasks/:id/focus for live/finished tmux windows and Antigravity Desktop', async () => {
    // 1. Background override dispatches via AgentRunner (no tmux window)
    const bgTask = await jsonFetch<{
      task: { id: string };
      run: { id: string; tmuxSession?: string | null; tmuxWindowId?: string | null };
    }>(`${daemon.daemonUrl}/api/tasks`, {
      method: 'POST',
      body: JSON.stringify({
        title: 'Background shell run',
        description: 'echo BG_OK',
        workingDir: workDir,
        agentTarget: { kind: 'cli', profileId: 'shell' },
        autoDispatch: true,
        executionMode: 'background',
      }),
    });
    expect(bgTask.status).toBe(201);
    expect(bgTask.data.run.tmuxSession).toBeNull();
    expect(bgTask.data.run.tmuxWindowId).toBeNull();

    // Focus on a background task without a tmux window returns 409
    const bgFocus = await jsonFetch<{ code: string }>(
      `${daemon.daemonUrl}/api/tasks/${bgTask.data.task.id}/focus`,
      { method: 'POST' },
    );
    expect(bgFocus.status).toBe(409);
    expect(bgFocus.data.code).toBe('NO_FOCUSABLE_WINDOW');

    // 2. Default executionMode ('tmux') dispatches via TmuxRunner when tmux is available
    if (daemon.tmuxRunner.isAvailable) {
      const client = await connectWs(daemon.wsUrl);
      try {
        await client.waitForEvent((ev) => ev.type === 'state.snapshot');

        const tmuxTask = await jsonFetch<{
          task: { id: string };
          run: {
            id: string;
            tmuxSession?: string | null;
            tmuxWindowId?: string | null;
            tmuxPaneId?: string | null;
          };
        }>(`${daemon.daemonUrl}/api/tasks`, {
          method: 'POST',
          body: JSON.stringify({
            title: 'Tmux HTTP focus check',
            description: 'echo TMUX_HTTP_DONE',
            workingDir: workDir,
            agentTarget: { kind: 'cli', profileId: 'shell' },
            autoDispatch: true,
          }),
        });
        expect(tmuxTask.status).toBe(201);
        expect(tmuxTask.data.run.tmuxSession).toBe(daemon.tmuxRunner.sessionName);
        expect(tmuxTask.data.run.tmuxWindowId).toMatch(/^@\d+$/);

        // Wait until shell output streams over WS (task stays in_progress — decoupled from shell!)
        await client.waitForEvent(
          (ev) =>
            ev.type === 'run.log' &&
            ev.payload.taskId === tmuxTask.data.task.id &&
            ev.payload.text.includes('TMUX_HTTP_DONE'),
        );

        // Manually tie knot (complete task) -> tmux window stays ALIVE and focusable!
        const tieRes = await jsonFetch<{ task: { status: string } }>(
          `${daemon.daemonUrl}/api/tasks/${tmuxTask.data.task.id}`,
          {
            method: 'PATCH',
            body: JSON.stringify({ status: 'completed' }),
          },
        );
        expect(tieRes.status).toBe(200);
        expect(tieRes.data.task.status).toBe('completed');

        // Even AFTER completion, POST /api/tasks/:id/focus still jumps into the live tmux window!
        const focusCompleted = await jsonFetch<{
          focused: boolean;
          mechanism: string;
          session?: string | null;
          windowId?: string | null;
          message: string;
        }>(`${daemon.daemonUrl}/api/tasks/${tmuxTask.data.task.id}/focus`, {
          method: 'POST',
        });
        expect(focusCompleted.status).toBe(200);
        expect(focusCompleted.data.focused).toBe(true);
        expect(focusCompleted.data.mechanism).toBe('iterm2');
        expect(focusCompleted.data.session).toBe(daemon.tmuxRunner.sessionName);
        expect(focusCompleted.data.windowId).toBe(tmuxTask.data.run.tmuxWindowId);
        expect(focusCalls).toHaveLength(1);
      } finally {
        client.ws.close();
      }
    }

    // 3. Antigravity Desktop MCP task focuses Antigravity.app
    const agyTask = await jsonFetch<{ task: { id: string } }>(
      `${daemon.daemonUrl}/api/tasks`,
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Antigravity focus task',
          agentTarget: { kind: 'mcp', agentId: 'mcp-client:antigravity' },
        }),
      },
    );
    const agyFocus = await jsonFetch<{ focused: boolean; mechanism: string }>(
      `${daemon.daemonUrl}/api/tasks/${agyTask.data.task.id}/focus`,
      { method: 'POST' },
    );
    expect(agyFocus.status).toBe(200);
    expect(agyFocus.data.focused).toBe(true);
    expect(agyFocus.data.mechanism).toBe('antigravity');
    expect(openedApps).toEqual(['Antigravity']);
  });

  it('serves GET /api/agent-capabilities, updates panelWidthMode, and forwards agentOptions + workflow-prefixed prompt to MCP agents', async () => {
    // 1. GET /api/agent-capabilities
    const capsRes = await jsonFetch<{
      capabilities: Record<
        string,
        {
          targetId: string;
          models: Array<{ value: string; label: string }>;
          workflows: Array<{ value: string; label: string }>;
          modes: Array<{ value: string; label: string }>;
        }
      >;
      updatedAt: string;
    }>(`${daemon.daemonUrl}/api/agent-capabilities`);
    expect(capsRes.status).toBe(200);
    expect(typeof capsRes.data.updatedAt).toBe('string');
    expect(capsRes.data.capabilities.antigravity?.targetId).toBe('antigravity');
    expect(capsRes.data.capabilities.codex?.targetId).toBe('codex');
    expect(capsRes.data.capabilities.claude?.targetId).toBe('claude');
    expect(capsRes.data.capabilities.gemini?.targetId).toBe('gemini');
    expect(capsRes.data.capabilities['mcp-client:antigravity']?.targetId).toBe(
      'mcp-client:antigravity',
    );
    expect(capsRes.data.capabilities.codex?.workflows.some((w) => w.value === '/goal')).toBe(true);
    expect(
      capsRes.data.capabilities.antigravity?.workflows.some((w) => w.value === '/swarm'),
    ).toBe(true);

    // 2. Default panelWidthMode is 'wide' and can be updated to 'compact'
    const settingsGet = await jsonFetch<{ settings: { panelWidthMode: string } }>(
      `${daemon.daemonUrl}/api/settings`,
    );
    expect(settingsGet.data.settings.panelWidthMode).toBe('wide');

    const settingsPatch = await jsonFetch<{ settings: { panelWidthMode: string } }>(
      `${daemon.daemonUrl}/api/settings`,
      { method: 'PATCH', body: JSON.stringify({ panelWidthMode: 'compact' }) },
    );
    expect(settingsPatch.status).toBe(200);
    expect(settingsPatch.data.settings.panelWidthMode).toBe('compact');

    // 3. MCP dispatch includes agentOptions & workflow-prefixed prompt, and dispatch override persists on task
    await jsonFetch(`${daemon.daemonUrl}/api/agents/register`, {
      method: 'POST',
      body: JSON.stringify({
        id: 'agy-desktop-opts',
        name: 'Antigravity Desktop',
        clientType: 'antigravity',
        workingDir: workDir,
      }),
    });

    const createRes = await jsonFetch<{
      task: { id: string; agentOptions: { model?: string | null; workflow?: string | null } | null };
    }>(`${daemon.daemonUrl}/api/tasks`, {
      method: 'POST',
      body: JSON.stringify({
        title: 'Ship agent options',
        description: 'Wire per-task launch options end-to-end',
        workingDir: workDir,
        agentTarget: { kind: 'mcp', agentId: 'mcp-client:antigravity' },
        agentOptions: {
          model: 'gemini-2.5-flash-high',
          workflow: '/plan',
        },
      }),
    });
    expect(createRes.status).toBe(201);
    expect(createRes.data.task.agentOptions?.model).toBe('gemini-2.5-flash-high');

    const dispatchRes = await jsonFetch<{
      task: {
        id: string;
        agentOptions: { model?: string | null; effort?: string | null; workflow?: string | null } | null;
      };
      command: {
        id: string;
        payload: {
          prompt: string;
          resolvedModel?: string | null;
          agentOptions: { model?: string | null; effort?: string | null; workflow?: string | null } | null;
        };
      };
    }>(`${daemon.daemonUrl}/api/tasks/${createRes.data.task.id}/dispatch`, {
      method: 'POST',
      body: JSON.stringify({
        agentOptions: {
          model: 'gemini-2.5-pro',
          effort: 'xhigh',
          workflow: '/swarm',
        },
      }),
    });
    expect(dispatchRes.status).toBe(200);
    expect(dispatchRes.data.task.agentOptions).toEqual({
      model: 'gemini-2.5-pro',
      effort: 'xhigh',
      workflow: '/swarm',
    });
    expect(dispatchRes.data.command.payload.agentOptions).toEqual({
      model: 'gemini-2.5-pro',
      effort: 'xhigh',
      workflow: '/swarm',
    });
    expect(dispatchRes.data.command.payload.resolvedModel).toBe('gemini-2.5-pro-xhigh');
    expect(dispatchRes.data.command.payload.prompt).toBe(
      '/swarm Ship agent options\n\nWire per-task launch options end-to-end',
    );
  });
});
