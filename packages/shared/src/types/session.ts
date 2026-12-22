import { z } from 'zod';
import { AgentLaunchOptionsSchema } from './agent.js';
import { ExecutionModeSchema } from './settings.js';
import { TaskPrioritySchema } from './task.js';

export const EXTERNAL_AGENT_SESSION_STATUSES = ['active', 'idle'] as const;
export const ExternalAgentSessionStatusSchema = z.enum(
  EXTERNAL_AGENT_SESSION_STATUSES,
);
export type ExternalAgentSessionStatus = z.infer<
  typeof ExternalAgentSessionStatusSchema
>;

export const ExternalAgentSessionSchema = z.object({
  id: z.string().min(1),
  profileId: z.string().min(1), // 'antigravity' | 'codex' | 'claude'
  agentName: z.string().min(1),
  title: z.string().min(1),
  preview: z.string().nullable().default(null),
  workingDir: z.string().nullable().default(null),
  updatedAt: z.string(), // ISO 8601
  status: ExternalAgentSessionStatusSchema.default('idle'),
  sizeText: z.string().nullable().default(null),
  alreadyImportedTaskId: z.string().nullable().default(null),
});
export type ExternalAgentSession = z.infer<typeof ExternalAgentSessionSchema>;

export const ExternalAgentSessionsResponseSchema = z.object({
  sessions: z.array(ExternalAgentSessionSchema),
  scannedAt: z.string(),
});
export type ExternalAgentSessionsResponse = z.infer<
  typeof ExternalAgentSessionsResponseSchema
>;

export const ImportExternalSessionInputSchema = z.object({
  sessionId: z.string().trim().min(1),
  profileId: z.string().trim().min(1),
  title: z.string().trim().min(1),
  description: z
    .string()
    .nullable()
    .optional()
    .transform((v) => v ?? ''),
  followUpPrompt: z.string().optional(),
  workingDir: z.string().nullable().optional(),
  priority: TaskPrioritySchema.nullable()
    .optional()
    .transform((v) => v ?? 'normal'),
  agentOptions: AgentLaunchOptionsSchema.nullable().optional(),
  autoDispatch: z
    .boolean()
    .nullable()
    .optional()
    .transform((v) => v ?? false),
  executionMode: ExecutionModeSchema.optional(),
});
export type ImportExternalSessionInput = z.input<
  typeof ImportExternalSessionInputSchema
>;
export type ParsedImportExternalSessionInput = z.output<
  typeof ImportExternalSessionInputSchema
>;
