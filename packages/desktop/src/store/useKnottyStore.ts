import {
  DEFAULT_DAEMON_URL,
  DEFAULT_DAEMON_WS_URL,
  isAntigravityAgent,
  isAntigravityDesktopMcpTarget,
  type AgentCapabilitySpec,
  type AgentLogEntry,
  type AgentTarget,
  type AppearanceSettings,
  type AppStateSnapshot,
  type ControlCommandType,
  type CreateAgentProfileInput,
  type CreateTaskInput,
  type CreateWorkspacePresetInput,
  type DispatchTaskInput,
  type ExecutionMode,
  type ExternalAgentSession,
  type ImportExternalSessionInput,
  type McpClientConfigs,
  type Task,
  type TaskFocusResponse,
  type TaskScreenResponse,
  type UpdateAppearanceSettingsInput,
  type UpdateTaskInput,
  type UpdateWorkspacePresetInput,
  type WebSocketServerEvent,
} from '@knotty/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KnottyApiClient, KnottySocket } from '../services/api';
import {
  createDemoExternalSessions,
  createDemoLogs,
  createDemoSnapshot,
  createFallbackAgentCapabilities,
  createFallbackMcpConfigs,
} from '../services/demoData';
import { getKnottyBridge } from '../types/bridge';
import { resolveDefaultAgentTarget } from '../utils/cord';

export type ConnectionMode = 'connecting' | 'live' | 'demo';

export interface KnottyStoreState {
  snapshot: AppStateSnapshot;
  logsByTaskId: Record<string, AgentLogEntry[]>;
  connectionMode: ConnectionMode;
  mcpConfigs: McpClientConfigs;
  lastError: string | null;
}

export function applyServerEvent(
  prev: AppStateSnapshot,
  event: WebSocketServerEvent,
): AppStateSnapshot {
  switch (event.type) {
    case 'state.snapshot':
      return event.payload;
    case 'task.created': {
      const exists = prev.tasks.some((t) => t.id === event.payload.id);
      return {
        ...prev,
        tasks: exists
          ? prev.tasks.map((t) => (t.id === event.payload.id ? event.payload : t))
          : [...prev.tasks, event.payload],
      };
    }
    case 'task.updated':
      return {
        ...prev,
        tasks: prev.tasks.map((t) => (t.id === event.payload.id ? event.payload : t)),
      };
    case 'task.deleted':
      return {
        ...prev,
        tasks: prev.tasks.filter((t) => t.id !== event.payload.id),
      };
    case 'tasks.reordered': {
      const orderMap = new Map(event.payload.taskIds.map((id, idx) => [id, idx]));
      return {
        ...prev,
        tasks: prev.tasks.map((t) =>
          orderMap.has(t.id) ? { ...t, order: orderMap.get(t.id)! } : t,
        ),
      };
    }
    case 'workspace.created': {
      const exists = prev.workspaces.some((w) => w.id === event.payload.id);
      return {
        ...prev,
        workspaces: exists
          ? prev.workspaces.map((w) => (w.id === event.payload.id ? event.payload : w))
          : [...prev.workspaces, event.payload],
      };
    }
    case 'workspace.updated':
      return {
        ...prev,
        workspaces: prev.workspaces.map((w) =>
          w.id === event.payload.id ? event.payload : w,
        ),
      };
    case 'workspace.deleted':
      return {
        ...prev,
        workspaces: prev.workspaces.filter((w) => w.id !== event.payload.id),
      };
    case 'settings.updated':
      return {
        ...prev,
        settings: event.payload,
      };
    case 'agent_profiles.updated':
      return {
        ...prev,
        agentProfiles: event.payload,
      };
    case 'run.started':
    case 'run.updated': {
      const exists = prev.runs.some((r) => r.id === event.payload.id);
      return {
        ...prev,
        runs: exists
          ? prev.runs.map((r) => (r.id === event.payload.id ? event.payload : r))
          : [event.payload, ...prev.runs].slice(0, 60),
      };
    }
    case 'agent.connected':
    case 'agent.updated': {
      const exists = prev.connectedAgents.some((a) => a.id === event.payload.id);
      return {
        ...prev,
        connectedAgents: exists
          ? prev.connectedAgents.map((a) =>
              a.id === event.payload.id ? event.payload : a,
            )
          : [...prev.connectedAgents, event.payload],
      };
    }
    case 'agent.disconnected':
      return {
        ...prev,
        connectedAgents: prev.connectedAgents.map((a) =>
          a.id === event.payload.id ? { ...a, status: 'disconnected' } : a,
        ),
      };
    case 'command.created':
    case 'command.updated': {
      const exists = prev.commands.some((c) => c.id === event.payload.id);
      return {
        ...prev,
        commands: exists
          ? prev.commands.map((c) => (c.id === event.payload.id ? event.payload : c))
          : [event.payload, ...prev.commands].slice(0, 60),
      };
    }
    default:
      return prev;
  }
}

function makeLocalId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function useKnottyStore() {
  const [daemonUrl, setDaemonUrl] = useState(DEFAULT_DAEMON_URL);
  const [wsUrl, setWsUrl] = useState(DEFAULT_DAEMON_WS_URL);
  const [repoRoot, setRepoRoot] = useState('/Users/demo/workspace/Knotty');

  const [snapshot, setSnapshot] = useState<AppStateSnapshot>(() => createDemoSnapshot());
  const [logsByTaskId, setLogsByTaskId] = useState<Record<string, AgentLogEntry[]>>(() =>
    createDemoLogs(),
  );
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('connecting');
  const [mcpConfigs, setMcpConfigs] = useState<McpClientConfigs>(() =>
    createFallbackMcpConfigs(DEFAULT_DAEMON_URL),
  );
  const [agentCapabilities, setAgentCapabilities] = useState<Record<string, AgentCapabilitySpec>>(
    () => createFallbackAgentCapabilities(),
  );
  const [tmuxAvailable, setTmuxAvailable] = useState(false);
  const [tmuxSessionName, setTmuxSessionName] = useState('knotty');
  const [externalSessions, setExternalSessions] = useState<ExternalAgentSession[]>([]);
  const [isLoadingExternalSessions, setIsLoadingExternalSessions] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

  const api = useMemo(() => new KnottyApiClient(daemonUrl, wsUrl), [daemonUrl, wsUrl]);
  const modeRef = useRef<ConnectionMode>(connectionMode);
  modeRef.current = connectionMode;
  const snapshotRef = useRef<AppStateSnapshot>(snapshot);
  snapshotRef.current = snapshot;

  const settingsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSettingsRef = useRef<UpdateAppearanceSettingsInput>({});

  // Resolve daemon URLs from Electron bridge if available
  useEffect(() => {
    const bridge = getKnottyBridge();
    if (!bridge) return;
    void bridge
      .getEnv()
      .then((env) => {
        if (env.daemonUrl) setDaemonUrl(env.daemonUrl);
        if (env.wsUrl) setWsUrl(env.wsUrl);
        if (env.repoRoot) {
          setRepoRoot(env.repoRoot);
          setMcpConfigs(createFallbackMcpConfigs(env.daemonUrl, env.repoRoot));
        }
      })
      .catch(() => {});
  }, []);

  const appendLogEntry = useCallback((entry: AgentLogEntry) => {
    setLogsByTaskId((prev) => {
      const existing = prev[entry.taskId] ?? [];
      if (existing.some((e) => e.id === entry.id)) return prev;
      return {
        ...prev,
        [entry.taskId]: [...existing, entry].slice(-300),
      };
    });
  }, []);

  // Connect to live daemon via REST + WebSocket; fall back gracefully to interactive Demo mode
  useEffect(() => {
    let cancelled = false;

    const loadInitial = async () => {
      try {
        const state = await api.getState();
        if (cancelled) return;
        setSnapshot(state);
        setLogsByTaskId({});
        setConnectionMode('live');
        setLastError(null);

        // Fetch health (tmux availability) & MCP config snippets from live daemon
        api
          .getHealth()
          .then((health) => {
            if (cancelled) return;
            setTmuxAvailable(Boolean(health.tmuxAvailable));
            if (health.tmuxSession) setTmuxSessionName(health.tmuxSession);
          })
          .catch(() => {});
        api
          .getMcpConfig()
          .then((res) => {
            if (!cancelled && res.configs) setMcpConfigs(res.configs);
          })
          .catch(() => {});
        api
          .getAgentCapabilities()
          .then((res) => {
            if (!cancelled && res.capabilities && Object.keys(res.capabilities).length > 0) {
              setAgentCapabilities(res.capabilities);
            }
          })
          .catch(() => {});
      } catch {
        if (cancelled) return;
        setConnectionMode('demo');
      }
    };

    void loadInitial();

    const socket = new KnottySocket(
      wsUrl,
      (event) => {
        if (cancelled) return;
        if (event.type === 'run.log') {
          appendLogEntry(event.payload);
          return;
        }
        if (event.type === 'state.snapshot') {
          if (modeRef.current !== 'live') {
            setLogsByTaskId({});
          }
          setConnectionMode('live');
          setLastError(null);
          api
            .getHealth()
            .then((health) => {
              if (cancelled) return;
              setTmuxAvailable(Boolean(health.tmuxAvailable));
              if (health.tmuxSession) setTmuxSessionName(health.tmuxSession);
            })
            .catch(() => {});
          api
            .getMcpConfig()
            .then((res) => {
              if (!cancelled && res.configs) setMcpConfigs(res.configs);
            })
            .catch(() => {});
          api
            .getAgentCapabilities()
            .then((res) => {
              if (!cancelled && res.capabilities && Object.keys(res.capabilities).length > 0) {
                setAgentCapabilities(res.capabilities);
              }
            })
            .catch(() => {});
        }
        setSnapshot((prev) => applyServerEvent(prev, event));
      },
      (connected) => {
        if (cancelled) return;
        if (connected) {
          setConnectionMode('live');
        } else if (modeRef.current === 'live') {
          setConnectionMode('connecting');
        }
      },
    );
    socket.connect();

    return () => {
      cancelled = true;
      socket.dispose();
    };
  }, [api, wsUrl, appendLogEntry]);

  // Helper to update settings with immediate UI responsiveness & debounced daemon PATCH
  const updateSettings = useCallback(
    (patch: UpdateAppearanceSettingsInput, immediate = false) => {
      setSnapshot((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...patch } as AppearanceSettings,
      }));

      if (modeRef.current !== 'live') return;

      pendingSettingsRef.current = { ...pendingSettingsRef.current, ...patch };
      if (settingsTimerRef.current) {
        clearTimeout(settingsTimerRef.current);
        settingsTimerRef.current = null;
      }

      const flush = () => {
        const body = pendingSettingsRef.current;
        pendingSettingsRef.current = {};
        void api.updateSettings(body).catch((err) => {
          setLastError(err instanceof Error ? err.message : String(err));
        });
      };

      if (immediate) {
        flush();
      } else {
        settingsTimerRef.current = setTimeout(flush, 120);
      }
    },
    [api],
  );

  const createTask = useCallback(
    async (
      input: CreateTaskInput & { autoDispatch?: boolean; executionMode?: ExecutionMode },
    ): Promise<Task | null> => {
      setLastError(null);
      if (modeRef.current === 'live') {
        try {
          const res = await api.createTask(input);
          setSnapshot((prev) => {
            const exists = prev.tasks.some((t) => t.id === res.task.id);
            return {
              ...prev,
              tasks: exists
                ? prev.tasks.map((t) => (t.id === res.task.id ? res.task : t))
                : [...prev.tasks, res.task],
              runs: res.run
                ? [res.run, ...prev.runs.filter((r) => r.id !== res.run!.id)]
                : prev.runs,
              commands: res.command
                ? [res.command, ...prev.commands.filter((c) => c.id !== res.command!.id)]
                : prev.commands,
            };
          });
          return res.task;
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
          return null;
        }
      }

      // Interactive offline demo mode
      const nowIso = new Date().toISOString();
      const target: AgentTarget = input.agentTarget ?? { kind: 'none' };
      const shouldDispatch = Boolean(input.autoDispatch && target.kind !== 'none');
      const runId = shouldDispatch ? makeLocalId('demo-run') : null;
      const newTask: Task = {
        id: makeLocalId('demo-task'),
        title: input.title.trim(),
        description: input.description ?? '',
        status: shouldDispatch ? 'in_progress' : (input.status ?? 'pending'),
        priority: input.priority ?? 'normal',
        workingDir: input.workingDir ?? null,
        agentTarget: target,
        agentOptions: input.agentOptions ?? null,
        resumeSessionId: input.resumeSessionId ?? null,
        sessionProfileId: input.sessionProfileId ?? null,
        sessionBoundAt: input.sessionBoundAt ?? null,
        initialPromptDispatched: input.initialPromptDispatched ?? shouldDispatch,
        agentActivity: input.agentActivity ?? (shouldDispatch ? 'working' : 'idle'),
        agentActivityDetail: input.agentActivityDetail ?? null,
        agentActivityUpdatedAt: input.agentActivityUpdatedAt ?? (shouldDispatch ? nowIso : null),
        progressMilestones: input.progressMilestones ?? [],
        progress: shouldDispatch ? 12 : (input.progress ?? null),
        progressNote: shouldDispatch ? 'Demo agent dispatched...' : null,
        activeRunId: runId,
        order: snapshot.tasks.length,
        createdAt: nowIso,
        updatedAt: nowIso,
        completedAt: null,
      };
      const useDemoTmux =
        shouldDispatch &&
        target.kind === 'cli' &&
        (input.executionMode ?? snapshotRef.current.settings.executionMode) === 'tmux';
      const demoWinNum = Math.floor(2 + Math.random() * 8);
      setSnapshot((prev) => ({
        ...prev,
        tasks: [...prev.tasks, newTask],
        runs:
          shouldDispatch && runId
            ? [
                {
                  id: runId,
                  taskId: newTask.id,
                  targetKind: target.kind === 'mcp' ? 'mcp' : 'cli',
                  targetId:
                    target.kind === 'cli'
                      ? target.profileId
                      : target.kind === 'mcp'
                        ? target.agentId
                        : 'shell',
                  workingDir: newTask.workingDir,
                  pid: Math.floor(20000 + Math.random() * 50000),
                  status: 'running',
                  startedAt: nowIso,
                  endedAt: null,
                  exitCode: null,
                  error: null,
                  tmuxSession: useDemoTmux ? tmuxSessionName : null,
                  tmuxWindowId: useDemoTmux ? `@${demoWinNum}` : null,
                  tmuxWindowName:
                    useDemoTmux && target.kind === 'cli' ? `${target.profileId}-demo` : null,
                  tmuxPaneId: useDemoTmux ? `%${demoWinNum}` : null,
                },
                ...prev.runs,
              ]
            : prev.runs,
      }));
      if (shouldDispatch && runId) {
        appendLogEntry({
          id: makeLocalId('log'),
          runId,
          taskId: newTask.id,
          stream: 'system',
          text: `[Demo] Dispatched "${newTask.title}" in ${newTask.workingDir || '(default dir)'}`,
          timestamp: nowIso,
        });
      }
      return newTask;
    },
    [api, appendLogEntry, snapshot.tasks.length, tmuxSessionName],
  );

  const updateTask = useCallback(
    async (id: string, patch: UpdateTaskInput) => {
      setLastError(null);
      const nowIso = new Date().toISOString();
      setSnapshot((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) =>
          t.id === id
            ? {
                ...t,
                ...patch,
                updatedAt: nowIso,
                completedAt:
                  patch.status === 'completed'
                    ? (patch.completedAt ?? nowIso)
                    : patch.status
                      ? null
                      : t.completedAt,
              }
            : t,
        ),
      }));

      if (modeRef.current === 'live') {
        try {
          const res = await api.updateTask(id, patch);
          setSnapshot((prev) => ({
            ...prev,
            tasks: prev.tasks.map((t) => (t.id === id ? res.task : t)),
          }));
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
        }
      }
    },
    [api],
  );

  const toggleTaskCompleted = useCallback(
    async (task: Task) => {
      const nextStatus = task.status === 'completed' ? 'pending' : 'completed';
      await updateTask(task.id, {
        status: nextStatus,
        progress: nextStatus === 'completed' ? 100 : null,
      });
    },
    [updateTask],
  );

  const unbindTaskSession = useCallback(
    async (taskId: string) => {
      await updateTask(taskId, {
        resumeSessionId: null,
        sessionProfileId: null,
        sessionBoundAt: null,
        initialPromptDispatched: false,
      });
    },
    [updateTask],
  );

  const deleteTask = useCallback(
    async (id: string) => {
      setSnapshot((prev) => ({
        ...prev,
        tasks: prev.tasks.filter((t) => t.id !== id),
      }));
      if (modeRef.current === 'live') {
        try {
          await api.deleteTask(id);
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
        }
      }
    },
    [api],
  );

  const clearCompleted = useCallback(async () => {
    setSnapshot((prev) => ({
      ...prev,
      tasks: prev.tasks.filter((t) => t.status !== 'completed'),
    }));
    if (modeRef.current === 'live') {
      try {
        await api.clearCompleted();
      } catch (err) {
        setLastError(err instanceof Error ? err.message : String(err));
      }
    }
  }, [api]);

  const dispatchTask = useCallback(
    async (taskId: string, input?: DispatchTaskInput) => {
      setLastError(null);
      const currentSnap = snapshotRef.current;
      const targetTask = currentSnap.tasks.find((t) => t.id === taskId);
      const resolvedTarget: AgentTarget | undefined =
        input?.agentTarget && input.agentTarget.kind !== 'none'
          ? input.agentTarget
          : targetTask
            ? (resolveDefaultAgentTarget(
                targetTask,
                currentSnap.workspaces,
                currentSnap.agentProfiles,
                currentSnap.connectedAgents,
              ) ?? undefined)
            : undefined;

      if (modeRef.current === 'live') {
        try {
          const dispatchBody: DispatchTaskInput = {
            ...(input ?? {}),
            ...(resolvedTarget ? { agentTarget: resolvedTarget } : {}),
          };
          const res = await api.dispatchTask(taskId, dispatchBody);
          setSnapshot((prev) => ({
            ...prev,
            tasks: prev.tasks.map((t) => (t.id === taskId ? res.task : t)),
            runs: res.run
              ? [res.run, ...prev.runs.filter((r) => r.id !== res.run!.id)]
              : prev.runs,
            commands: res.command
              ? [res.command, ...prev.commands.filter((c) => c.id !== res.command!.id)]
              : prev.commands,
          }));
          return;
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
          return;
        }
      }

      const nowIso = new Date().toISOString();
      const runId = makeLocalId('demo-run');
      const useDemoTmux =
        (resolvedTarget?.kind ?? 'cli') === 'cli' &&
        (input?.executionMode ?? snapshotRef.current.settings.executionMode) === 'tmux';
      const demoWinNum = Math.floor(2 + Math.random() * 8);
      setSnapshot((prev) => {
        const taskInPrev = prev.tasks.find((t) => t.id === taskId);
        if (!taskInPrev) return prev;
        const demoTarget: AgentTarget = resolvedTarget ?? { kind: 'cli', profileId: 'claude' };
        const workdir =
          input?.workingDir ?? taskInPrev.workingDir ?? prev.settings.defaultWorkingDir;
        const freshSession = input?.freshSession === true;
        const followUp = input?.followUpPrompt?.trim() || '';
        const targetLabel =
          demoTarget.kind === 'cli'
            ? demoTarget.profileId
            : demoTarget.kind === 'mcp'
              ? demoTarget.agentId
              : 'agent';
        const effectiveResumeId = freshSession
          ? null
          : input?.resumeSessionId !== undefined
            ? input.resumeSessionId?.trim() || null
            : taskInPrev.resumeSessionId?.trim() || null;
        const demoBoundId =
          effectiveResumeId ??
          (demoTarget.kind === 'cli' ? makeLocalId(demoTarget.profileId) : null);
        const demoSessionProfileId =
          demoTarget.kind === 'cli'
            ? demoTarget.profileId
            : (taskInPrev.sessionProfileId ?? null);
        appendLogEntry({
          id: makeLocalId('log'),
          runId,
          taskId,
          stream: 'system',
          text: effectiveResumeId
            ? `[Demo] Resumed session ${effectiveResumeId.slice(0, 8)} with ${targetLabel} in ${workdir || '/'}${followUp ? ` (follow-up: ${followUp})` : ''}`
            : `[Demo] Started ${freshSession ? 'fresh ' : ''}${targetLabel} in ${workdir || '/'}`,
          timestamp: nowIso,
        });
        return {
          ...prev,
          tasks: prev.tasks.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  status: 'in_progress',
                  agentTarget: demoTarget,
                  agentOptions:
                    input?.agentOptions !== undefined ? input.agentOptions : (t.agentOptions ?? null),
                  workingDir: workdir || null,
                  resumeSessionId: demoBoundId,
                  sessionProfileId: demoBoundId ? demoSessionProfileId : null,
                  sessionBoundAt: demoBoundId ? (effectiveResumeId ? (t.sessionBoundAt ?? nowIso) : nowIso) : null,
                  initialPromptDispatched: true,
                  agentActivity: 'working',
                  agentActivityDetail:
                    followUp ||
                    (effectiveResumeId
                      ? 'Resumed previous session, continuing...'
                      : 'Working on task in session...'),
                  agentActivityUpdatedAt: nowIso,
                  activeRunId: runId,
                  progress: t.progress ?? 18,
                  progressNote: 'Agent running...',
                  updatedAt: nowIso,
                }
              : t,
          ),
          runs: [
            {
              id: runId,
              taskId,
              targetKind: demoTarget.kind === 'mcp' ? 'mcp' : 'cli',
              targetId:
                demoTarget.kind === 'cli'
                  ? demoTarget.profileId
                  : demoTarget.kind === 'mcp'
                    ? demoTarget.agentId
                    : 'claude',
              workingDir: workdir || null,
              pid: Math.floor(30000 + Math.random() * 40000),
              status: 'running',
              startedAt: nowIso,
              endedAt: null,
              exitCode: null,
              error: null,
              tmuxSession: useDemoTmux ? tmuxSessionName : null,
              tmuxWindowId: useDemoTmux ? `@${demoWinNum}` : null,
              tmuxWindowName:
                useDemoTmux && demoTarget.kind === 'cli' ? `${demoTarget.profileId}-demo` : null,
              tmuxPaneId: useDemoTmux ? `%${demoWinNum}` : null,
              resumeSessionId: demoBoundId,
              sessionProfileId: demoBoundId ? demoSessionProfileId : null,
              sessionBoundAt: demoBoundId ? nowIso : null,
            },
            ...prev.runs,
          ],
        };
      });
    },
    [api, appendLogEntry, tmuxSessionName],
  );

  const pauseTask = useCallback(
    async (taskId: string) => {
      if (modeRef.current === 'live') {
        try {
          const res = await api.pauseTask(taskId);
          setSnapshot((prev) => ({
            ...prev,
            tasks: prev.tasks.map((t) => (t.id === taskId ? res.task : t)),
          }));
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
        }
        return;
      }
      const nowIso = new Date().toISOString();
      setSnapshot((prev) => {
        const t = prev.tasks.find((item) => item.id === taskId);
        if (t?.activeRunId) {
          appendLogEntry({
            id: makeLocalId('log'),
            runId: t.activeRunId,
            taskId,
            stream: 'system',
            text: '[Demo] Paused execution (SIGSTOP)',
            timestamp: nowIso,
          });
        }
        return {
          ...prev,
          tasks: prev.tasks.map((item) =>
            item.id === taskId
              ? { ...item, status: 'paused', progressNote: 'Paused by user', updatedAt: nowIso }
              : item,
          ),
        };
      });
    },
    [api, appendLogEntry],
  );

  const resumeTask = useCallback(
    async (taskId: string) => {
      if (modeRef.current === 'live') {
        try {
          const res = await api.resumeTask(taskId);
          setSnapshot((prev) => ({
            ...prev,
            tasks: prev.tasks.map((t) => (t.id === taskId ? res.task : t)),
          }));
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
        }
        return;
      }
      const nowIso = new Date().toISOString();
      setSnapshot((prev) => {
        const t = prev.tasks.find((item) => item.id === taskId);
        if (t?.activeRunId) {
          appendLogEntry({
            id: makeLocalId('log'),
            runId: t.activeRunId,
            taskId,
            stream: 'system',
            text: '[Demo] Resumed execution (SIGCONT)',
            timestamp: nowIso,
          });
        }
        return {
          ...prev,
          tasks: prev.tasks.map((item) =>
            item.id === taskId
              ? { ...item, status: 'in_progress', progressNote: 'Resumed...', updatedAt: nowIso }
              : item,
          ),
        };
      });
    },
    [api, appendLogEntry],
  );

  const cancelTask = useCallback(
    async (taskId: string) => {
      if (modeRef.current === 'live') {
        try {
          const res = await api.cancelTask(taskId);
          setSnapshot((prev) => ({
            ...prev,
            tasks: prev.tasks.map((t) => (t.id === taskId ? res.task : t)),
          }));
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
        }
        return;
      }
      const nowIso = new Date().toISOString();
      setSnapshot((prev) => {
        const t = prev.tasks.find((item) => item.id === taskId);
        if (t?.activeRunId) {
          appendLogEntry({
            id: makeLocalId('log'),
            runId: t.activeRunId,
            taskId,
            stream: 'system',
            text: '[Demo] Cancelled active agent run',
            timestamp: nowIso,
          });
        }
        return {
          ...prev,
          tasks: prev.tasks.map((item) =>
            item.id === taskId
              ? {
                  ...item,
                  status: 'pending',
                  activeRunId: null,
                  progress: null,
                  progressNote: 'Cancelled',
                  updatedAt: nowIso,
                }
              : item,
          ),
        };
      });
    },
    [api, appendLogEntry],
  );

  const steerTask = useCallback(
    async (taskId: string, message: string) => {
      const trimmed = message.trim();
      if (!trimmed) return;
      if (modeRef.current === 'live') {
        try {
          await api.steerTask(taskId, trimmed);
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
        }
        return;
      }
      const nowIso = new Date().toISOString();
      const target = snapshot.tasks.find((t) => t.id === taskId);
      const runId = target?.activeRunId ?? makeLocalId('demo-run');
      appendLogEntry({
        id: makeLocalId('log'),
        runId,
        taskId,
        stream: 'steer',
        text: trimmed,
        timestamp: nowIso,
      });
      appendLogEntry({
        id: makeLocalId('log'),
        runId,
        taskId,
        stream: 'stdout',
        text: `[Demo Agent] Received steering instruction: "${trimmed}"`,
        timestamp: new Date(Date.now() + 250).toISOString(),
      });
    },
    [api, appendLogEntry, snapshot.tasks],
  );

  const loadTaskLogs = useCallback(
    async (taskId: string) => {
      if (modeRef.current !== 'live') return;
      try {
        const detail = await api.getTaskDetail(taskId);
        setLogsByTaskId((prev) => {
          const existing = prev[taskId] ?? [];
          const seen = new Set(detail.logs.map((l) => l.id));
          const merged = [
            ...detail.logs,
            ...existing.filter((l) => !seen.has(l.id)),
          ].slice(-300);
          return {
            ...prev,
            [taskId]: merged,
          };
        });
      } catch {
        // ignore if task detail unavailable
      }
    },
    [api],
  );

  const focusTask = useCallback(
    async (taskId: string): Promise<TaskFocusResponse | null> => {
      setLastError(null);
      if (modeRef.current === 'live') {
        try {
          return await api.focusTask(taskId);
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
          return null;
        }
      }

      const currentSnap = snapshotRef.current;
      const task = currentSnap.tasks.find((t) => t.id === taskId);
      const run = currentSnap.runs.find((r) => r.taskId === taskId);
      if (run?.tmuxWindowId) {
        return {
          focused: true,
          mechanism: 'iterm2',
          session: run.tmuxSession ?? tmuxSessionName,
          windowId: run.tmuxWindowId,
          message: `[Demo] Focused tmux window in iTerm2 · ${run.tmuxWindowName || run.tmuxWindowId}`,
        };
      }
      if (
        task &&
        task.agentTarget.kind === 'mcp' &&
        (isAntigravityDesktopMcpTarget(task.agentTarget) ||
          currentSnap.connectedAgents.some(
            (a) =>
              task.agentTarget.kind === 'mcp' &&
              a.id === task.agentTarget.agentId &&
              isAntigravityAgent(a),
          ))
      ) {
        return {
          focused: true,
          mechanism: 'antigravity',
          session: null,
          windowId: null,
          message: '[Demo] Focused Antigravity Desktop',
        };
      }
      setLastError('No active tmux window yet — click "Dispatch" to launch.');
      return null;
    },
    [api, tmuxSessionName],
  );

  const getTaskScreen = useCallback(
    async (taskId: string): Promise<TaskScreenResponse | null> => {
      if (modeRef.current === 'live') {
        try {
          return await api.getTaskScreen(taskId);
        } catch {
          return null;
        }
      }

      const currentSnap = snapshotRef.current;
      const run = currentSnap.runs.find((r) => r.taskId === taskId);
      if (!run?.tmuxWindowId) {
        return {
          available: false,
          ansiScreen: '',
          plainScreen: '',
          cols: 0,
          rows: 0,
          paneDead: false,
          paneDeadStatus: null,
          session: null,
          windowId: null,
          windowName: null,
          paneId: null,
        };
      }
      const elapsedSec = Math.max(1, Math.floor((Date.now() / 1000) % 60));
      const ansiScreen = [
        `\x1b[1;36m╭─ Claude Code · ${run.tmuxWindowName || run.tmuxWindowId}\x1b[0m`,
        `\x1b[2m│ cwd: ${run.workingDir || '(default)'}\x1b[0m`,
        `\x1b[32m✓\x1b[0m Updated auth.middleware.ts & added refresh-race tests`,
        `\x1b[33m•\x1b[0m Running vitest suite (14/18 passing) \x1b[2m(${elapsedSec}s • esc to interrupt)\x1b[0m`,
        `\x1b[2m╰──────────────────────────────────────────────────\x1b[0m`,
      ].join('\n');
      const plainScreen = [
        `╭─ Claude Code · ${run.tmuxWindowName || run.tmuxWindowId}`,
        `│ cwd: ${run.workingDir || '(default)'}`,
        `✓ Updated auth.middleware.ts & added refresh-race tests`,
        `• Running vitest suite (14/18 passing) (${elapsedSec}s • esc to interrupt)`,
        `╰──────────────────────────────────────────────────`,
      ].join('\n');
      return {
        available: true,
        ansiScreen,
        plainScreen,
        cols: 80,
        rows: 24,
        paneDead: run.status === 'completed' || run.status === 'failed',
        paneDeadStatus: run.exitCode ?? null,
        session: run.tmuxSession ?? tmuxSessionName,
        windowId: run.tmuxWindowId,
        windowName: run.tmuxWindowName ?? null,
        paneId: run.tmuxPaneId ?? '%1',
      };
    },
    [api, tmuxSessionName],
  );

  const createWorkspace = useCallback(
    async (input: CreateWorkspacePresetInput) => {
      if (modeRef.current === 'live') {
        try {
          const res = await api.createWorkspace(input);
          setSnapshot((prev) => ({
            ...prev,
            workspaces: [
              ...prev.workspaces.filter((w) => w.id !== res.workspace.id),
              res.workspace,
            ],
          }));
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
        }
        return;
      }
      setSnapshot((prev) => ({
        ...prev,
        workspaces: [
          ...prev.workspaces,
          {
            id: makeLocalId('ws'),
            name: input.name.trim(),
            path: input.path.trim(),
            defaultAgentProfileId: input.defaultAgentProfileId ?? null,
            color: input.color ?? '#3D5A80',
            lastUsedAt: new Date().toISOString(),
          },
        ],
      }));
    },
    [api],
  );

  const updateWorkspace = useCallback(
    async (id: string, input: UpdateWorkspacePresetInput) => {
      setSnapshot((prev) => ({
        ...prev,
        workspaces: prev.workspaces.map((w) => (w.id === id ? { ...w, ...input } : w)),
      }));
      if (modeRef.current === 'live') {
        try {
          const res = await api.updateWorkspace(id, input);
          setSnapshot((prev) => ({
            ...prev,
            workspaces: prev.workspaces.map((w) => (w.id === id ? res.workspace : w)),
          }));
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
        }
      }
    },
    [api],
  );

  const deleteWorkspace = useCallback(
    async (id: string) => {
      setSnapshot((prev) => ({
        ...prev,
        workspaces: prev.workspaces.filter((w) => w.id !== id),
      }));
      if (modeRef.current === 'live') {
        try {
          await api.deleteWorkspace(id);
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
        }
      }
    },
    [api],
  );

  const createAgentProfile = useCallback(
    async (input: CreateAgentProfileInput) => {
      if (modeRef.current === 'live') {
        try {
          const res = await api.createAgentProfile(input);
          setSnapshot((prev) => ({
            ...prev,
            agentProfiles: [
              ...prev.agentProfiles.filter((p) => p.id !== res.profile.id),
              res.profile,
            ],
          }));
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
        }
        return;
      }
      setSnapshot((prev) => ({
        ...prev,
        agentProfiles: [
          ...prev.agentProfiles,
          {
            id: input.id?.trim() || makeLocalId('agent'),
            name: input.name.trim(),
            command: input.command.trim(),
            argsTemplate: input.argsTemplate ?? ['{{prompt}}'],
            description: input.description ?? '',
            supportsStdin: input.supportsStdin ?? true,
            builtIn: false,
            detected: true,
          },
        ],
      }));
    },
    [api],
  );

  const deleteAgentProfile = useCallback(
    async (id: string) => {
      setSnapshot((prev) => ({
        ...prev,
        agentProfiles: prev.agentProfiles.filter((p) => p.id !== id),
      }));
      if (modeRef.current === 'live') {
        try {
          await api.deleteAgentProfile(id);
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
        }
      }
    },
    [api],
  );

  const sendAgentCommand = useCallback(
    async (
      agentId: string,
      type: ControlCommandType,
      payload: Record<string, unknown> = {},
      taskId: string | null = null,
    ) => {
      setLastError(null);
      if (modeRef.current === 'live') {
        try {
          const res = await api.sendAgentCommand(agentId, { type, payload, taskId });
          setSnapshot((prev) => ({
            ...prev,
            commands: [
              res.command,
              ...prev.commands.filter((c) => c.id !== res.command.id),
            ].slice(0, 60),
          }));
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
        }
        return;
      }
      const nowIso = new Date().toISOString();
      const cmdId = makeLocalId('demo-cmd');
      setSnapshot((prev) => ({
        ...prev,
        connectedAgents: prev.connectedAgents.map((a) =>
          a.id === agentId
            ? {
                ...a,
                status:
                  type === 'pause'
                    ? 'paused'
                    : type === 'cancel'
                      ? 'idle'
                      : type === 'dispatch_task' || type === 'resume'
                        ? 'busy'
                        : a.status,
                lastHeartbeatAt: nowIso,
              }
            : a,
        ),
        commands: [
          {
            id: cmdId,
            agentId,
            taskId,
            type,
            payload,
            status: 'acked' as const,
            createdAt: nowIso,
            deliveredAt: nowIso,
            ackedAt: nowIso,
            result: `[Demo] Executed ${type}`,
          },
          ...prev.commands,
        ].slice(0, 60),
      }));
    },
    [api],
  );

  const listExternalSessions = useCallback(
    async (params?: {
      profileId?: string;
      query?: string;
      limit?: number;
    }): Promise<ExternalAgentSession[]> => {
      setIsLoadingExternalSessions(true);
      setLastError(null);
      try {
        if (modeRef.current === 'live') {
          const res = await api.listExternalSessions(params);
          setExternalSessions(res.sessions);
          return res.sessions;
        }
        const importedMap = new Map<string, string>();
        for (const t of snapshotRef.current.tasks) {
          if (t.resumeSessionId) {
            importedMap.set(t.resumeSessionId, t.id);
          }
        }
        const profileNeedle = params?.profileId?.trim().toLowerCase();
        const queryNeedle = params?.query?.trim().toLowerCase() ?? '';
        const demoSessions = createDemoExternalSessions()
          .map((s) => ({
            ...s,
            alreadyImportedTaskId: importedMap.get(s.id) ?? null,
          }))
          .filter((s) => {
            if (profileNeedle && profileNeedle !== 'all' && s.profileId !== profileNeedle) {
              return false;
            }
            if (!queryNeedle) return true;
            return [s.title, s.preview, s.workingDir, s.id, s.agentName, s.profileId].some(
              (f) => typeof f === 'string' && f.toLowerCase().includes(queryNeedle),
            );
          })
          .slice(0, params?.limit ?? 40);
        setExternalSessions(demoSessions);
        return demoSessions;
      } catch (err) {
        setLastError(err instanceof Error ? err.message : String(err));
        return [];
      } finally {
        setIsLoadingExternalSessions(false);
      }
    },
    [api],
  );

  const importExternalSession = useCallback(
    async (input: ImportExternalSessionInput): Promise<Task | null> => {
      setLastError(null);
      if (modeRef.current === 'live') {
        try {
          const res = await api.importExternalSession(input);
          setSnapshot((prev) => {
            const exists = prev.tasks.some((t) => t.id === res.task.id);
            return {
              ...prev,
              tasks: exists
                ? prev.tasks.map((t) => (t.id === res.task.id ? res.task : t))
                : [...prev.tasks, res.task],
              runs: res.run
                ? [res.run, ...prev.runs.filter((r) => r.id !== res.run!.id)]
                : prev.runs,
              commands: res.command
                ? [res.command, ...prev.commands.filter((c) => c.id !== res.command!.id)]
                : prev.commands,
            };
          });
          setExternalSessions((prev) =>
            prev.map((s) =>
              s.id === input.sessionId
                ? { ...s, alreadyImportedTaskId: res.task.id }
                : s,
            ),
          );
          return res.task;
        } catch (err) {
          setLastError(err instanceof Error ? err.message : String(err));
          return null;
        }
      }

      const created = await createTask({
        title: input.title,
        description: input.description ?? '',
        priority: input.priority ?? 'normal',
        workingDir:
          input.workingDir ?? (snapshotRef.current.settings.defaultWorkingDir || null),
        agentTarget: { kind: 'cli', profileId: input.profileId },
        agentOptions: input.agentOptions ?? null,
        resumeSessionId: input.sessionId,
        autoDispatch: Boolean(input.autoDispatch),
      });
      if (created) {
        setExternalSessions((prev) =>
          prev.map((s) =>
            s.id === input.sessionId
              ? { ...s, alreadyImportedTaskId: created.id }
              : s,
          ),
        );
      }
      return created;
    },
    [api, createTask],
  );

  return {
    snapshot,
    logsByTaskId,
    connectionMode,
    mcpConfigs,
    agentCapabilities,
    tmuxAvailable,
    tmuxSessionName,
    externalSessions,
    isLoadingExternalSessions,
    repoRoot,
    lastError,
    clearError: () => setLastError(null),
    updateSettings,
    createTask,
    updateTask,
    toggleTaskCompleted,
    unbindTaskSession,
    deleteTask,
    clearCompleted,
    dispatchTask,
    pauseTask,
    resumeTask,
    cancelTask,
    steerTask,
    focusTask,
    getTaskScreen,
    loadTaskLogs,
    createWorkspace,
    updateWorkspace,
    deleteWorkspace,
    createAgentProfile,
    deleteAgentProfile,
    sendAgentCommand,
    listExternalSessions,
    importExternalSession,
  };
}
