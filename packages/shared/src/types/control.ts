import { z } from 'zod';

export const CONNECTED_AGENT_STATUSES = [
  'idle',
  'busy',
  'paused',
  'disconnected',
] as const;
export const ConnectedAgentStatusSchema = z.enum(CONNECTED_AGENT_STATUSES);
export type ConnectedAgentStatus = z.infer<typeof ConnectedAgentStatusSchema>;

export const ConnectedAgentSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
  clientType: z.string().trim().min(1),
  workingDir: z.string().nullable(),
  capabilities: z.array(z.string()),
  status: ConnectedAgentStatusSchema,
  currentTaskId: z.string().nullable(),
  registeredAt: z.string().min(1),
  lastHeartbeatAt: z.string().min(1),
});
export type ConnectedAgent = z.infer<typeof ConnectedAgentSchema>;

export const CONTROL_COMMAND_TYPES = [
  'dispatch_task',
  'pause',
  'resume',
  'cancel',
  'steer',
  'change_workdir',
] as const;
export const ControlCommandTypeSchema = z.enum(CONTROL_COMMAND_TYPES);
export type ControlCommandType = z.infer<typeof ControlCommandTypeSchema>;

export const CONTROL_COMMAND_STATUSES = [
  'queued',
  'delivered',
  'acked',
  'failed',
  'expired',
] as const;
export const ControlCommandStatusSchema = z.enum(CONTROL_COMMAND_STATUSES);
export type ControlCommandStatus = z.infer<typeof ControlCommandStatusSchema>;

export const ControlCommandResultSchema = z
  .union([z.string(), z.record(z.string(), z.unknown())])
  .nullable();
export type ControlCommandResult = z.infer<typeof ControlCommandResultSchema>;

export const ControlCommandSchema = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1),
  taskId: z.string().nullable(),
  type: ControlCommandTypeSchema,
  payload: z.record(z.string(), z.unknown()),
  status: ControlCommandStatusSchema,
  createdAt: z.string().min(1),
  deliveredAt: z.string().nullable(),
  ackedAt: z.string().nullable(),
  result: ControlCommandResultSchema,
});
export type ControlCommand = z.infer<typeof ControlCommandSchema>;

export const RegisterAgentInputSchema = z.object({
  id: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1),
  clientType: z.string().trim().min(1).default('mcp-client'),
  workingDir: z.string().nullable().default(null),
  capabilities: z.array(z.string()).default([]),
});
export type RegisterAgentInput = z.input<typeof RegisterAgentInputSchema>;
export type ParsedRegisterAgentInput = z.output<typeof RegisterAgentInputSchema>;

export const AgentHeartbeatInputSchema = z.object({
  status: ConnectedAgentStatusSchema.optional(),
  currentTaskId: z.string().nullable().optional(),
  workingDir: z.string().nullable().optional(),
  capabilities: z.array(z.string()).optional(),
});
export type AgentHeartbeatInput = z.infer<typeof AgentHeartbeatInputSchema>;

export const CreateControlCommandInputSchema = z.object({
  agentId: z.string().min(1),
  taskId: z.string().nullable().default(null),
  type: ControlCommandTypeSchema,
  payload: z.record(z.string(), z.unknown()).default({}),
});
export type CreateControlCommandInput = z.input<typeof CreateControlCommandInputSchema>;
export type ParsedCreateControlCommandInput = z.output<
  typeof CreateControlCommandInputSchema
>;

export const AckControlCommandInputSchema = z.object({
  status: z.enum(['acked', 'failed']).default('acked'),
  result: ControlCommandResultSchema.default(null),
});
export type AckControlCommandInput = z.input<typeof AckControlCommandInputSchema>;
export type ParsedAckControlCommandInput = z.output<typeof AckControlCommandInputSchema>;
