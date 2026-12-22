import { z } from 'zod';
import { AgentProfileSchema } from './agent.js';
import { ConnectedAgentSchema, ControlCommandSchema } from './control.js';
import { AgentRunSchema } from './run.js';
import { AppearanceSettingsSchema } from './settings.js';
import { TaskSchema } from './task.js';
import { WorkspacePresetSchema } from './workspace.js';

export const AppStateSnapshotSchema = z.object({
  tasks: z.array(TaskSchema),
  workspaces: z.array(WorkspacePresetSchema),
  settings: AppearanceSettingsSchema,
  agentProfiles: z.array(AgentProfileSchema),
  runs: z.array(AgentRunSchema),
  connectedAgents: z.array(ConnectedAgentSchema),
  commands: z.array(ControlCommandSchema),
});
export type AppStateSnapshot = z.infer<typeof AppStateSnapshotSchema>;
