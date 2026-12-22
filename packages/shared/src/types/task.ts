import { z } from 'zod';
import { AgentLaunchOptionsSchema } from './agent.js';
import { ExecutionModeSchema } from './settings.js';

export const TASK_STATUSES = [
  'pending',
  'in_progress',
  'completed',
  'paused',
  'failed',
] as const;

export const TaskStatusSchema = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TASK_PRIORITIES = ['normal', 'high'] as const;

export const TaskPrioritySchema = z.enum(TASK_PRIORITIES);
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;

export const AGENT_ACTIVITY_STATES = [
  'idle',
  'working',
  'needs_input',
  'turn_completed',
] as const;

export const AgentActivityStateSchema = z.enum(AGENT_ACTIVITY_STATES);
export type AgentActivityState = z.infer<typeof AgentActivityStateSchema>;

export const TASK_PROGRESS_MILESTONE_SOURCES = [
  'terminal',
  'session',
  'mcp',
] as const;

export const TaskProgressMilestoneSourceSchema = z.enum(
  TASK_PROGRESS_MILESTONE_SOURCES,
);
export type TaskProgressMilestoneSource = z.infer<
  typeof TaskProgressMilestoneSourceSchema
>;

export const MAX_TASK_PROGRESS_MILESTONES = 8;

export const TaskProgressMilestoneSchema = z.object({
  timestamp: z.string(),
  summary: z.string().min(1).max(240),
  activity: AgentActivityStateSchema,
  source: TaskProgressMilestoneSourceSchema,
});
export type TaskProgressMilestone = z.infer<typeof TaskProgressMilestoneSchema>;

export const AgentTargetSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('none'),
  }),
  z.object({
    kind: z.literal('cli'),
    profileId: z.string().min(1),
  }),
  z.object({
    kind: z.literal('mcp'),
    agentId: z.string().min(1),
  }),
]);
export type AgentTarget = z.infer<typeof AgentTargetSchema>;

const TaskBaseSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  status: TaskStatusSchema,
  priority: TaskPrioritySchema,
  workingDir: z.string().nullable(),
  agentTarget: AgentTargetSchema,
  agentOptions: AgentLaunchOptionsSchema.nullable().optional(),
  resumeSessionId: z.string().trim().min(1).nullable().optional(),
  sessionProfileId: z.string().trim().min(1).nullable().optional(),
  sessionBoundAt: z.string().min(1).nullable().optional(),
  initialPromptDispatched: z.boolean().optional(),
  agentActivity: AgentActivityStateSchema.optional(),
  agentActivityDetail: z.string().nullable().optional(),
  agentActivityUpdatedAt: z.string().min(1).nullable().optional(),
  progressMilestones: z.array(TaskProgressMilestoneSchema).optional(),
  progress: z.number().min(0).max(100).nullable(),
  progressNote: z.string().nullable(),
  activeRunId: z.string().nullable(),
  order: z.number().finite(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  completedAt: z.string().nullable(),
});
export type Task = z.input<typeof TaskBaseSchema>;

export const TaskSchema = TaskBaseSchema.transform(
  (task): Task => ({
    ...task,
    agentOptions: task.agentOptions ?? null,
    resumeSessionId: task.resumeSessionId ?? null,
    sessionProfileId: task.sessionProfileId ?? null,
    sessionBoundAt: task.sessionBoundAt ?? null,
    initialPromptDispatched: task.initialPromptDispatched ?? false,
    agentActivity: task.agentActivity ?? 'idle',
    agentActivityDetail: task.agentActivityDetail ?? null,
    agentActivityUpdatedAt: task.agentActivityUpdatedAt ?? null,
    progressMilestones: task.progressMilestones
      ? task.progressMilestones.slice(-MAX_TASK_PROGRESS_MILESTONES)
      : [],
  }),
);

export const KNOT_VISUAL_STATES = [
  'loop',
  'weaving',
  'tight',
  'paused',
  'frayed',
] as const;

export const KnotVisualStateSchema = z.enum(KNOT_VISUAL_STATES);
export type KnotVisualState = z.infer<typeof KnotVisualStateSchema>;

export const KnotDescriptorSchema = z.object({
  taskId: z.string().min(1),
  visualState: KnotVisualStateSchema,
  isHighPriority: z.boolean(),
  progress: z.number().min(0).max(100).nullable(),
  hasActiveAgent: z.boolean(),
});
export type KnotDescriptor = z.infer<typeof KnotDescriptorSchema>;

export function getKnotVisualState(status: TaskStatus): KnotVisualState {
  switch (status) {
    case 'completed':
      return 'tight';
    case 'in_progress':
      return 'weaving';
    case 'paused':
      return 'paused';
    case 'failed':
      return 'frayed';
    case 'pending':
    default:
      return 'loop';
  }
}

export function toKnotDescriptor(task: Task): KnotDescriptor {
  return {
    taskId: task.id,
    visualState: getKnotVisualState(task.status),
    isHighPriority: task.priority === 'high',
    progress: task.progress,
    hasActiveAgent: task.activeRunId !== null && task.status === 'in_progress',
  };
}

export const CreateTaskInputSchema = z.object({
  title: z.string().trim().min(1),
  description: z.string().default(''),
  status: TaskStatusSchema.default('pending'),
  priority: TaskPrioritySchema.default('normal'),
  workingDir: z.string().nullable().default(null),
  agentTarget: AgentTargetSchema.default({ kind: 'none' }),
  agentOptions: AgentLaunchOptionsSchema.nullable().default(null),
  resumeSessionId: z.string().trim().min(1).nullable().optional(),
  sessionProfileId: z.string().trim().min(1).nullable().optional(),
  sessionBoundAt: z.string().min(1).nullable().optional(),
  initialPromptDispatched: z.boolean().optional(),
  agentActivity: AgentActivityStateSchema.optional(),
  agentActivityDetail: z.string().nullable().optional(),
  agentActivityUpdatedAt: z.string().min(1).nullable().optional(),
  progressMilestones: z.array(TaskProgressMilestoneSchema).optional(),
  progress: z.number().min(0).max(100).nullable().default(null),
  progressNote: z.string().nullable().default(null),
  order: z.number().finite().optional(),
});
export type CreateTaskInput = z.input<typeof CreateTaskInputSchema>;
export type ParsedCreateTaskInput = z.output<typeof CreateTaskInputSchema>;

export const UpdateTaskInputSchema = z.object({
  title: z.string().trim().min(1).optional(),
  description: z.string().optional(),
  status: TaskStatusSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  workingDir: z.string().nullable().optional(),
  agentTarget: AgentTargetSchema.optional(),
  agentOptions: AgentLaunchOptionsSchema.nullable().optional(),
  resumeSessionId: z.string().trim().min(1).nullable().optional(),
  sessionProfileId: z.string().trim().min(1).nullable().optional(),
  sessionBoundAt: z.string().min(1).nullable().optional(),
  initialPromptDispatched: z.boolean().optional(),
  agentActivity: AgentActivityStateSchema.optional(),
  agentActivityDetail: z.string().nullable().optional(),
  agentActivityUpdatedAt: z.string().min(1).nullable().optional(),
  progressMilestones: z.array(TaskProgressMilestoneSchema).optional(),
  progress: z.number().min(0).max(100).nullable().optional(),
  progressNote: z.string().nullable().optional(),
  activeRunId: z.string().nullable().optional(),
  order: z.number().finite().optional(),
  completedAt: z.string().nullable().optional(),
});
export type UpdateTaskInput = z.infer<typeof UpdateTaskInputSchema>;

export const ReorderTasksInputSchema = z.object({
  taskIds: z.array(z.string().min(1)),
});
export type ReorderTasksInput = z.infer<typeof ReorderTasksInputSchema>;

export const DispatchTaskInputSchema = z.object({
  agentTarget: AgentTargetSchema.optional(),
  target: AgentTargetSchema.optional(),
  agentOptions: AgentLaunchOptionsSchema.nullable().optional(),
  workingDir: z.string().nullable().optional(),
  promptOverride: z.string().optional(),
  followUpPrompt: z.string().optional(),
  executionMode: ExecutionModeSchema.optional(),
  resumeSessionId: z.string().trim().min(1).nullable().optional(),
  freshSession: z.boolean().optional(),
});
export type DispatchTaskInput = z.infer<typeof DispatchTaskInputSchema>;

export const TASK_FOCUS_MECHANISMS = [
  'iterm2',
  'terminal',
  'antigravity',
  'tmux',
] as const;
export const TaskFocusMechanismSchema = z.enum(TASK_FOCUS_MECHANISMS);
export type TaskFocusMechanism = z.infer<typeof TaskFocusMechanismSchema>;

export const TaskFocusResponseSchema = z.object({
  focused: z.boolean(),
  mechanism: TaskFocusMechanismSchema,
  session: z.string().nullable().optional(),
  windowId: z.string().nullable().optional(),
  message: z.string(),
});
export type TaskFocusResponse = z.infer<typeof TaskFocusResponseSchema>;

export const SteerTaskInputSchema = z.object({
  message: z.string().min(1),
});
export type SteerTaskInput = z.infer<typeof SteerTaskInputSchema>;
