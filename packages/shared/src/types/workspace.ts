import { z } from 'zod';
import type { AgentProfile } from './agent.js';
import type { ConnectedAgent } from './control.js';
import type { AgentTarget } from './task.js';

export const MCP_CLIENT_TARGET_PREFIX = 'mcp-client:' as const;
export const MCP_AGENT_TARGET_PREFIX = 'mcp:' as const;
export const ANTIGRAVITY_DESKTOP_MCP_TARGET_ID =
  `${MCP_CLIENT_TARGET_PREFIX}antigravity` as const;
export const ANTIGRAVITY_DESKTOP_MCP_LABEL = 'Antigravity 桌面端 (MCP)' as const;
export const ANTIGRAVITY_DESKTOP_MCP_SHORT_LABEL = 'Antigravity 桌面端' as const;

export function extractMcpClientType(agentId: string): string | null {
  if (!agentId.startsWith(MCP_CLIENT_TARGET_PREFIX)) {
    return null;
  }
  const clientType = agentId.slice(MCP_CLIENT_TARGET_PREFIX.length).trim().toLowerCase();
  return clientType.length > 0 ? clientType : null;
}

export function isAntigravityAgent(
  agent: Pick<ConnectedAgent, 'clientType' | 'name'>,
): boolean {
  return (
    /antigravity/i.test(agent.clientType) || /antigravity/i.test(agent.name)
  );
}

export function isAntigravityDesktopMcpTarget(target: AgentTarget): boolean {
  return target.kind === 'mcp' && target.agentId === ANTIGRAVITY_DESKTOP_MCP_TARGET_ID;
}

/**
 * Parses a workspace preset's `defaultAgentProfileId` into a typed `AgentTarget`:
 * - `null` / `undefined` / `""` -> `{ kind: 'none' }`
 * - `'mcp-client:<client>'` (e.g. `'mcp-client:antigravity'`) -> `{ kind: 'mcp', agentId: value }`
 * - `'mcp:<agentId>'` -> `{ kind: 'mcp', agentId }`
 * - plain `'<profileId>'` -> `{ kind: 'cli', profileId: value }`
 */
export function parseWorkspaceDefaultAgent(
  defaultAgentProfileId: string | null | undefined,
): AgentTarget {
  const trimmed = defaultAgentProfileId?.trim() ?? '';
  if (!trimmed) {
    return { kind: 'none' };
  }
  if (trimmed.startsWith(MCP_CLIENT_TARGET_PREFIX)) {
    const clientType = trimmed.slice(MCP_CLIENT_TARGET_PREFIX.length).trim();
    if (!clientType) {
      return { kind: 'none' };
    }
    return { kind: 'mcp', agentId: `${MCP_CLIENT_TARGET_PREFIX}${clientType}` };
  }
  if (trimmed.startsWith(MCP_AGENT_TARGET_PREFIX)) {
    const agentId = trimmed.slice(MCP_AGENT_TARGET_PREFIX.length).trim();
    if (!agentId) {
      return { kind: 'none' };
    }
    return { kind: 'mcp', agentId };
  }
  return { kind: 'cli', profileId: trimmed };
}

/**
 * Formats a workspace preset's `defaultAgentProfileId` into a human-friendly display label.
 */
export function formatWorkspaceDefaultAgentLabel(
  defaultAgentProfileId: string | null | undefined,
  profiles: readonly AgentProfile[] = [],
  connectedAgents: readonly ConnectedAgent[] = [],
): string | null {
  const target = parseWorkspaceDefaultAgent(defaultAgentProfileId);
  if (target.kind === 'none') {
    return null;
  }
  if (target.kind === 'mcp') {
    if (target.agentId === ANTIGRAVITY_DESKTOP_MCP_TARGET_ID) {
      return ANTIGRAVITY_DESKTOP_MCP_LABEL;
    }
    const clientType = extractMcpClientType(target.agentId);
    if (clientType) {
      return `${clientType} (MCP)`;
    }
    return connectedAgents.find((a) => a.id === target.agentId)?.name ?? target.agentId;
  }
  return profiles.find((p) => p.id === target.profileId)?.name ?? target.profileId;
}

export const WORKSPACE_PRESET_COLORS = [
  '#C8553D', // coral-terracotta thread
  '#3D5A80', // indigo dye
  '#588157', // moss green
  '#D4A373', // warm ochre
  '#6D597A', // mulberry plum
  '#4A5759', // stone slate
] as const;

export const DEFAULT_WORKSPACE_COLOR = WORKSPACE_PRESET_COLORS[0];

export const WorkspacePresetSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
  path: z.string().trim().min(1),
  defaultAgentProfileId: z.string().nullable(),
  color: z.string().min(1),
  lastUsedAt: z.string().nullable(),
});
export type WorkspacePreset = z.infer<typeof WorkspacePresetSchema>;

export const CreateWorkspacePresetInputSchema = z.object({
  name: z.string().trim().min(1),
  path: z.string().trim().min(1),
  defaultAgentProfileId: z.string().nullable().default(null),
  color: z.string().min(1).default(DEFAULT_WORKSPACE_COLOR),
  lastUsedAt: z.string().nullable().default(null),
});
export type CreateWorkspacePresetInput = z.input<typeof CreateWorkspacePresetInputSchema>;
export type ParsedCreateWorkspacePresetInput = z.output<
  typeof CreateWorkspacePresetInputSchema
>;

export const UpdateWorkspacePresetInputSchema = z.object({
  name: z.string().trim().min(1).optional(),
  path: z.string().trim().min(1).optional(),
  defaultAgentProfileId: z.string().nullable().optional(),
  color: z.string().min(1).optional(),
  lastUsedAt: z.string().nullable().optional(),
});
export type UpdateWorkspacePresetInput = z.infer<
  typeof UpdateWorkspacePresetInputSchema
>;
