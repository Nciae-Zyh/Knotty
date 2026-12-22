import { z } from 'zod';

export const AGENT_RUN_TARGET_KINDS = ['cli', 'mcp'] as const;
export const AgentRunTargetKindSchema = z.enum(AGENT_RUN_TARGET_KINDS);
export type AgentRunTargetKind = z.infer<typeof AgentRunTargetKindSchema>;

export const AGENT_RUN_STATUSES = [
  'running',
  'paused',
  'completed',
  'failed',
  'cancelled',
] as const;
export const AgentRunStatusSchema = z.enum(AGENT_RUN_STATUSES);
export type AgentRunStatus = z.infer<typeof AgentRunStatusSchema>;

const AgentRunBaseSchema = z.object({
  id: z.string().min(1),
  taskId: z.string().min(1),
  targetKind: AgentRunTargetKindSchema,
  targetId: z.string().min(1),
  workingDir: z.string().nullable(),
  pid: z.number().int().nullable(),
  status: AgentRunStatusSchema,
  startedAt: z.string().min(1),
  endedAt: z.string().nullable(),
  exitCode: z.number().int().nullable(),
  error: z.string().nullable(),
  tmuxSession: z.string().nullable().optional(),
  tmuxWindowId: z.string().nullable().optional(),
  tmuxWindowName: z.string().nullable().optional(),
  tmuxPaneId: z.string().nullable().optional(),
  resumeSessionId: z.string().trim().min(1).nullable().optional(),
  sessionProfileId: z.string().trim().min(1).nullable().optional(),
  sessionBoundAt: z.string().min(1).nullable().optional(),
});
export type AgentRun = z.input<typeof AgentRunBaseSchema>;

export const AgentRunSchema = AgentRunBaseSchema.transform(
  (run): AgentRun => ({
    ...run,
    tmuxSession: run.tmuxSession ?? null,
    tmuxWindowId: run.tmuxWindowId ?? null,
    tmuxWindowName: run.tmuxWindowName ?? null,
    tmuxPaneId: run.tmuxPaneId ?? null,
    resumeSessionId: run.resumeSessionId ?? null,
    sessionProfileId: run.sessionProfileId ?? null,
    sessionBoundAt: run.sessionBoundAt ?? null,
  }),
);

export const AGENT_LOG_STREAMS = ['stdout', 'stderr', 'system', 'steer'] as const;
export const AgentLogStreamSchema = z.enum(AGENT_LOG_STREAMS);
export type AgentLogStream = z.infer<typeof AgentLogStreamSchema>;

export const AgentLogEntrySchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  taskId: z.string().min(1),
  stream: AgentLogStreamSchema,
  text: z.string(),
  timestamp: z.string().min(1),
});
export type AgentLogEntry = z.infer<typeof AgentLogEntrySchema>;
