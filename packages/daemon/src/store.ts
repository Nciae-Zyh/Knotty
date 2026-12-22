import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AgentActivityStateSchema,
  AgentLogEntrySchema,
  AgentLogStreamSchema,
  AgentProfileSchema,
  AgentRunSchema,
  AppearanceSettingsSchema,
  BUILT_IN_AGENT_PROFILES,
  CreateAgentProfileInputSchema,
  CreateTaskInputSchema,
  CreateWorkspacePresetInputSchema,
  DEFAULT_APPEARANCE_SETTINGS,
  MAX_TASK_PROGRESS_MILESTONES,
  ReorderTasksInputSchema,
  TaskProgressMilestoneSchema,
  TaskSchema,
  TaskStatusSchema,
  UpdateAgentProfileInputSchema,
  UpdateAppearanceSettingsInputSchema,
  UpdateTaskInputSchema,
  UpdateWorkspacePresetInputSchema,
  WorkspacePresetSchema,
  createDefaultAppearanceSettings,
  type AgentActivityState,
  type AgentLogEntry,
  type AgentLogStream,
  type AgentProfile,
  type AgentRun,
  type AgentRunStatus,
  type AppStateSnapshot,
  type AppearanceSettings,
  type ConnectedAgent,
  type ControlCommand,
  type CreateAgentProfileInput,
  type CreateTaskInput,
  type CreateWorkspacePresetInput,
  type ReorderTasksInput,
  type Task,
  type TaskPriority,
  type TaskProgressMilestone,
  type TaskProgressMilestoneSource,
  type TaskStatus,
  type UpdateAgentProfileInput,
  type UpdateAppearanceSettingsInput,
  type UpdateTaskInput,
  type UpdateWorkspacePresetInput,
  type WebSocketServerEvent,
  type WorkspacePreset,
} from '@knotty/shared';
import { z } from 'zod';
import { detectInstalledAgents } from './detect-agents.js';
import { badRequest, conflict, notFound } from './errors.js';

export type StoreEventListener = (event: WebSocketServerEvent) => void;

export interface KnottyStoreOptions {
  statePath?: string;
  defaultWorkingDir?: string;
  maxRuns?: number;
  maxPersistedRuns?: number;
  maxLogsPerRun?: number;
  maxLogsPerTask?: number;
}

export interface TaskFilterOptions {
  status?: TaskStatus;
  priority?: TaskPriority;
  workingDir?: string;
}

export interface RunFilterOptions {
  taskId?: string;
  status?: AgentRunStatus;
}

export const ReportTaskProgressInputSchema = z.object({
  progress: z.number().min(0).max(100).nullable().optional(),
  progressNote: z.string().nullable().optional(),
  status: TaskStatusSchema.optional(),
  agentActivity: AgentActivityStateSchema.optional(),
  agentActivityDetail: z.string().nullable().optional(),
  log: z.string().optional(),
  stream: AgentLogStreamSchema.optional(),
});
export type ReportTaskProgressInput = z.infer<typeof ReportTaskProgressInputSchema>;

export function appendTaskProgressMilestone(
  existing: readonly TaskProgressMilestone[] | undefined,
  candidate: {
    timestamp?: string;
    summary: string;
    activity: AgentActivityState;
    source: TaskProgressMilestoneSource;
  },
  maxCount: number = MAX_TASK_PROGRESS_MILESTONES,
): TaskProgressMilestone[] {
  const list = (existing ?? []).map((item) => ({ ...item }));
  const cleanedSummary = candidate.summary
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleanedSummary) {
    return list.slice(-maxCount);
  }
  const summary =
    cleanedSummary.length <= 240
      ? cleanedSummary
      : `${cleanedSummary.slice(0, 239).trimEnd()}…`;
  const normalizedKey = summary.toLowerCase();

  // Deduplicate against recent milestones with identical activity & normalized summary
  const recentWindow = list.slice(-3);
  const alreadyPresent = recentWindow.some(
    (item) =>
      item.activity === candidate.activity &&
      item.summary.replace(/\s+/g, ' ').trim().toLowerCase() === normalizedKey,
  );
  if (alreadyPresent) {
    return list.slice(-maxCount);
  }

  const parsed = TaskProgressMilestoneSchema.parse({
    timestamp: candidate.timestamp ?? new Date().toISOString(),
    summary,
    activity: candidate.activity,
    source: candidate.source,
  });
  list.push(parsed);
  return list.slice(-maxCount);
}

interface PersistedStateFile {
  version: 1;
  tasks: Task[];
  workspaces: WorkspacePreset[];
  settings: AppearanceSettings;
  customAgentProfiles: AgentProfile[];
  builtInProfileOverrides: Record<string, Partial<AgentProfile>>;
  recentRuns: AgentRun[];
}

const BUILT_IN_PROFILE_IDS = new Set(BUILT_IN_AGENT_PROFILES.map((p) => p.id));

function cloneTask(task: Task): Task {
  return {
    ...task,
    agentTarget: { ...task.agentTarget },
    agentOptions: task.agentOptions
      ? {
          ...task.agentOptions,
          ...(task.agentOptions.extraFlags
            ? { extraFlags: [...task.agentOptions.extraFlags] }
            : {}),
        }
      : null,
    resumeSessionId: task.resumeSessionId ?? null,
    sessionProfileId: task.sessionProfileId ?? null,
    sessionBoundAt: task.sessionBoundAt ?? null,
    initialPromptDispatched: task.initialPromptDispatched ?? false,
    agentActivity: task.agentActivity ?? 'idle',
    agentActivityDetail: task.agentActivityDetail ?? null,
    agentActivityUpdatedAt: task.agentActivityUpdatedAt ?? null,
    progressMilestones: (task.progressMilestones ?? []).map((item) => ({ ...item })),
  };
}

function normalizeDirPath(dir: string): string {
  const trimmed = dir.trim();
  if (trimmed.length > 1) {
    return trimmed.replace(/[\\/]+$/, '');
  }
  return trimmed;
}

function slugifyId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return slug || `agent-${crypto.randomUUID().slice(0, 8)}`;
}

export function resolveDefaultStatePath(): string {
  const fromEnv = process.env.KNOTTY_STATE_PATH?.trim();
  if (fromEnv) {
    return path.resolve(fromEnv);
  }
  return path.join(os.homedir(), '.knotty', 'state.json');
}

export class KnottyStore {
  readonly statePath: string;
  private readonly maxRuns: number;
  private readonly maxPersistedRuns: number;
  private readonly maxLogsPerRun: number;
  private readonly maxLogsPerTask: number;

  private tasks: Task[] = [];
  private workspaces: WorkspacePreset[] = [];
  private settings: AppearanceSettings;
  private customAgentProfiles: AgentProfile[] = [];
  private builtInProfileOverrides = new Map<string, Partial<AgentProfile>>();
  private runs: AgentRun[] = [];
  private logsByRun = new Map<string, AgentLogEntry[]>();
  private logsByTask = new Map<string, AgentLogEntry[]>();
  private listeners = new Set<StoreEventListener>();

  constructor(options: KnottyStoreOptions = {}) {
    this.statePath = options.statePath
      ? path.resolve(options.statePath)
      : resolveDefaultStatePath();
    this.maxRuns = options.maxRuns ?? 200;
    this.maxPersistedRuns = options.maxPersistedRuns ?? 50;
    this.maxLogsPerRun = options.maxLogsPerRun ?? 1000;
    this.maxLogsPerTask = options.maxLogsPerTask ?? 1000;
    this.settings = createDefaultAppearanceSettings(options.defaultWorkingDir ?? '');

    this.loadFromDisk();
  }

  onEvent(listener: StoreEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emitEvent(event: WebSocketServerEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Keep store mutations resilient to downstream listener errors.
      }
    }
  }

  private emit<T extends WebSocketServerEvent['type']>(
    type: T,
    payload: Extract<WebSocketServerEvent, { type: T }>['payload'],
  ): void {
    const event = {
      type,
      payload,
      timestamp: new Date().toISOString(),
    } as WebSocketServerEvent;
    this.emitEvent(event);
  }

  private loadFromDisk(): void {
    if (!fs.existsSync(this.statePath)) {
      return;
    }

    let raw: unknown;
    try {
      const content = fs.readFileSync(this.statePath, 'utf8');
      if (!content.trim()) {
        return;
      }
      raw = JSON.parse(content);
    } catch {
      // Back up unreadable state file instead of crashing the daemon.
      try {
        const backupPath = `${this.statePath}.corrupt.${Date.now()}`;
        fs.copyFileSync(this.statePath, backupPath);
      } catch {
        // Ignore backup failure.
      }
      return;
    }

    if (!raw || typeof raw !== 'object') {
      return;
    }

    const record = raw as Record<string, unknown>;

    if (Array.isArray(record.tasks)) {
      this.tasks = record.tasks
        .map((item) => TaskSchema.safeParse(item))
        .filter((res): res is { success: true; data: Task } => res.success)
        .map((res) => res.data);
    }

    if (Array.isArray(record.workspaces)) {
      this.workspaces = record.workspaces
        .map((item) => WorkspacePresetSchema.safeParse(item))
        .filter((res): res is { success: true; data: WorkspacePreset } => res.success)
        .map((res) => res.data);
    }

    if (record.settings && typeof record.settings === 'object') {
      const parsedSettings = AppearanceSettingsSchema.safeParse({
        ...DEFAULT_APPEARANCE_SETTINGS,
        ...(record.settings as Record<string, unknown>),
      });
      if (parsedSettings.success) {
        this.settings = parsedSettings.data;
      }
    }

    if (Array.isArray(record.customAgentProfiles)) {
      this.customAgentProfiles = record.customAgentProfiles
        .map((item) => AgentProfileSchema.safeParse(item))
        .filter((res): res is { success: true; data: AgentProfile } => res.success)
        .map((res) => ({ ...res.data, builtIn: false }))
        .filter((profile) => !BUILT_IN_PROFILE_IDS.has(profile.id));
    } else if (Array.isArray(record.agentProfiles)) {
      // Legacy fallback: if an older state file stored agentProfiles directly,
      // preserve custom entries while letting BUILT_IN_AGENT_PROFILES supply built-ins.
      this.customAgentProfiles = record.agentProfiles
        .map((item) => AgentProfileSchema.safeParse(item))
        .filter((res): res is { success: true; data: AgentProfile } => res.success)
        .filter((res) => !res.data.builtIn && !BUILT_IN_PROFILE_IDS.has(res.data.id))
        .map((res) => ({ ...res.data, builtIn: false }));
    }

    if (
      record.builtInProfileOverrides &&
      typeof record.builtInProfileOverrides === 'object'
    ) {
      for (const [id, override] of Object.entries(
        record.builtInProfileOverrides as Record<string, unknown>,
      )) {
        if (!BUILT_IN_PROFILE_IDS.has(id) || !override || typeof override !== 'object') {
          continue;
        }
        const parsedOverride = UpdateAgentProfileInputSchema.safeParse(override);
        if (parsedOverride.success) {
          this.builtInProfileOverrides.set(id, parsedOverride.data);
        }
      }
    }

    if (Array.isArray(record.recentRuns)) {
      this.runs = record.recentRuns
        .map((item) => AgentRunSchema.safeParse(item))
        .filter((res): res is { success: true; data: AgentRun } => res.success)
        .map((res) => res.data)
        .slice(0, this.maxRuns);
    }

    // Backfill `initialPromptDispatched = true` on existing tasks that already have
    // a prior run or bound `resumeSessionId` so upgrading never duplicate-dispatches them.
    const latestRunByTaskId = new Map<string, AgentRun>();
    for (const run of this.runs) {
      if (!latestRunByTaskId.has(run.taskId)) {
        latestRunByTaskId.set(run.taskId, run);
      }
    }
    for (const task of this.tasks) {
      const latestRun = latestRunByTaskId.get(task.id);
      if (
        !task.initialPromptDispatched &&
        (task.resumeSessionId || task.activeRunId || latestRun)
      ) {
        task.initialPromptDispatched = true;
      }
      if (task.resumeSessionId && !task.sessionProfileId) {
        if (latestRun?.targetId) {
          task.sessionProfileId = latestRun.targetId;
        } else if (task.agentTarget.kind === 'cli') {
          task.sessionProfileId = task.agentTarget.profileId;
        } else if (task.agentTarget.kind === 'mcp') {
          task.sessionProfileId = task.agentTarget.agentId;
        }
      }
    }
  }

  persist(): void {
    const dir = path.dirname(this.statePath);
    fs.mkdirSync(dir, { recursive: true });

    const persistedRuns = this.runs.slice(0, this.maxPersistedRuns).map((run) => ({
      ...run,
    }));

    const payload: PersistedStateFile = {
      version: 1,
      tasks: this.tasks,
      workspaces: this.workspaces,
      settings: this.settings,
      customAgentProfiles: this.customAgentProfiles.map((profile) => {
        const { detected: _detected, ...rest } = profile;
        return rest;
      }),
      builtInProfileOverrides: Object.fromEntries(this.builtInProfileOverrides.entries()),
      recentRuns: persistedRuns,
    };

    const json = `${JSON.stringify(payload, null, 2)}\n`;
    const tmpPath = `${this.statePath}.${process.pid}.${Date.now()}.${crypto
      .randomUUID()
      .slice(0, 8)}.tmp`;

    try {
      fs.writeFileSync(tmpPath, json, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, this.statePath);
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath);
        }
      } catch {
        // Ignore cleanup failure.
      }
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // Snapshot
  // ---------------------------------------------------------------------------

  getSnapshot(
    connectedAgents: ConnectedAgent[] = [],
    commands: ControlCommand[] = [],
  ): AppStateSnapshot {
    return {
      tasks: this.listTasks(),
      workspaces: this.listWorkspaces(),
      settings: this.getSettings(),
      agentProfiles: this.getAgentProfiles(),
      runs: this.listRuns(),
      connectedAgents: connectedAgents.map((agent) => ({
        ...agent,
        capabilities: [...agent.capabilities],
      })),
      commands: commands.map((cmd) => ({
        ...cmd,
        payload: { ...cmd.payload },
      })),
    };
  }

  // ---------------------------------------------------------------------------
  // Tasks
  // ---------------------------------------------------------------------------

  private sortTasks(tasks: readonly Task[]): Task[] {
    const layout = this.settings.knotLayout;
    const bucketFor = (task: Task): number => {
      if (layout === 'settled-bottom') {
        if (task.status === 'in_progress') return 0;
        if (task.status === 'paused') return 1;
        if (task.status === 'failed') return 2;
        if (task.status === 'pending') return task.priority === 'high' ? 3 : 4;
        return 5;
      }
      if (layout === 'settled-top') {
        if (task.status === 'completed') return 0;
        if (task.status === 'in_progress') return 1;
        if (task.status === 'paused') return 2;
        if (task.status === 'failed') return 3;
        return task.priority === 'high' ? 4 : 5;
      }
      return 0;
    };

    return [...tasks].sort((a, b) => {
      if (layout !== 'chronological') {
        const ba = bucketFor(a);
        const bb = bucketFor(b);
        if (ba !== bb) {
          return ba - bb;
        }
      }
      if (a.order !== b.order) {
        return a.order - b.order;
      }
      return a.createdAt.localeCompare(b.createdAt);
    });
  }

  listTasks(filters: TaskFilterOptions = {}): Task[] {
    const normalizedFilterDir = filters.workingDir
      ? normalizeDirPath(filters.workingDir)
      : undefined;

    const filtered = this.tasks.filter((task) => {
      if (filters.status && task.status !== filters.status) {
        return false;
      }
      if (filters.priority && task.priority !== filters.priority) {
        return false;
      }
      if (normalizedFilterDir !== undefined) {
        if (!task.workingDir) {
          return false;
        }
        if (normalizeDirPath(task.workingDir) !== normalizedFilterDir) {
          return false;
        }
      }
      return true;
    });

    return this.sortTasks(filtered).map(cloneTask);
  }

  getTask(id: string): Task | undefined {
    const found = this.tasks.find((task) => task.id === id);
    return found ? cloneTask(found) : undefined;
  }

  private getTaskOrThrow(id: string): Task {
    const found = this.tasks.find((task) => task.id === id);
    if (!found) {
      throw notFound(`Task not found: ${id}`, 'TASK_NOT_FOUND');
    }
    return found;
  }

  private touchWorkspaceLastUsed(workingDir: string | null, timestamp: string): void {
    if (!workingDir) {
      return;
    }
    const normalized = normalizeDirPath(workingDir);
    const preset = this.workspaces.find(
      (ws) => normalizeDirPath(ws.path) === normalized,
    );
    if (preset) {
      preset.lastUsedAt = timestamp;
    }
  }

  createTask(rawInput: CreateTaskInput): Task {
    const parsed = CreateTaskInputSchema.parse(rawInput);
    const now = new Date().toISOString();

    const maxOrder = this.tasks.reduce(
      (acc, task) => (task.order > acc ? task.order : acc),
      -1,
    );
    const order = parsed.order ?? maxOrder + 1;
    const isCompleted = parsed.status === 'completed';

    const task: Task = TaskSchema.parse({
      id: crypto.randomUUID(),
      title: parsed.title,
      description: parsed.description,
      status: parsed.status,
      priority: parsed.priority,
      workingDir: parsed.workingDir ? parsed.workingDir.trim() || null : null,
      agentTarget: parsed.agentTarget,
      agentOptions: parsed.agentOptions ?? null,
      resumeSessionId: parsed.resumeSessionId ?? null,
      sessionProfileId: parsed.sessionProfileId ?? null,
      sessionBoundAt: parsed.sessionBoundAt ?? null,
      initialPromptDispatched: parsed.initialPromptDispatched ?? false,
      agentActivity: parsed.agentActivity ?? 'idle',
      agentActivityDetail: parsed.agentActivityDetail ?? null,
      agentActivityUpdatedAt: parsed.agentActivityUpdatedAt ?? null,
      progressMilestones: parsed.progressMilestones ?? [],
      progress: isCompleted && parsed.progress === null ? 100 : parsed.progress,
      progressNote: parsed.progressNote,
      activeRunId: null,
      order,
      createdAt: now,
      updatedAt: now,
      completedAt: isCompleted ? now : null,
    });

    this.tasks.push(task);
    this.touchWorkspaceLastUsed(task.workingDir, now);
    this.persist();
    this.emit('task.created', cloneTask(task));
    return cloneTask(task);
  }

  updateTask(id: string, rawInput: UpdateTaskInput): Task {
    const existing = this.getTaskOrThrow(id);
    const parsed = UpdateTaskInputSchema.parse(rawInput);
    const now = new Date().toISOString();

    const nextStatus = parsed.status ?? existing.status;
    let nextCompletedAt =
      parsed.completedAt !== undefined ? parsed.completedAt : existing.completedAt;
    let nextProgress =
      parsed.progress !== undefined ? parsed.progress : existing.progress;

    if (parsed.status !== undefined && parsed.status !== existing.status) {
      if (parsed.status === 'completed') {
        nextCompletedAt = parsed.completedAt ?? now;
        if (parsed.progress === undefined) {
          nextProgress = 100;
        }
      } else if (existing.status === 'completed') {
        if (parsed.completedAt === undefined) {
          nextCompletedAt = null;
        }
        if (parsed.progress === undefined && existing.progress === 100) {
          nextProgress = null;
        }
      }
    }

    const nextWorkingDir =
      parsed.workingDir !== undefined
        ? parsed.workingDir
          ? parsed.workingDir.trim() || null
          : null
        : existing.workingDir;

    const nextAgentActivity =
      parsed.agentActivity !== undefined
        ? parsed.agentActivity
        : (existing.agentActivity ?? 'idle');
    const nextAgentActivityDetail =
      parsed.agentActivityDetail !== undefined
        ? parsed.agentActivityDetail
        : (existing.agentActivityDetail ?? null);
    const activityChanged =
      nextAgentActivity !== (existing.agentActivity ?? 'idle') ||
      nextAgentActivityDetail !== (existing.agentActivityDetail ?? null);
    const nextAgentActivityUpdatedAt =
      parsed.agentActivityUpdatedAt !== undefined
        ? parsed.agentActivityUpdatedAt
        : activityChanged
          ? now
          : (existing.agentActivityUpdatedAt ?? null);

    const updated: Task = TaskSchema.parse({
      ...existing,
      title: parsed.title ?? existing.title,
      description: parsed.description ?? existing.description,
      status: nextStatus,
      priority: parsed.priority ?? existing.priority,
      workingDir: nextWorkingDir,
      agentTarget: parsed.agentTarget ?? existing.agentTarget,
      agentOptions:
        parsed.agentOptions !== undefined
          ? parsed.agentOptions
          : (existing.agentOptions ?? null),
      resumeSessionId:
        parsed.resumeSessionId !== undefined
          ? parsed.resumeSessionId
          : (existing.resumeSessionId ?? null),
      sessionProfileId:
        parsed.sessionProfileId !== undefined
          ? parsed.sessionProfileId
          : (existing.sessionProfileId ?? null),
      sessionBoundAt:
        parsed.sessionBoundAt !== undefined
          ? parsed.sessionBoundAt
          : (existing.sessionBoundAt ?? null),
      initialPromptDispatched:
        parsed.initialPromptDispatched !== undefined
          ? parsed.initialPromptDispatched
          : (existing.initialPromptDispatched ?? false),
      agentActivity: nextAgentActivity,
      agentActivityDetail: nextAgentActivityDetail,
      agentActivityUpdatedAt: nextAgentActivityUpdatedAt,
      progressMilestones:
        parsed.progressMilestones !== undefined
          ? parsed.progressMilestones
          : (existing.progressMilestones ?? []),
      progress: nextProgress,
      progressNote:
        parsed.progressNote !== undefined ? parsed.progressNote : existing.progressNote,
      activeRunId:
        parsed.activeRunId !== undefined ? parsed.activeRunId : existing.activeRunId,
      order: parsed.order ?? existing.order,
      updatedAt: now,
      completedAt: nextCompletedAt,
    });

    const idx = this.tasks.findIndex((t) => t.id === id);
    this.tasks[idx] = updated;
    if (nextWorkingDir && nextWorkingDir !== existing.workingDir) {
      this.touchWorkspaceLastUsed(nextWorkingDir, now);
    }
    this.persist();
    this.emit('task.updated', cloneTask(updated));
    return cloneTask(updated);
  }

  deleteTask(id: string): boolean {
    const idx = this.tasks.findIndex((task) => task.id === id);
    if (idx === -1) {
      throw notFound(`Task not found: ${id}`, 'TASK_NOT_FOUND');
    }
    this.tasks.splice(idx, 1);
    this.persist();
    this.emit('task.deleted', { id });
    return true;
  }

  clearCompleted(): { clearedIds: string[]; remainingCount: number } {
    const clearedIds: string[] = [];
    const remaining: Task[] = [];

    for (const task of this.tasks) {
      if (task.status === 'completed') {
        clearedIds.push(task.id);
      } else {
        remaining.push(task);
      }
    }

    if (clearedIds.length > 0) {
      this.tasks = remaining;
      this.persist();
      for (const id of clearedIds) {
        this.emit('task.deleted', { id });
      }
    }

    return {
      clearedIds,
      remainingCount: this.tasks.length,
    };
  }

  reorderTasks(rawInput: ReorderTasksInput): Task[] {
    const { taskIds } = ReorderTasksInputSchema.parse(rawInput);
    const byId = new Map(this.tasks.map((task) => [task.id, task]));
    const seen = new Set<string>();
    const ordered: Task[] = [];

    for (const id of taskIds) {
      const task = byId.get(id);
      if (task && !seen.has(id)) {
        seen.add(id);
        ordered.push(task);
      }
    }

    // Preserve any tasks omitted from taskIds in their existing relative order.
    for (const task of this.sortTasks(this.tasks)) {
      if (!seen.has(task.id)) {
        const original = byId.get(task.id);
        if (original) {
          seen.add(task.id);
          ordered.push(original);
        }
      }
    }

    const now = new Date().toISOString();
    ordered.forEach((task, index) => {
      task.order = index;
      task.updatedAt = now;
    });

    this.tasks = ordered;
    this.persist();
    const sortedTasks = this.listTasks();
    this.emit('tasks.reordered', { taskIds: sortedTasks.map((t) => t.id) });
    return sortedTasks;
  }

  reportTaskProgress(
    taskId: string,
    rawInput: ReportTaskProgressInput,
  ): { task: Task; log?: AgentLogEntry } {
    const existing = this.getTaskOrThrow(taskId);
    const parsed = ReportTaskProgressInputSchema.parse(rawInput);
    const now = new Date().toISOString();

    const patch: UpdateTaskInput = {};
    if (parsed.progress !== undefined) {
      patch.progress = parsed.progress;
    }
    if (parsed.progressNote !== undefined) {
      patch.progressNote = parsed.progressNote;
    }
    if (parsed.status !== undefined) {
      patch.status = parsed.status;
    }
    if (parsed.agentActivity !== undefined) {
      patch.agentActivity = parsed.agentActivity;
      patch.agentActivityUpdatedAt = now;
    } else if (parsed.status === 'completed') {
      patch.agentActivity = 'turn_completed';
      patch.agentActivityUpdatedAt = now;
    } else if (
      parsed.status === 'in_progress' &&
      (existing.agentActivity ?? 'idle') === 'idle'
    ) {
      patch.agentActivity = 'working';
      patch.agentActivityUpdatedAt = now;
    }

    if (parsed.agentActivityDetail !== undefined) {
      patch.agentActivityDetail = parsed.agentActivityDetail;
      patch.agentActivityUpdatedAt = now;
    } else if (parsed.agentActivity !== undefined && parsed.progressNote) {
      patch.agentActivityDetail = parsed.progressNote;
      patch.agentActivityUpdatedAt = now;
    }

    const milestoneSummarySource =
      parsed.agentActivityDetail?.trim() || parsed.progressNote?.trim() || '';
    if (
      milestoneSummarySource &&
      (parsed.agentActivity !== undefined ||
        parsed.agentActivityDetail !== undefined ||
        parsed.progressNote !== undefined)
    ) {
      const effectiveActivity: AgentActivityState =
        patch.agentActivity ?? existing.agentActivity ?? 'working';
      const nextMilestones = appendTaskProgressMilestone(
        existing.progressMilestones,
        {
          timestamp: now,
          summary: milestoneSummarySource,
          activity: effectiveActivity,
          source: 'mcp',
        },
      );
      patch.progressMilestones = nextMilestones;
    }

    const task =
      Object.keys(patch).length > 0 ? this.updateTask(taskId, patch) : cloneTask(existing);

    let logEntry: AgentLogEntry | undefined;
    if (parsed.log !== undefined && parsed.log.length > 0) {
      const latestRun = this.runs.find((r) => r.taskId === taskId);
      const runId = task.activeRunId ?? latestRun?.id ?? `task:${taskId}`;
      logEntry = this.appendLog({
        runId,
        taskId,
        stream: parsed.stream ?? 'stdout',
        text: parsed.log,
      });
    }

    return logEntry ? { task, log: logEntry } : { task };
  }

  // ---------------------------------------------------------------------------
  // Workspaces
  // ---------------------------------------------------------------------------

  listWorkspaces(): WorkspacePreset[] {
    return this.workspaces.map((ws) => ({ ...ws }));
  }

  getWorkspace(id: string): WorkspacePreset | undefined {
    const found = this.workspaces.find((ws) => ws.id === id);
    return found ? { ...found } : undefined;
  }

  createWorkspace(rawInput: CreateWorkspacePresetInput): WorkspacePreset {
    const parsed = CreateWorkspacePresetInputSchema.parse(rawInput);
    const workspace: WorkspacePreset = WorkspacePresetSchema.parse({
      id: crypto.randomUUID(),
      name: parsed.name,
      path: parsed.path,
      defaultAgentProfileId: parsed.defaultAgentProfileId,
      color: parsed.color,
      lastUsedAt: parsed.lastUsedAt,
    });

    this.workspaces.push(workspace);
    this.persist();
    this.emit('workspace.created', { ...workspace });
    return { ...workspace };
  }

  updateWorkspace(id: string, rawInput: UpdateWorkspacePresetInput): WorkspacePreset {
    const idx = this.workspaces.findIndex((ws) => ws.id === id);
    if (idx === -1) {
      throw notFound(`Workspace preset not found: ${id}`, 'WORKSPACE_NOT_FOUND');
    }
    const existing = this.workspaces[idx]!;
    const parsed = UpdateWorkspacePresetInputSchema.parse(rawInput);

    const updated: WorkspacePreset = WorkspacePresetSchema.parse({
      ...existing,
      ...parsed,
    });

    this.workspaces[idx] = updated;
    this.persist();
    this.emit('workspace.updated', { ...updated });
    return { ...updated };
  }

  deleteWorkspace(id: string): boolean {
    const idx = this.workspaces.findIndex((ws) => ws.id === id);
    if (idx === -1) {
      throw notFound(`Workspace preset not found: ${id}`, 'WORKSPACE_NOT_FOUND');
    }
    this.workspaces.splice(idx, 1);
    this.persist();
    this.emit('workspace.deleted', { id });
    return true;
  }

  // ---------------------------------------------------------------------------
  // Appearance & Settings
  // ---------------------------------------------------------------------------

  getSettings(): AppearanceSettings {
    return { ...this.settings };
  }

  updateSettings(rawInput: UpdateAppearanceSettingsInput): AppearanceSettings {
    const parsed = UpdateAppearanceSettingsInputSchema.parse(rawInput);
    const updated = AppearanceSettingsSchema.parse({
      ...this.settings,
      ...parsed,
    });

    this.settings = updated;
    this.persist();
    this.emit('settings.updated', { ...updated });
    return { ...updated };
  }

  // ---------------------------------------------------------------------------
  // Agent Profiles
  // ---------------------------------------------------------------------------

  private buildMergedAgentProfiles(): AgentProfile[] {
    const builtIns: AgentProfile[] = BUILT_IN_AGENT_PROFILES.map((base) => {
      const override = this.builtInProfileOverrides.get(base.id);
      const interactiveArgsTemplate =
        override?.interactiveArgsTemplate ?? base.interactiveArgsTemplate;
      return {
        ...base,
        ...override,
        id: base.id,
        builtIn: true,
        argsTemplate: [...(override?.argsTemplate ?? base.argsTemplate)],
        ...(interactiveArgsTemplate
          ? { interactiveArgsTemplate: [...interactiveArgsTemplate] }
          : {}),
      };
    });

    const customs: AgentProfile[] = this.customAgentProfiles.map((profile) => ({
      ...profile,
      builtIn: false,
      argsTemplate: [...profile.argsTemplate],
      ...(profile.interactiveArgsTemplate
        ? { interactiveArgsTemplate: [...profile.interactiveArgsTemplate] }
        : {}),
    }));

    return [...builtIns, ...customs];
  }

  getAgentProfiles(): AgentProfile[] {
    return detectInstalledAgents(this.buildMergedAgentProfiles());
  }

  getAgentProfile(id: string): AgentProfile | undefined {
    return this.getAgentProfiles().find((profile) => profile.id === id);
  }

  createAgentProfile(rawInput: CreateAgentProfileInput): AgentProfile {
    const parsed = CreateAgentProfileInputSchema.parse(rawInput);
    const id = parsed.id ?? slugifyId(parsed.name);

    const exists =
      BUILT_IN_PROFILE_IDS.has(id) ||
      this.customAgentProfiles.some((profile) => profile.id === id);
    if (exists) {
      throw conflict(`Agent profile already exists: ${id}`, 'PROFILE_ALREADY_EXISTS');
    }

    const profile: AgentProfile = AgentProfileSchema.parse({
      id,
      name: parsed.name,
      command: parsed.command,
      argsTemplate: [...parsed.argsTemplate],
      ...(parsed.interactiveArgsTemplate
        ? { interactiveArgsTemplate: [...parsed.interactiveArgsTemplate] }
        : {}),
      description: parsed.description,
      supportsStdin: parsed.supportsStdin,
      builtIn: false,
    });

    this.customAgentProfiles.push(profile);
    this.persist();

    const profiles = this.getAgentProfiles();
    this.emit('agent_profiles.updated', profiles);
    return profiles.find((p) => p.id === id)!;
  }

  updateAgentProfile(id: string, rawInput: UpdateAgentProfileInput): AgentProfile {
    const parsed = UpdateAgentProfileInputSchema.parse(rawInput);

    if (BUILT_IN_PROFILE_IDS.has(id)) {
      const existingOverride = this.builtInProfileOverrides.get(id) ?? {};
      this.builtInProfileOverrides.set(id, {
        ...existingOverride,
        ...parsed,
      });
      this.persist();
      const profiles = this.getAgentProfiles();
      this.emit('agent_profiles.updated', profiles);
      return profiles.find((p) => p.id === id)!;
    }

    const idx = this.customAgentProfiles.findIndex((p) => p.id === id);
    if (idx === -1) {
      throw notFound(`Agent profile not found: ${id}`, 'PROFILE_NOT_FOUND');
    }

    const existing = this.customAgentProfiles[idx]!;
    const nextInteractive =
      parsed.interactiveArgsTemplate ?? existing.interactiveArgsTemplate;
    const updated: AgentProfile = AgentProfileSchema.parse({
      ...existing,
      ...parsed,
      id: existing.id,
      builtIn: false,
      argsTemplate: [...(parsed.argsTemplate ?? existing.argsTemplate)],
      ...(nextInteractive ? { interactiveArgsTemplate: [...nextInteractive] } : {}),
    });

    this.customAgentProfiles[idx] = updated;
    this.persist();

    const profiles = this.getAgentProfiles();
    this.emit('agent_profiles.updated', profiles);
    return profiles.find((p) => p.id === id)!;
  }

  deleteAgentProfile(id: string): boolean {
    if (BUILT_IN_PROFILE_IDS.has(id)) {
      throw badRequest(
        `Cannot delete built-in agent profile: ${id}`,
        'BUILTIN_PROFILE_PROTECTED',
      );
    }

    const idx = this.customAgentProfiles.findIndex((p) => p.id === id);
    if (idx === -1) {
      throw notFound(`Agent profile not found: ${id}`, 'PROFILE_NOT_FOUND');
    }

    this.customAgentProfiles.splice(idx, 1);
    this.persist();

    const profiles = this.getAgentProfiles();
    this.emit('agent_profiles.updated', profiles);
    return true;
  }

  // ---------------------------------------------------------------------------
  // Runs & Ring-Buffered Logs
  // ---------------------------------------------------------------------------

  addRun(run: AgentRun): AgentRun {
    const validated = AgentRunSchema.parse(run);
    this.runs.unshift(validated);
    this.trimRuns();
    this.persist();
    this.emit('run.started', { ...validated });
    return { ...validated };
  }

  updateRun(runId: string, patch: Partial<AgentRun>): AgentRun {
    const idx = this.runs.findIndex((run) => run.id === runId);
    if (idx === -1) {
      throw notFound(`Run not found: ${runId}`, 'RUN_NOT_FOUND');
    }
    const updated = AgentRunSchema.parse({
      ...this.runs[idx]!,
      ...patch,
      id: runId,
    });
    this.runs[idx] = updated;
    this.persist();
    this.emit('run.updated', { ...updated });
    return { ...updated };
  }

  private trimRuns(): void {
    if (this.runs.length <= this.maxRuns) {
      return;
    }

    // Prefer keeping active (running/paused) runs while pruning oldest finished runs.
    const active: AgentRun[] = [];
    const inactive: AgentRun[] = [];
    for (const run of this.runs) {
      if (run.status === 'running' || run.status === 'paused') {
        active.push(run);
      } else {
        inactive.push(run);
      }
    }

    const remainingSlots = Math.max(0, this.maxRuns - active.length);
    const keptInactive = inactive.slice(0, remainingSlots);
    const dropped = inactive.slice(remainingSlots);

    for (const run of dropped) {
      this.logsByRun.delete(run.id);
    }

    this.runs = [...active, ...keptInactive].sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt),
    );
  }

  listRuns(filters: RunFilterOptions = {}): AgentRun[] {
    return this.runs
      .filter((run) => {
        if (filters.taskId && run.taskId !== filters.taskId) {
          return false;
        }
        if (filters.status && run.status !== filters.status) {
          return false;
        }
        return true;
      })
      .map((run) => ({ ...run }));
  }

  getRun(runId: string): AgentRun | undefined {
    const found = this.runs.find((run) => run.id === runId);
    return found ? { ...found } : undefined;
  }

  appendLog(input: {
    runId: string;
    taskId: string;
    stream: AgentLogStream;
    text: string;
    id?: string;
    timestamp?: string;
  }): AgentLogEntry {
    const entry: AgentLogEntry = AgentLogEntrySchema.parse({
      id: input.id ?? crypto.randomUUID(),
      runId: input.runId,
      taskId: input.taskId,
      stream: input.stream,
      text: input.text,
      timestamp: input.timestamp ?? new Date().toISOString(),
    });

    let runLogs = this.logsByRun.get(entry.runId);
    if (!runLogs) {
      runLogs = [];
      this.logsByRun.set(entry.runId, runLogs);
    }
    runLogs.push(entry);
    if (runLogs.length > this.maxLogsPerRun) {
      runLogs.splice(0, runLogs.length - this.maxLogsPerRun);
    }

    let taskLogs = this.logsByTask.get(entry.taskId);
    if (!taskLogs) {
      taskLogs = [];
      this.logsByTask.set(entry.taskId, taskLogs);
    }
    taskLogs.push(entry);
    if (taskLogs.length > this.maxLogsPerTask) {
      taskLogs.splice(0, taskLogs.length - this.maxLogsPerTask);
    }

    this.emit('run.log', { ...entry });
    return { ...entry };
  }

  getRunLogs(
    runId: string,
    options: { limit?: number; afterId?: string } = {},
  ): AgentLogEntry[] {
    let logs = this.logsByRun.get(runId) ?? [];
    if (options.afterId) {
      const idx = logs.findIndex((entry) => entry.id === options.afterId);
      if (idx !== -1) {
        logs = logs.slice(idx + 1);
      }
    }
    if (options.limit !== undefined && options.limit >= 0 && logs.length > options.limit) {
      logs = logs.slice(logs.length - options.limit);
    }
    return logs.map((entry) => ({ ...entry }));
  }

  getTaskLogs(taskId: string, options: { limit?: number } = {}): AgentLogEntry[] {
    let logs = this.logsByTask.get(taskId) ?? [];
    if (options.limit !== undefined && options.limit >= 0 && logs.length > options.limit) {
      logs = logs.slice(logs.length - options.limit);
    }
    return logs.map((entry) => ({ ...entry }));
  }
}
