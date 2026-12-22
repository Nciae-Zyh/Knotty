import {
  AgentActivityStateSchema,
  AgentLaunchOptionsSchema,
  AgentLogStreamSchema,
  AgentTargetSchema,
  AppLanguageSchema,
  ConnectedAgentStatusSchema,
  ControlCommandResultSchema,
  CORD_OPACITY_MAX,
  CORD_OPACITY_MIN,
  DEFAULT_COMMAND_POLL_TIMEOUT_MS,
  DockEdgeSchema,
  ExecutionModeSchema,
  KnotLayoutSchema,
  PANEL_OPACITY_MAX,
  PANEL_OPACITY_MIN,
  PanelWidthModeSchema,
  TaskPrioritySchema,
  TaskStatusSchema,
  ThemeSchema,
  toKnotDescriptor,
  type ControlCommand,
  type Task,
  type UpdateTaskInput,
} from '@knotty/shared';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { KnottyBridgeClient } from './bridge-client.js';

export const KNOTTY_MCP_SERVER_NAME = 'knotty-mcp';
export const KNOTTY_MCP_SERVER_VERSION = '0.1.0';

export const KNOTTY_MCP_TOOL_NAMES = [
  'list_tasks',
  'create_task',
  'update_task',
  'tie_knot',
  'untie_knot',
  'delete_task',
  'clear_completed',
  'list_workspaces',
  'upsert_workspace',
  'update_appearance',
  'list_agents',
  'list_external_sessions',
  'import_external_session',
  'dispatch_task_to_agent',
  'control_agent',
  'focus_task',
  'register_agent_session',
  'heartbeat_agent_session',
  'wait_for_command',
  'ack_command',
  'report_agent_progress',
] as const;

export const KNOTTY_MCP_RESOURCE_URIS = {
  tasks: 'knotty://tasks',
  agents: 'knotty://agents',
  workspaces: 'knotty://workspaces',
  settings: 'knotty://settings',
} as const;

export const KNOTTY_MCP_PROMPT_NAMES = [
  'knotty_work_next',
  'knotty_listen_loop',
] as const;

const MAX_WAIT_FOR_COMMAND_MS = 55_000;

function okToolResult<T extends Record<string, unknown>>(
  summary: string,
  data: T,
): CallToolResult {
  return {
    content: [
      {
        type: 'text',
        text: `${summary}\n\n${JSON.stringify(data, null, 2)}`,
      },
    ],
    structuredContent: data,
  };
}

function errorToolResult(message: string): CallToolResult {
  return {
    content: [
      {
        type: 'text',
        text: message,
      },
    ],
    isError: true,
  };
}

function formatTaskLine(task: Task): string {
  const priorityTag = task.priority === 'high' ? ' [HIGH]' : '';
  const dirTag = task.workingDir ? ` (${task.workingDir})` : '';
  const progressTag = task.progress !== null ? ` ${task.progress}%` : '';
  return `- [${task.status}]${priorityTag} ${task.title} (id: ${task.id}${dirTag}${progressTag})`;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result as Partial<T>;
}

export function createKnottyMcpServer(client: KnottyBridgeClient): McpServer {
  const server = new McpServer({
    name: KNOTTY_MCP_SERVER_NAME,
    version: KNOTTY_MCP_SERVER_VERSION,
  });

  // ---------------------------------------------------------------------------
  // MCP Tools (21 tools)
  // ---------------------------------------------------------------------------

  server.registerTool(
    'list_tasks',
    {
      title: 'List Knotty Tasks',
      description:
        'List tasks/knots currently tied on the Knotty cord, optionally filtered by status, priority, or workingDir.',
      inputSchema: {
        status: TaskStatusSchema.optional().describe(
          'Filter by task status: pending, in_progress, completed, paused, or failed.',
        ),
        priority: TaskPrioritySchema.optional().describe(
          'Filter by task priority: normal or high.',
        ),
        workingDir: z
          .string()
          .optional()
          .describe('Filter by exact working directory path.'),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const tasks = await client.listTasks({
        status: args.status,
        priority: args.priority,
        workingDir: args.workingDir,
      });
      const knots = tasks.map(toKnotDescriptor);
      const summary =
        tasks.length === 0
          ? 'No tasks found matching the filter.'
          : `Found ${tasks.length} task(s):\n${tasks.map(formatTaskLine).join('\n')}`;
      return okToolResult(summary, {
        count: tasks.length,
        tasks,
        knots,
      });
    },
  );

  server.registerTool(
    'create_task',
    {
      title: 'Create Knotty Task',
      description:
        'Create a new task/knot on the Knotty cord with optional priority, workingDir, agentTarget, agentOptions, and autoDispatch.',
      inputSchema: {
        title: z.string().trim().min(1).describe('Short task title shown on the Knotty card.'),
        description: z
          .string()
          .optional()
          .describe('Detailed task instructions or prompt for an agent.'),
        priority: TaskPrioritySchema.optional().describe(
          'Priority level: normal (default) or high (coral-red thread accent).',
        ),
        workingDir: z
          .string()
          .nullable()
          .optional()
          .describe('Absolute directory path where work for this task should run.'),
        agentTarget: AgentTargetSchema.optional().describe(
          'Optional target agent: { kind: "none" }, { kind: "cli", profileId }, or { kind: "mcp", agentId }.',
        ),
        agentOptions: AgentLaunchOptionsSchema.nullable()
          .optional()
          .describe(
            'Optional per-task agent launch options (model, effort, permissionMode, workflow, extraFlags).',
          ),
        resumeSessionId: z
          .string()
          .trim()
          .min(1)
          .nullable()
          .optional()
          .describe(
            'Optional external CLI conversation/session ID to resume when dispatching this task.',
          ),
        autoDispatch: z
          .boolean()
          .optional()
          .describe('When true, immediately dispatch the created task to its agentTarget.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      const payload = stripUndefined({
        title: args.title,
        description: args.description,
        priority: args.priority,
        workingDir: args.workingDir,
        agentTarget: args.agentTarget,
        agentOptions: args.agentOptions,
        resumeSessionId: args.resumeSessionId,
        autoDispatch: args.autoDispatch,
      }) as Parameters<KnottyBridgeClient['createTask']>[0];
      const result = await client.createTask(payload);
      const knot = toKnotDescriptor(result.task);
      const dispatchedNote = result.run
        ? ` and started local run ${result.run.id}`
        : result.command
          ? ` and queued MCP command ${result.command.id}`
          : '';
      return okToolResult(
        `Created knot "${result.task.title}" (${result.task.id})${dispatchedNote}.`,
        {
          task: result.task,
          knot,
          run: result.run ?? null,
          command: result.command ?? null,
        },
      );
    },
  );

  server.registerTool(
    'update_task',
    {
      title: 'Update Knotty Task',
      description:
        'Update properties of an existing Knotty task/knot (title, description, priority, status, workingDir, agentTarget, progress, progressNote).',
      inputSchema: {
        id: z.string().min(1).describe('ID of the task to update.'),
        title: z.string().trim().min(1).optional().describe('Updated task title.'),
        description: z.string().optional().describe('Updated task description.'),
        priority: TaskPrioritySchema.optional().describe('Updated priority: normal or high.'),
        status: TaskStatusSchema.optional().describe(
          'Updated status: pending, in_progress, completed, paused, or failed.',
        ),
        workingDir: z
          .string()
          .nullable()
          .optional()
          .describe('Updated working directory path (or null to clear).'),
        agentTarget: AgentTargetSchema.optional().describe('Updated target agent binding.'),
        agentOptions: AgentLaunchOptionsSchema.nullable()
          .optional()
          .describe(
            'Updated per-task agent launch options (model, effort, permissionMode, workflow, extraFlags) or null to clear.',
          ),
        resumeSessionId: z
          .string()
          .trim()
          .min(1)
          .nullable()
          .optional()
          .describe('Updated external session ID to resume (or null to clear).'),
        sessionProfileId: z
          .string()
          .trim()
          .min(1)
          .nullable()
          .optional()
          .describe('CLI profile or MCP target ID owning resumeSessionId (or null to clear).'),
        initialPromptDispatched: z
          .boolean()
          .optional()
          .describe('Whether the initial task prompt has already been dispatched into the bound session.'),
        agentActivity: AgentActivityStateSchema.optional().describe(
          'Live inner-agent activity state: idle, working, needs_input, or turn_completed.',
        ),
        agentActivityDetail: z
          .string()
          .nullable()
          .optional()
          .describe('Concise 1-line summary of what the agent is currently running, asking, or finished.'),
        progress: z
          .number()
          .min(0)
          .max(100)
          .nullable()
          .optional()
          .describe('Progress percentage (0 to 100) or null.'),
        progressNote: z
          .string()
          .nullable()
          .optional()
          .describe('Short status note shown on the live task card.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const { id, ...rest } = args;
      const patch = stripUndefined(rest) as UpdateTaskInput;
      const task = await client.updateTask(id, patch);
      return okToolResult(`Updated task "${task.title}" (${task.id}) — status: ${task.status}.`, {
        task,
        knot: toKnotDescriptor(task),
      });
    },
  );

  server.registerTool(
    'tie_knot',
    {
      title: 'Tie Knot (Complete Task)',
      description:
        'Mark a Knotty task completed — cinching its knot tight on the desktop cord — with an optional completion note.',
      inputSchema: {
        id: z.string().min(1).describe('ID of the task to mark completed.'),
        note: z
          .string()
          .optional()
          .describe('Optional completion summary recorded as progressNote.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const patch: UpdateTaskInput = {
        status: 'completed',
        progress: 100,
        completedAt: new Date().toISOString(),
        ...(args.note !== undefined ? { progressNote: args.note } : {}),
      };
      const task = await client.updateTask(args.id, patch);
      return okToolResult(`Tied knot "${task.title}" (${task.id}) — completed.`, {
        task,
        knot: toKnotDescriptor(task),
      });
    },
  );

  server.registerTool(
    'untie_knot',
    {
      title: 'Untie Knot (Reopen Task)',
      description:
        'Reopen a completed or paused Knotty task back to pending (open loop on the cord).',
      inputSchema: {
        id: z.string().min(1).describe('ID of the task to reopen back to pending.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const task = await client.updateTask(args.id, {
        status: 'pending',
        completedAt: null,
        progress: null,
      });
      return okToolResult(`Untied knot "${task.title}" (${task.id}) — reopened to pending.`, {
        task,
        knot: toKnotDescriptor(task),
      });
    },
  );

  server.registerTool(
    'delete_task',
    {
      title: 'Delete Knotty Task',
      description: 'Permanently delete a task/knot from the Knotty cord.',
      inputSchema: {
        id: z.string().min(1).describe('ID of the task to delete.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const result = await client.deleteTask(args.id);
      return okToolResult(`Deleted task ${result.id}.`, {
        deleted: result.deleted,
        id: result.id,
      });
    },
  );

  server.registerTool(
    'clear_completed',
    {
      title: 'Clear Completed Knots (Scissors)',
      description:
        'Scissors action: remove all completed knots from the Knotty cord and return the cleared IDs.',
      inputSchema: {},
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const result = await client.clearCompletedTasks();
      return okToolResult(
        `Cleared ${result.clearedIds.length} completed knot(s); ${result.remainingCount} task(s) remaining.`,
        {
          clearedIds: result.clearedIds,
          clearedCount: result.clearedIds.length,
          remainingCount: result.remainingCount,
        },
      );
    },
  );

  server.registerTool(
    'list_workspaces',
    {
      title: 'List Workspace Presets',
      description: 'List saved project working-directory presets configured in Knotty.',
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const workspaces = await client.listWorkspaces();
      const summary =
        workspaces.length === 0
          ? 'No workspace presets saved yet.'
          : `Found ${workspaces.length} workspace preset(s):\n${workspaces
              .map((ws) => `- ${ws.name}: ${ws.path} (id: ${ws.id})`)
              .join('\n')}`;
      return okToolResult(summary, {
        count: workspaces.length,
        workspaces,
      });
    },
  );

  server.registerTool(
    'upsert_workspace',
    {
      title: 'Create or Update Workspace Preset',
      description:
        'Create a new saved workspace working-directory preset or update an existing one (by id or matching path).',
      inputSchema: {
        id: z
          .string()
          .min(1)
          .optional()
          .describe('Existing workspace ID to update. Omit to create or match by path.'),
        name: z.string().trim().min(1).describe('Human-friendly workspace display name.'),
        path: z.string().trim().min(1).describe('Absolute filesystem path for this workspace.'),
        defaultAgentProfileId: z
          .string()
          .nullable()
          .optional()
          .describe('Optional default CLI agent profile ID for tasks in this workspace.'),
        color: z
          .string()
          .min(1)
          .optional()
          .describe('Optional badge hex color (e.g. #C8553D).'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      if (args.id) {
        const workspace = await client.updateWorkspace(
          args.id,
          stripUndefined({
            name: args.name,
            path: args.path,
            defaultAgentProfileId: args.defaultAgentProfileId,
            color: args.color,
          }),
        );
        return okToolResult(`Updated workspace "${workspace.name}" (${workspace.path}).`, {
          action: 'updated',
          workspace,
        });
      }

      const existingWorkspaces = await client.listWorkspaces();
      const normalizedPath = args.path.replace(/\/+$/, '') || args.path;
      const existing = existingWorkspaces.find(
        (ws) => (ws.path.replace(/\/+$/, '') || ws.path) === normalizedPath,
      );

      if (existing) {
        const workspace = await client.updateWorkspace(
          existing.id,
          stripUndefined({
            name: args.name,
            path: args.path,
            defaultAgentProfileId: args.defaultAgentProfileId,
            color: args.color,
          }),
        );
        return okToolResult(`Updated workspace "${workspace.name}" (${workspace.path}).`, {
          action: 'updated',
          workspace,
        });
      }

      const workspace = await client.createWorkspace(
        stripUndefined({
          name: args.name,
          path: args.path,
          defaultAgentProfileId: args.defaultAgentProfileId,
          color: args.color,
        }) as Parameters<KnottyBridgeClient['createWorkspace']>[0],
      );
      return okToolResult(`Created workspace "${workspace.name}" (${workspace.path}).`, {
        action: 'created',
        workspace,
      });
    },
  );

  server.registerTool(
    'update_appearance',
    {
      title: 'Update Knotty Appearance & Opacity',
      description:
        'Adjust Knotty desktop widget appearance and execution settings in real time, including cord opacity (0.1–1.0), glass panel opacity (0.3–1.0), panelWidthMode (wide or compact), hover auto-boost, dock edge, knot layout, sound, theme, language (en or zh-CN), defaultWorkingDir, and CLI executionMode (tmux or background).',
      inputSchema: {
        cordOpacity: z
          .number()
          .min(CORD_OPACITY_MIN)
          .max(CORD_OPACITY_MAX)
          .optional()
          .describe('Hanging cord and knots opacity (0.1 to 1.0).'),
        panelOpacity: z
          .number()
          .min(PANEL_OPACITY_MIN)
          .max(PANEL_OPACITY_MAX)
          .optional()
          .describe('Expanded frosted-glass card opacity (0.3 to 1.0).'),
        hoverOpacityBoost: z
          .boolean()
          .optional()
          .describe('Whether hovering the cord temporarily boosts opacity.'),
        hoverOpacityTarget: z
          .number()
          .min(CORD_OPACITY_MIN)
          .max(CORD_OPACITY_MAX)
          .optional()
          .describe('Target opacity when hovered (0.1 to 1.0).'),
        dockEdge: DockEdgeSchema.optional().describe('Screen edge to dock the cord: right or left.'),
        knotLayout: KnotLayoutSchema.optional().describe(
          'Knot ordering along the cord: settled-bottom, settled-top, or chronological.',
        ),
        soundEnabled: z.boolean().optional().describe('Enable or disable tactile knot sound cues.'),
        theme: ThemeSchema.optional().describe('Widget color theme: light, dark, or system.'),
        defaultWorkingDir: z
          .string()
          .optional()
          .describe('Default working directory path used when tasks omit workingDir.'),
        executionMode: ExecutionModeSchema.optional().describe(
          'CLI task execution mode: "tmux" (interactive tmux window, default) or "background" (headless subprocess).',
        ),
        panelWidthMode: PanelWidthModeSchema.optional().describe(
          'Expanded panel width mode: "wide" (640pt, default) or "compact".',
        ),
        language: AppLanguageSchema.optional().describe(
          'UI display language: "en" (English, default) or "zh-CN" (Simplified Chinese).',
        ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const patch = stripUndefined(args);
      const settings = await client.updateSettings(patch);
      return okToolResult(
        `Updated Knotty appearance (cordOpacity=${settings.cordOpacity}, panelOpacity=${settings.panelOpacity}, panelWidthMode=${settings.panelWidthMode}, dockEdge=${settings.dockEdge}, theme=${settings.theme}, language=${settings.language}, executionMode=${settings.executionMode}).`,
        { settings },
      );
    },
  );

  server.registerTool(
    'list_agents',
    {
      title: 'List Local CLI & Connected MCP Agents',
      description:
        'List all available local CLI agent profiles (with PATH detection status) and live connected external MCP agents.',
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const [profiles, agents] = await Promise.all([
        client.listAgentProfiles(),
        client.listAgents(),
      ]);
      const detectedProfileCount = profiles.filter((p) => p.detected).length;
      const summary = `Found ${profiles.length} CLI profile(s) (${detectedProfileCount} detected) and ${agents.length} connected MCP agent(s).`;
      return okToolResult(summary, {
        profiles,
        agents,
        summary: {
          profileCount: profiles.length,
          detectedProfileCount,
          connectedAgentCount: agents.length,
        },
      });
    },
  );

  server.registerTool(
    'list_external_sessions',
    {
      title: 'List Historical External Agent Sessions',
      description:
        'Discover local historical conversations from Antigravity (agy), OpenAI Codex, and Claude Code so they can be imported as Knotty tasks and resumed seamlessly.',
      inputSchema: {
        profileId: z
          .enum(['all', 'antigravity', 'codex', 'claude'])
          .optional()
          .describe('Filter by agent profile: all (default), antigravity, codex, or claude.'),
        query: z
          .string()
          .optional()
          .describe('Optional case-insensitive substring matching title, preview, workingDir, or session ID.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe('Maximum number of sessions to return (default 40, max 100).'),
      },
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const response = await client.listExternalSessions({
        profileId: args.profileId,
        query: args.query,
        limit: args.limit,
      });
      const summary =
        response.sessions.length === 0
          ? 'No external historical agent sessions found matching the filter.'
          : `Found ${response.sessions.length} historical session(s):\n${response.sessions
              .map((s) => {
                const importedTag = s.alreadyImportedTaskId
                  ? ` [imported -> ${s.alreadyImportedTaskId}]`
                  : '';
                const dirTag = s.workingDir ? ` (${s.workingDir})` : '';
                return `- [${s.profileId}${s.status === 'active' ? ':active' : ''}] ${s.title} (id: ${s.id}${dirTag}${importedTag})`;
              })
              .join('\n')}`;
      return okToolResult(summary, {
        count: response.sessions.length,
        sessions: response.sessions,
        scannedAt: response.scannedAt,
      });
    },
  );

  server.registerTool(
    'import_external_session',
    {
      title: 'Import Historical Agent Session as Knotty Task',
      description:
        'Import an existing Antigravity, Codex, or Claude Code conversation into Knotty as a task linked to its resumeSessionId, optionally resuming it immediately in tmux.',
      inputSchema: {
        sessionId: z.string().trim().min(1).describe('Historical session/conversation ID to import.'),
        profileId: z
          .string()
          .trim()
          .min(1)
          .describe('Target CLI profile ID (e.g. "antigravity", "codex", "claude").'),
        title: z.string().trim().min(1).describe('Task title shown on the Knotty cord.'),
        description: z
          .string()
          .optional()
          .describe(
            'Optional follow-up instruction to send when resuming. Leave empty to open/resume the conversation cleanly without sending a duplicate prompt.',
          ),
        followUpPrompt: z
          .string()
          .optional()
          .describe(
            'Optional explicit follow-up instruction to inject when autoDispatch is true.',
          ),
        workingDir: z
          .string()
          .nullable()
          .optional()
          .describe('Optional working directory path (falls back to Knotty defaultWorkingDir).'),
        priority: TaskPrioritySchema.optional().describe('Priority level: normal (default) or high.'),
        agentOptions: AgentLaunchOptionsSchema.nullable()
          .optional()
          .describe('Optional per-task agent launch options (model, effort, permissionMode, workflow, extraFlags).'),
        autoDispatch: z
          .boolean()
          .optional()
          .describe('When true, immediately dispatch and resume the session in tmux.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      const result = await client.importExternalSession(
        stripUndefined({
          sessionId: args.sessionId,
          profileId: args.profileId,
          title: args.title,
          description: args.description,
          followUpPrompt: args.followUpPrompt,
          workingDir: args.workingDir,
          priority: args.priority,
          agentOptions: args.agentOptions,
          autoDispatch: args.autoDispatch,
        }) as Parameters<KnottyBridgeClient['importExternalSession']>[0],
      );
      const knot = toKnotDescriptor(result.task);
      const resumedNote = result.run
        ? ` and resumed in run ${result.run.id}`
        : '';
      return okToolResult(
        `Imported ${args.profileId} session ${args.sessionId} as knot "${result.task.title}" (${result.task.id})${resumedNote}.`,
        {
          task: result.task,
          knot,
          run: result.run ?? null,
          command: result.command ?? null,
        },
      );
    },
  );

  server.registerTool(
    'dispatch_task_to_agent',
    {
      title: 'Dispatch Task to Agent',
      description:
        'Assign and dispatch a Knotty task to either a local CLI agent profile or a connected external MCP agent, optionally overriding workingDir, agentOptions, or prompt.',
      inputSchema: {
        taskId: z.string().min(1).describe('ID of the task to dispatch.'),
        workingDir: z
          .string()
          .nullable()
          .optional()
          .describe('Optional working directory override for this dispatch.'),
        agentTarget: AgentTargetSchema.optional().describe(
          'Optional agent target override: { kind: "cli", profileId } or { kind: "mcp", agentId }.',
        ),
        agentOptions: AgentLaunchOptionsSchema.nullable()
          .optional()
          .describe(
            'Optional per-task agent launch options override (model, effort, permissionMode, workflow, extraFlags).',
          ),
        promptOverride: z
          .string()
          .optional()
          .describe('Optional custom prompt override sent to the agent.'),
        followUpPrompt: z
          .string()
          .optional()
          .describe(
            'Optional explicit new follow-up instruction to inject when resuming an existing session or reusing a live window.',
          ),
        executionMode: ExecutionModeSchema.optional().describe(
          'Optional CLI execution mode override for this dispatch: "tmux" or "background".',
        ),
        resumeSessionId: z
          .string()
          .trim()
          .min(1)
          .nullable()
          .optional()
          .describe('Optional external CLI session ID to resume for this dispatch.'),
        freshSession: z
          .boolean()
          .optional()
          .describe(
            'When true, start a brand-new conversation (clears remembered session ID and injects a fresh prompt).',
          ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      const result = await client.dispatchTask(
        args.taskId,
        stripUndefined({
          workingDir: args.workingDir,
          agentTarget: args.agentTarget,
          agentOptions: args.agentOptions,
          promptOverride: args.promptOverride,
          followUpPrompt: args.followUpPrompt,
          executionMode: args.executionMode,
          resumeSessionId: args.resumeSessionId,
          freshSession: args.freshSession,
        }),
      );
      const targetSummary = result.run
        ? `local CLI run ${result.run.id} (${result.run.targetId})`
        : result.command
          ? `MCP agent ${result.command.agentId} (command ${result.command.id})`
          : result.task.agentTarget.kind;
      return okToolResult(
        `Dispatched task "${result.task.title}" (${result.task.id}) to ${targetSummary}.`,
        {
          task: result.task,
          run: result.run ?? null,
          command: result.command ?? null,
        },
      );
    },
  );

  server.registerTool(
    'control_agent',
    {
      title: 'Reverse-Control Running Task or Connected Agent',
      description:
        'Send a reverse-control directive (pause, resume, cancel, steer, change_workdir) to a running task (local CLI or MCP) or directly to a connected external MCP agent.',
      inputSchema: {
        taskId: z
          .string()
          .min(1)
          .optional()
          .describe('Task ID to control (routes to its CLI run or bound MCP agent).'),
        agentId: z
          .string()
          .min(1)
          .optional()
          .describe('Connected MCP agent ID to receive the reverse-control command directly.'),
        action: z
          .enum(['pause', 'resume', 'cancel', 'steer', 'change_workdir'])
          .describe('Control action to perform.'),
        instruction: z
          .string()
          .optional()
          .describe('Steering instruction text (required when action is "steer").'),
        workingDir: z
          .string()
          .optional()
          .describe('New working directory path (required when action is "change_workdir").'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      if (!args.taskId && !args.agentId) {
        return errorToolResult('Provide at least one of "taskId" or "agentId" to control_agent.');
      }

      if (args.action === 'steer' && (!args.instruction || !args.instruction.trim())) {
        return errorToolResult('The "instruction" field is required when action is "steer".');
      }

      if (args.action === 'change_workdir' && (!args.workingDir || !args.workingDir.trim())) {
        return errorToolResult(
          'The "workingDir" field is required when action is "change_workdir".',
        );
      }

      // Direct reverse-control targeting a connected external MCP agent
      if (args.agentId) {
        const payload: Record<string, unknown> = {};
        if (args.action === 'steer') {
          const text = args.instruction!.trim();
          payload.message = text;
          payload.instruction = text;
        } else if (args.action === 'change_workdir') {
          payload.workingDir = args.workingDir!.trim();
        }

        const command = await client.sendAgentCommand(args.agentId, {
          type: args.action,
          taskId: args.taskId ?? null,
          payload,
        });

        let updatedTask: Task | null = null;
        if (args.action === 'change_workdir' && args.taskId) {
          updatedTask = await client.updateTask(args.taskId, {
            workingDir: args.workingDir!.trim(),
          });
        }

        return okToolResult(
          `Queued "${args.action}" reverse-control command (${command.id}) for agent ${args.agentId}.`,
          {
            action: args.action,
            agentId: args.agentId,
            task: updatedTask,
            run: null,
            command,
          },
        );
      }

      // Task-level reverse-control (daemon routes to local CLI AgentRunner or bound MCP agent)
      const taskId = args.taskId!;
      if (args.action === 'change_workdir') {
        const nextWorkingDir = args.workingDir!.trim();
        const task = await client.updateTask(taskId, { workingDir: nextWorkingDir });
        let command: ControlCommand | null = null;
        if (task.agentTarget.kind === 'mcp') {
          command = await client.sendAgentCommand(task.agentTarget.agentId, {
            type: 'change_workdir',
            taskId: task.id,
            payload: { workingDir: nextWorkingDir },
          });
        }
        return okToolResult(
          `Updated workingDir for task "${task.title}" (${task.id}) to ${nextWorkingDir}${
            command ? ` and notified MCP agent ${command.agentId}` : ''
          }.`,
          {
            action: args.action,
            task,
            run: null,
            command,
          },
        );
      }

      let result;
      switch (args.action) {
        case 'pause':
          result = await client.pauseTask(taskId);
          break;
        case 'resume':
          result = await client.resumeTask(taskId);
          break;
        case 'cancel':
          result = await client.cancelTask(taskId);
          break;
        case 'steer':
          result = await client.steerTask(taskId, { message: args.instruction!.trim() });
          break;
      }

      return okToolResult(
        `Applied "${args.action}" to task "${result.task.title}" (${result.task.id}) — status: ${result.task.status}.`,
        {
          action: args.action,
          task: result.task,
          run: result.run ?? null,
          command: result.command ?? null,
        },
      );
    },
  );

  server.registerTool(
    'focus_task',
    {
      title: 'Focus Task Interactive Window or App',
      description:
        'Focus the interactive tmux window (via iTerm2 or Terminal.app) for a CLI task, or activate Antigravity Desktop for an Antigravity MCP task. Also works after a tmux task completes while its window remains open.',
      inputSchema: {
        taskId: z.string().min(1).describe('ID of the task whose window or app should be focused.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      const result = await client.focusTask(args.taskId);
      return okToolResult(result.message, {
        ...result,
        taskId: args.taskId,
      });
    },
  );

  server.registerTool(
    'register_agent_session',
    {
      title: 'Register External MCP Agent Session',
      description:
        'Register this external MCP agent in Knotty so users see it on the desktop widget and can dispatch tasks or send reverse-control commands (pause, resume, steer, cancel, change_workdir) to it.',
      inputSchema: {
        id: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('Optional stable agent session ID (auto-generated if omitted).'),
        name: z
          .string()
          .trim()
          .min(1)
          .describe('Display name shown in the Knotty desktop Agents drawer.'),
        clientType: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('Client host identifier (e.g. "claude-code", "cursor", "antigravity").'),
        workingDir: z
          .string()
          .nullable()
          .optional()
          .describe('Current working directory of this agent session.'),
        capabilities: z
          .array(z.string())
          .optional()
          .describe('Supported reverse-control capabilities (e.g. dispatch_task, steer, pause).'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const agent = await client.registerAgent(
        stripUndefined({
          id: args.id,
          name: args.name,
          clientType: args.clientType,
          workingDir: args.workingDir,
          capabilities: args.capabilities,
        }) as Parameters<KnottyBridgeClient['registerAgent']>[0],
      );
      return okToolResult(
        `Registered MCP agent "${agent.name}" (agentId: ${agent.id}). Call wait_for_command with this agentId to receive reverse-control directives from Knotty.`,
        { agent },
      );
    },
  );

  server.registerTool(
    'heartbeat_agent_session',
    {
      title: 'Send Agent Session Heartbeat',
      description:
        'Keep a registered MCP agent session alive in Knotty and report its current status, workingDir, or currentTaskId.',
      inputSchema: {
        agentId: z.string().min(1).describe('Registered agent session ID.'),
        status: ConnectedAgentStatusSchema.optional().describe(
          'Current agent status: idle, busy, paused, or disconnected.',
        ),
        workingDir: z
          .string()
          .nullable()
          .optional()
          .describe('Current working directory path of the agent.'),
        currentTaskId: z
          .string()
          .nullable()
          .optional()
          .describe('Task ID currently being executed (or null when idle).'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const agent = await client.heartbeatAgent(
        args.agentId,
        stripUndefined({
          status: args.status,
          workingDir: args.workingDir,
          currentTaskId: args.currentTaskId,
        }),
      );
      return okToolResult(
        `Heartbeat recorded for agent "${agent.name}" (${agent.id}) — status: ${agent.status}.`,
        { agent },
      );
    },
  );

  server.registerTool(
    'wait_for_command',
    {
      title: 'Wait for Reverse-Control Command',
      description:
        'Long-poll Knotty for pending reverse-control commands (dispatch_task, pause, resume, steer, cancel, change_workdir) issued from the Knotty UI or another client.',
      inputSchema: {
        agentId: z.string().min(1).describe('Registered agent session ID to poll commands for.'),
        timeoutMs: z
          .number()
          .int()
          .min(100)
          .max(MAX_WAIT_FOR_COMMAND_MS)
          .optional()
          .describe(
            `Long-poll wait duration in milliseconds (default ${DEFAULT_COMMAND_POLL_TIMEOUT_MS}, max ${MAX_WAIT_FOR_COMMAND_MS}).`,
          ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args, extra) => {
      const timeoutMs = args.timeoutMs ?? DEFAULT_COMMAND_POLL_TIMEOUT_MS;
      const commands = await client.pollAgentCommands(args.agentId, timeoutMs, extra.signal);
      const summary =
        commands.length === 0
          ? `No commands received for agent ${args.agentId} within ${timeoutMs}ms (timed out).`
          : `Received ${commands.length} command(s) for agent ${args.agentId}: ${commands
              .map((cmd) => `${cmd.type} (${cmd.id})`)
              .join(', ')}.`;
      return okToolResult(summary, {
        agentId: args.agentId,
        timedOut: commands.length === 0,
        count: commands.length,
        commands,
      });
    },
  );

  server.registerTool(
    'ack_command',
    {
      title: 'Acknowledge Reverse-Control Command',
      description:
        'Acknowledge receipt and outcome ("acked" or "failed") of a reverse-control command returned by wait_for_command.',
      inputSchema: {
        commandId: z.string().min(1).describe('ID of the ControlCommand to acknowledge.'),
        status: z
          .enum(['acked', 'failed'])
          .describe('Outcome status: "acked" on success or "failed" if unable to apply.'),
        result: ControlCommandResultSchema.optional().describe(
          'Optional string message or structured JSON object describing the outcome.',
        ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const response = await client.ackCommand(args.commandId, {
        status: args.status,
        result: args.result ?? null,
      });
      return okToolResult(
        `Marked command ${response.command.id} (${response.command.type}) as ${response.command.status}.`,
        {
          command: response.command,
          task: response.task ?? null,
        },
      );
    },
  );

  server.registerTool(
    'report_agent_progress',
    {
      title: 'Report Live Task Progress & Logs',
      description:
        'Stream live progress percentage (0–100), status note, status transition, and log line directly onto a Knotty desktop task card.',
      inputSchema: {
        taskId: z.string().min(1).describe('ID of the task to update.'),
        progress: z
          .number()
          .min(0)
          .max(100)
          .nullable()
          .optional()
          .describe('Progress percentage (0–100) or null.'),
        progressNote: z
          .string()
          .nullable()
          .optional()
          .describe('Concise progress message displayed on the Knotty card.'),
        status: TaskStatusSchema.optional().describe(
          'Optional updated task status (e.g. in_progress, paused, completed, failed).',
        ),
        agentActivity: AgentActivityStateSchema.optional().describe(
          'Optional live inner-agent activity state: idle, working, needs_input, or turn_completed.',
        ),
        agentActivityDetail: z
          .string()
          .nullable()
          .optional()
          .describe(
            'Optional concise 1-line description of current action, question awaiting user input, or completed milestone.',
          ),
        log: z
          .string()
          .optional()
          .describe('Optional log line appended to the task live console.'),
        stream: AgentLogStreamSchema.optional().describe(
          'Optional log stream channel: stdout, stderr, system, or steer.',
        ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      const { taskId, ...rest } = args;
      const task = await client.reportTaskProgress(taskId, stripUndefined(rest));
      const progressText = task.progress !== null ? `${task.progress}%` : 'n/a';
      return okToolResult(
        `Reported progress on "${task.title}" (${task.id}): status=${task.status}, progress=${progressText}.`,
        {
          task,
          knot: toKnotDescriptor(task),
        },
      );
    },
  );

  // ---------------------------------------------------------------------------
  // MCP Resources (4 resources)
  // ---------------------------------------------------------------------------

  server.registerResource(
    'knotty-tasks',
    KNOTTY_MCP_RESOURCE_URIS.tasks,
    {
      title: 'Knotty Tasks & Knots',
      description: 'Live JSON snapshot of all tasks and their knot visual states on the cord.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const tasks = await client.listTasks();
      const payload = {
        tasks,
        knots: tasks.map(toKnotDescriptor),
        count: tasks.length,
        updatedAt: new Date().toISOString(),
      };
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(payload, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    'knotty-agents',
    KNOTTY_MCP_RESOURCE_URIS.agents,
    {
      title: 'Knotty CLI & Connected MCP Agents',
      description: 'Live JSON listing of local CLI agent profiles and connected external MCP agents.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const [profiles, agents] = await Promise.all([
        client.listAgentProfiles(),
        client.listAgents(),
      ]);
      const payload = {
        profiles,
        agents,
        updatedAt: new Date().toISOString(),
      };
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(payload, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    'knotty-workspaces',
    KNOTTY_MCP_RESOURCE_URIS.workspaces,
    {
      title: 'Knotty Workspace Presets',
      description: 'Saved project working-directory presets configured in Knotty.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const workspaces = await client.listWorkspaces();
      const payload = {
        workspaces,
        count: workspaces.length,
        updatedAt: new Date().toISOString(),
      };
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(payload, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    'knotty-settings',
    KNOTTY_MCP_RESOURCE_URIS.settings,
    {
      title: 'Knotty Appearance & Widget Settings',
      description: 'Current cord/panel opacity, hover boost, dock edge, layout, and defaultWorkingDir settings.',
      mimeType: 'application/json',
    },
    async (uri) => {
      const settings = await client.getSettings();
      const payload = {
        settings,
        updatedAt: new Date().toISOString(),
      };
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(payload, null, 2),
          },
        ],
      };
    },
  );

  // ---------------------------------------------------------------------------
  // MCP Prompts (2 prompts)
  // ---------------------------------------------------------------------------

  server.registerPrompt(
    'knotty_work_next',
    {
      title: 'Claim and Complete Next Pending Knot',
      description:
        'Guides an agent to pick the highest-priority pending Knotty task, execute it inside its configured workingDir, stream live progress, and tie the knot on completion.',
      argsSchema: {
        workingDir: z
          .string()
          .optional()
          .describe('Optional working directory to filter pending tasks by.'),
      },
    },
    async (args) => {
      const filterLine = args.workingDir
        ? `Filter pending tasks to workingDir="${args.workingDir}" when calling \`list_tasks\`.`
        : 'Include tasks from all working directories when calling `list_tasks`, or check `knotty://workspaces` if a task has no workingDir set.';

      const text = [
        'You are working from the user’s Knotty (结绳记事) task cord.',
        '',
        'Follow these steps to claim and finish the next knot:',
        `1. Call \`list_tasks\` with \`{ "status": "pending"${args.workingDir ? `, "workingDir": ${JSON.stringify(args.workingDir)}` : ''} }\`. ${filterLine}`,
        '2. Select the highest-priority pending task (`priority: "high"` before `"normal"`, then lowest `order`). If none are pending, tell the user the cord is clear.',
        '3. Check the task’s `workingDir` (falling back to the requested directory or `knotty://settings` `defaultWorkingDir`) and perform all file reads/edits/commands inside that directory.',
        '4. Immediately mark the task active with `report_agent_progress({ taskId, status: "in_progress", progress: 5, progressNote: "Starting task", log: "..." })`.',
        '5. As you make progress, stream concise milestone updates and logs via `report_agent_progress` so the user sees live weaving progress on the desktop cord.',
        '6. When finished and verified, call `tie_knot({ id: taskId, note: "<concise summary of what was completed>" })` to cinch the knot tight. If blocked or failing, call `report_agent_progress({ taskId, status: "failed", progressNote: "<clear error>" })`.',
      ].join('\n');

      return {
        description: 'Claim the highest-priority pending Knotty task, report progress, and tie the knot.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text,
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    'knotty_listen_loop',
    {
      title: 'Enter Knotty Bidirectional Reverse-Control Loop',
      description:
        'Connects an external MCP agent to Knotty, registers its session, and runs a reverse-control command loop honoring dispatch_task, pause, resume, steer, cancel, and change_workdir.',
      argsSchema: {
        agentName: z
          .string()
          .optional()
          .describe('Display name for this agent session in the Knotty UI.'),
        workingDir: z
          .string()
          .optional()
          .describe('Initial working directory for this agent session.'),
      },
    },
    async (args) => {
      const displayName = args.agentName?.trim() || 'External MCP Agent';
      const initialDirLine = args.workingDir
        ? `Set initial \`workingDir\` to ${JSON.stringify(args.workingDir)}.`
        : 'Set initial `workingDir` to your current project directory (or `null` if none).';

      const text = [
        `You are connecting to Knotty (结绳记事) as a reverse-controllable external MCP agent named "${displayName}".`,
        '',
        'Execute this bidirectional reverse-control protocol:',
        `1. Register your session once by calling \`register_agent_session\` with \`name: ${JSON.stringify(displayName)}\`, \`capabilities: ["dispatch_task", "pause", "resume", "steer", "cancel", "change_workdir"]\`, and your client type. ${initialDirLine}`,
        '2. Save the returned `agent.id` as `agentId`.',
        '3. Enter a command loop calling `wait_for_command({ agentId, timeoutMs: 25000 })`:',
        '   - Whenever a poll returns zero commands (timeout), call `heartbeat_agent_session({ agentId, status: "idle" })` and poll again.',
        '   - Whenever one or more commands arrive, process each command in order:',
        '     * `dispatch_task`: Switch to `command.payload.workingDir` (or the task’s `workingDir`), call `heartbeat_agent_session({ agentId, status: "busy", currentTaskId: command.taskId, workingDir })`, stream progress via `report_agent_progress`, call `ack_command({ commandId, status: "acked", result })`, and call `tie_knot({ id: taskId, note })` on completion (or report `failed` on error).',
        '     * `pause`: Suspend active execution safely, call `heartbeat_agent_session({ agentId, status: "paused" })`, and call `ack_command({ commandId, status: "acked", result: "Paused" })`.',
        '     * `resume`: Resume execution, call `heartbeat_agent_session({ agentId, status: "busy" })`, and call `ack_command({ commandId, status: "acked", result: "Resumed" })`.',
        '     * `steer`: Read `command.payload.message` (or `instruction`), adapt your current plan immediately, log it via `report_agent_progress`, and call `ack_command({ commandId, status: "acked", result: "Applied steering instruction" })`.',
        '     * `cancel`: Stop the active task cleanly without leaving broken state, heartbeat `status: "idle", currentTaskId: null`, and call `ack_command({ commandId, status: "acked", result: "Cancelled" })`.',
        '     * `change_workdir`: Update your working directory to `command.payload.workingDir`, heartbeat the new `workingDir`, and call `ack_command({ commandId, status: "acked", result })`.',
        '4. If a command cannot be executed, call `ack_command({ commandId, status: "failed", result: "<reason>" })` rather than leaving it unacknowledged.',
      ].join('\n');

      return {
        description: 'Register an external MCP agent session and run the Knotty reverse-control loop.',
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text,
            },
          },
        ],
      };
    },
  );

  return server;
}
