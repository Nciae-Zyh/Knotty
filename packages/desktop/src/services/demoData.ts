import {
  ANTIGRAVITY_DESKTOP_MCP_TARGET_ID,
  buildMcpClientConfigs,
  createDefaultAgentProfiles,
  createDefaultAppearanceSettings,
  DEFAULT_DAEMON_URL,
  type AgentCapabilitySpec,
  type AgentLogEntry,
  type AppStateSnapshot,
  type ExternalAgentSession,
  type McpClientConfigs,
} from '@knotty/shared';

export function createDemoSnapshot(): AppStateSnapshot {
  const now = Date.now();
  const iso = (offsetSec: number) => new Date(now + offsetSec * 1000).toISOString();

  const profiles = createDefaultAgentProfiles().map((p) => ({
    ...p,
    detected: p.id === 'antigravity' || p.id === 'claude' || p.id === 'codex' || p.id === 'shell',
  }));

  return {
    tasks: [
      {
        id: 'demo-task-1',
        title: 'Review Q1 product roadmap',
        description: '',
        status: 'completed',
        priority: 'normal',
        workingDir: '/Users/demo/workspace/acme-api',
        agentTarget: { kind: 'none' },
        progress: 100,
        progressNote: 'Tied cleanly',
        activeRunId: null,
        order: 0,
        createdAt: iso(-5400),
        updatedAt: iso(-3600),
        completedAt: iso(-3600),
      },
      {
        id: 'demo-task-2',
        title: 'Send feedback on design system',
        description: '',
        status: 'completed',
        priority: 'normal',
        workingDir: '/Users/demo/workspace/design-system',
        agentTarget: { kind: 'none' },
        progress: 100,
        progressNote: null,
        activeRunId: null,
        order: 1,
        createdAt: iso(-4200),
        updatedAt: iso(-2100),
        completedAt: iso(-2100),
      },
      {
        id: 'demo-task-3',
        title: 'Refactor auth middleware & unit tests',
        description:
          'Audit the API authentication middleware and add edge-case tests for token expiry and concurrent refresh locks.',
        status: 'in_progress',
        priority: 'normal',
        workingDir: '/Users/demo/workspace/acme-api',
        agentTarget: { kind: 'cli', profileId: 'claude' },
        resumeSessionId: '4fa9a86f-4763-4667-83bd-1a84e1c1d21d',
        sessionProfileId: 'claude',
        sessionBoundAt: iso(-110),
        initialPromptDispatched: true,
        agentActivity: 'working',
        agentActivityDetail: 'Running auth middleware concurrent refresh tests (14/18 passing)',
        agentActivityUpdatedAt: iso(-12),
        progressMilestones: [
          {
            timestamp: iso(-95),
            summary: 'Identified token refresh race condition and added single-flight lock',
            activity: 'working',
            source: 'terminal',
          },
          {
            timestamp: iso(-30),
            summary: 'Updated auth.middleware.ts and edge-case unit tests',
            activity: 'working',
            source: 'session',
          },
        ],
        progress: 68,
        progressNote: 'Running vitest suite (14/18 passing)...',
        activeRunId: 'demo-run-1',
        order: 2,
        createdAt: iso(-1200),
        updatedAt: iso(-12),
        completedAt: null,
      },
      {
        id: 'demo-task-4',
        title: 'Fix critical production bug #402',
        description:
          'Investigate WebSocket reconnect backoff race, ensure idempotent snapshot merging, and add regression tests.',
        status: 'pending',
        priority: 'high',
        workingDir: '/Users/demo/workspace/web-app',
        agentTarget: { kind: 'cli', profileId: 'codex' },
        agentOptions: {
          model: 'gpt-5.4',
          effort: 'xhigh',
          permissionMode: 'auto',
          workflow: '/goal',
          extraFlags: ['--search'],
        },
        resumeSessionId: '01a29b60-c1e4-7a10-b9b2-51779bb50ee8',
        sessionProfileId: 'codex',
        sessionBoundAt: iso(-720),
        initialPromptDispatched: true,
        agentActivity: 'needs_input',
        agentActivityDetail:
          'Should the WebSocket reconnect backoff cap increase from 8s to 15s with jitter?',
        agentActivityUpdatedAt: iso(-180),
        progressMilestones: [
          {
            timestamp: iso(-640),
            summary: 'Reproduced reconnect race condition and isolated snapshot merge path',
            activity: 'working',
            source: 'terminal',
          },
          {
            timestamp: iso(-180),
            summary: 'Waiting for backoff cap confirmation before committing fix',
            activity: 'needs_input',
            source: 'terminal',
          },
        ],
        progress: null,
        progressNote: null,
        activeRunId: null,
        order: 3,
        createdAt: iso(-900),
        updatedAt: iso(-900),
        completedAt: null,
      },
      {
        id: 'demo-task-5',
        title: 'Prepare release notes & demo walkthrough',
        description:
          'Draft concise release notes highlighting multi-window tmux focus and MCP reverse control.',
        status: 'pending',
        priority: 'normal',
        workingDir: '/Users/demo/workspace/acme-api',
        agentTarget: { kind: 'mcp', agentId: 'demo-mcp-antigravity' },
        agentOptions: {
          model: 'gemini-2.5-pro',
          effort: 'high',
          workflow: '/swarm',
        },
        progress: null,
        progressNote: null,
        activeRunId: null,
        order: 4,
        createdAt: iso(-420),
        updatedAt: iso(-420),
        completedAt: null,
      },
    ],
    workspaces: [
      {
        id: 'ws-acme-api',
        name: 'acme-api',
        path: '/Users/demo/workspace/acme-api',
        defaultAgentProfileId: 'claude',
        color: '#3D5A80',
        lastUsedAt: iso(-12),
      },
      {
        id: 'ws-web-app',
        name: 'web-app',
        path: '/Users/demo/workspace/web-app',
        defaultAgentProfileId: 'codex',
        color: '#C8553D',
        lastUsedAt: iso(-900),
      },
      {
        id: 'ws-design',
        name: 'design-system',
        path: '/Users/demo/workspace/design-system',
        defaultAgentProfileId: 'claude',
        color: '#588157',
        lastUsedAt: iso(-2100),
      },
    ],
    settings: createDefaultAppearanceSettings('/Users/demo/workspace/acme-api'),
    agentProfiles: profiles,
    runs: [
      {
        id: 'demo-run-1',
        taskId: 'demo-task-3',
        targetKind: 'cli',
        targetId: 'claude',
        workingDir: '/Users/demo/workspace/acme-api',
        pid: 48291,
        status: 'running',
        startedAt: iso(-115),
        endedAt: null,
        exitCode: null,
        error: null,
        tmuxSession: 'knotty',
        tmuxWindowId: '@1',
        tmuxWindowName: 'claude-auth',
        tmuxPaneId: '%1',
      },
    ],
    connectedAgents: [
      {
        id: 'demo-mcp-antigravity',
        name: 'Antigravity Session',
        clientType: 'antigravity',
        workingDir: '/Users/demo/workspace/acme-api',
        capabilities: ['dispatch_task', 'pause', 'resume', 'steer', 'cancel'],
        status: 'idle',
        currentTaskId: null,
        registeredAt: iso(-1800),
        lastHeartbeatAt: iso(-4),
      },
      {
        id: 'demo-mcp-claude',
        name: 'Claude Code MCP',
        clientType: 'claude-code',
        workingDir: '/Users/demo/workspace/web-app',
        capabilities: ['dispatch_task', 'steer', 'cancel'],
        status: 'busy',
        currentTaskId: 'demo-task-3',
        registeredAt: iso(-950),
        lastHeartbeatAt: iso(-7),
      },
    ],
    commands: [
      {
        id: 'demo-cmd-1',
        agentId: 'demo-mcp-claude',
        taskId: 'demo-task-3',
        type: 'steer',
        payload: { message: 'Keep JWT verification synchronous and add edge-case tests' },
        status: 'acked',
        createdAt: iso(-48),
        deliveredAt: iso(-47),
        ackedAt: iso(-44),
        result: 'Applied steer instruction to auth.test.ts',
      },
    ],
  };
}

export function createDemoLogs(): Record<string, AgentLogEntry[]> {
  const now = Date.now();
  const iso = (offsetSec: number) => new Date(now + offsetSec * 1000).toISOString();

  return {
    'demo-task-3': [
      {
        id: 'log-1',
        runId: 'demo-run-1',
        taskId: 'demo-task-3',
        stream: 'system',
        text: 'Spawned Claude Code in /Users/demo/workspace/acme-api (pid 48291)',
        timestamp: iso(-115),
      },
      {
        id: 'log-2',
        runId: 'demo-run-1',
        taskId: 'demo-task-3',
        stream: 'stdout',
        text: 'Analyzing src/middleware/auth.ts and existing test coverage...',
        timestamp: iso(-92),
      },
      {
        id: 'log-3',
        runId: 'demo-run-1',
        taskId: 'demo-task-3',
        stream: 'steer',
        text: 'Prioritize token expiry and concurrent refresh tests without changing public API signatures.',
        timestamp: iso(-55),
      },
      {
        id: 'log-4',
        runId: 'demo-run-1',
        taskId: 'demo-task-3',
        stream: 'stdout',
        text: 'Updated auth.middleware.ts · running pnpm test -- auth.test.ts (14/18 passed)',
        timestamp: iso(-14),
      },
    ],
  };
}

export function createFallbackMcpConfigs(
  daemonUrl = DEFAULT_DAEMON_URL,
  repoRoot = '/Users/demo/workspace/Knotty',
): McpClientConfigs {
  return buildMcpClientConfigs({
    daemonUrl,
    mcpCliPath: `${repoRoot.replace(/\/+$/, '')}/packages/mcp-server/dist/cli.js`,
  });
}

export function createFallbackAgentCapabilities(): Record<string, AgentCapabilitySpec> {
  const agyWorkflows = [
    {
      value: '/swarm',
      label: '/swarm',
      description: 'Parallel multi-agent swarm collaboration',
      badge: 'Swarm',
    },
    {
      value: '/goal',
      label: '/goal',
      description: 'Goal-driven autonomous iteration',
      badge: 'Goal',
    },
    { value: '/plan', label: '/plan', description: 'Draft a detailed implementation plan first' },
    { value: '/boost', label: '/boost', description: 'Boost deep reasoning execution' },
    {
      value: '/grill-me',
      label: '/grill-me',
      description: 'Deep questioning and plan stress-test',
    },
    { value: '/teamwork', label: '/teamwork', description: 'Multi-role collaborative workflow' },
  ];

  return {
    antigravity: {
      targetId: 'antigravity',
      models: [
        {
          value: 'gemini-2.5-pro',
          label: 'Gemini 2.5 Pro',
          supportedEfforts: ['low', 'medium', 'high', 'xhigh'],
        },
        {
          value: 'gemini-2.5-flash',
          label: 'Gemini 2.5 Flash',
          supportedEfforts: ['low', 'medium', 'high'],
        },
        {
          value: 'gemini-2.5-flash-lite',
          label: 'Gemini 2.5 Flash Lite',
          supportedEfforts: [],
        },
        {
          value: 'claude-opus-4-6',
          label: 'Claude Opus 4.6',
          supportedEfforts: ['low', 'medium', 'high'],
        },
        {
          value: 'claude-sonnet-4-6',
          label: 'Claude Sonnet 4.6',
          supportedEfforts: ['low', 'medium', 'high'],
        },
      ],
      defaultModel: 'gemini-2.5-pro',
      efforts: [
        { value: 'low', label: 'Low', description: 'Lightweight fast reasoning' },
        { value: 'medium', label: 'Medium', description: 'Balanced reasoning and speed' },
        { value: 'high', label: 'High', description: 'Deep reasoning' },
        { value: 'xhigh', label: 'XHigh', description: 'Extra-high reasoning depth' },
      ],
      defaultEffort: 'high',
      modes: [
        {
          value: 'auto',
          label: 'Auto',
          description: 'Automatically approve workspace edits and safe commands (--mode auto)',
        },
        {
          value: 'accept-edits',
          label: 'Accept Edits',
          description: 'Automatically approve workspace file edits (--mode accept-edits)',
        },
        {
          value: 'plan',
          label: 'Plan Mode',
          description: 'Research and draft a plan without editing files (--mode plan)',
        },
        {
          value: 'default',
          label: 'Ask Before Acting',
          description: 'Prompt before editing files or running commands (--settings agentMode="")',
        },
        {
          value: 'turbo',
          label: 'Turbo (Full Access)',
          description:
            'Skip all permission prompts and disable sandbox restrictions (--dangerously-skip-permissions + always-proceed)',
          badge: 'Turbo',
        },
      ],
      defaultMode: 'auto',
      workflows: agyWorkflows,
      toggles: [
        {
          value: '--sandbox',
          label: 'Terminal Sandbox',
          description: 'Enable restricted terminal sandbox (--sandbox)',
        },
      ],
    },
    codex: {
      targetId: 'codex',
      models: [
        {
          value: 'gpt-5.4',
          label: 'GPT-5.4',
          supportedEfforts: ['low', 'medium', 'high', 'xhigh'],
        },
        {
          value: 'gpt-5.3-codex',
          label: 'GPT-5.3 Codex',
          supportedEfforts: ['low', 'medium', 'high', 'xhigh'],
        },
        {
          value: 'gpt-5.2-codex',
          label: 'GPT-5.2 Codex',
          supportedEfforts: ['low', 'medium', 'high'],
        },
        {
          value: 'o3',
          label: 'o3',
          supportedEfforts: ['low', 'medium', 'high'],
        },
        {
          value: 'o4-mini',
          label: 'o4-mini',
          supportedEfforts: ['low', 'medium', 'high'],
        },
      ],
      defaultModel: 'gpt-5.4',
      efforts: [
        { value: 'low', label: 'Low', description: 'Fast lightweight reasoning' },
        { value: 'medium', label: 'Medium', description: 'Balanced speed and reasoning depth' },
        { value: 'high', label: 'High', description: 'Deep reasoning for complex tasks' },
        { value: 'xhigh', label: 'XHigh', description: 'Extra-high reasoning depth' },
        { value: 'max', label: 'Max', description: 'Maximum reasoning depth' },
        {
          value: 'ultra',
          label: 'Ultra',
          description: 'Maximum reasoning with delegation',
          badge: 'Ultra',
        },
        {
          value: 'persistent',
          label: 'Persistent',
          description: 'Sustained autonomous execution for long tasks',
          badge: 'Long',
        },
      ],
      defaultEffort: 'medium',
      modes: [
        {
          value: 'auto',
          label: 'Auto Approve',
          description: 'Auto-review approvals inside workspace sandbox (--approve-for-me)',
        },
        {
          value: 'full-auto',
          label: 'Workspace Full Auto',
          description: 'Writable workspace without manual prompts (-a never -s workspace-write)',
        },
        {
          value: 'turbo',
          label: 'Turbo (Full Access)',
          description:
            'Bypass all approvals and sandbox limits (--dangerously-bypass-approvals-and-sandbox)',
          badge: 'Turbo',
        },
        {
          value: 'on-request',
          label: 'On Request',
          description: 'Ask for approval when needed (-a on-request -s workspace-write)',
        },
        {
          value: 'read-only',
          label: 'Read-Only Review',
          description: 'Allow read-only commands without modifying workspace (-s read-only)',
        },
      ],
      defaultMode: 'on-request',
      workflows: [
        {
          value: '/goal',
          label: '/goal',
          description: 'Run with persistent goal tracking (enables --enable goals and prefixes /goal)',
          badge: 'Goal',
        },
        { value: '/plan', label: '/plan', description: 'Enter planning mode to design before editing' },
        { value: '/review', label: '/review', description: 'Review current code changes' },
      ],
      toggles: [
        { value: '--search', label: 'Web Search', description: 'Enable live web search tool (--search)' },
        {
          value: '--worktree',
          label: 'Isolated Git Worktree',
          description: 'Run inside a new isolated Git worktree (--worktree)',
        },
      ],
    },
    claude: {
      targetId: 'claude',
      models: [
        {
          value: 'opus',
          label: 'Claude Opus',
          supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        },
        {
          value: 'sonnet',
          label: 'Claude Sonnet',
          supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        },
        {
          value: 'haiku',
          label: 'Claude Haiku',
          supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        },
      ],
      defaultModel: 'opus',
      efforts: [
        { value: 'low', label: 'Low', description: 'Fast response' },
        { value: 'medium', label: 'Medium', description: 'Balanced reasoning' },
        { value: 'high', label: 'High', description: 'Deep reasoning' },
        { value: 'xhigh', label: 'XHigh', description: 'Extra-high reasoning' },
        { value: 'max', label: 'Max', description: 'Maximum reasoning depth' },
      ],
      defaultEffort: 'medium',
      modes: [
        {
          value: 'auto',
          label: 'Auto Mode',
          description: 'Automatic permission approval (--permission-mode auto)',
        },
        {
          value: 'acceptEdits',
          label: 'Accept Edits',
          description: 'Automatically approve file edits (--permission-mode acceptEdits)',
        },
        {
          value: 'plan',
          label: 'Plan Mode',
          description: 'Read-only analysis and planning (--permission-mode plan)',
        },
        {
          value: 'manual',
          label: 'Manual Approval',
          description: 'Approve tool calls step by step (--permission-mode manual)',
        },
        {
          value: 'dontAsk',
          label: "Don't Ask",
          description: 'Reject unapproved actions without prompting (--permission-mode dontAsk)',
        },
        {
          value: 'turbo',
          label: 'Turbo (Skip Prompts)',
          description:
            'Bypass all permission checks and startup prompts (--dangerously-skip-permissions)',
          badge: 'Turbo',
        },
      ],
      defaultMode: 'auto',
      workflows: [
        {
          value: '/plan',
          label: '/plan',
          description: 'Start in plan mode to draft a detailed plan first',
        },
        {
          value: '/review',
          label: '/review',
          description: 'Review current code changes or PR defects (/code-review)',
        },
        {
          value: '/security-review',
          label: '/security-review',
          description: 'Run a security review on branch changes',
        },
      ],
      toggles: [
        {
          value: '--worktree',
          label: 'Isolated Git Worktree',
          description: 'Run inside a new isolated Git worktree (--worktree)',
        },
      ],
    },
    gemini: {
      targetId: 'gemini',
      models: [
        { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
        { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
      ],
      defaultModel: 'gemini-2.5-pro',
      efforts: [],
      defaultEffort: null,
      modes: [
        {
          value: 'default',
          label: 'Ask Before Acting',
          description: 'Prompt before editing files or running commands (--approval-mode default)',
        },
        {
          value: 'auto_edit',
          label: 'Accept Edits',
          description: 'Automatically approve file edit tools (--approval-mode auto_edit)',
        },
        {
          value: 'plan',
          label: 'Plan Mode',
          description: 'Read-only architecture and planning mode (--approval-mode plan)',
        },
        {
          value: 'turbo',
          label: 'Turbo (Full Access)',
          description: 'Bypass all approval prompts (--yolo)',
          badge: 'Turbo',
        },
      ],
      defaultMode: 'default',
      workflows: [],
      toggles: [],
    },
    [ANTIGRAVITY_DESKTOP_MCP_TARGET_ID]: {
      targetId: ANTIGRAVITY_DESKTOP_MCP_TARGET_ID,
      models: [
        {
          value: 'gemini-2.5-pro',
          label: 'Gemini 2.5 Pro',
          supportedEfforts: ['low', 'medium', 'high', 'xhigh'],
        },
        {
          value: 'gemini-2.5-flash',
          label: 'Gemini 2.5 Flash',
          supportedEfforts: ['low', 'medium', 'high'],
        },
        {
          value: 'gemini-2.5-flash-lite',
          label: 'Gemini 2.5 Flash Lite',
          supportedEfforts: [],
        },
        {
          value: 'claude-opus-4-6',
          label: 'Claude Opus 4.6',
          supportedEfforts: ['low', 'medium', 'high'],
        },
        {
          value: 'claude-sonnet-4-6',
          label: 'Claude Sonnet 4.6',
          supportedEfforts: ['low', 'medium', 'high'],
        },
        { value: 'pro', label: 'Pro (Auto)', supportedEfforts: [] },
        { value: 'flash', label: 'Flash (Fast)', supportedEfforts: [] },
        { value: 'flash_lite', label: 'Flash Lite', supportedEfforts: [] },
      ],
      defaultModel: 'gemini-2.5-pro',
      efforts: [
        { value: 'low', label: 'Low', description: 'Lightweight fast reasoning' },
        { value: 'medium', label: 'Medium', description: 'Balanced reasoning and speed' },
        { value: 'high', label: 'High', description: 'Deep reasoning' },
        { value: 'xhigh', label: 'XHigh', description: 'Extra-high reasoning depth' },
      ],
      defaultEffort: 'high',
      modes: [],
      defaultMode: null,
      workflows: agyWorkflows,
      toggles: [],
    },
  };
}

export function createDemoExternalSessions(): ExternalAgentSession[] {
  const now = Date.now();
  const iso = (offsetSec: number) => new Date(now + offsetSec * 1000).toISOString();

  return [
    {
      id: 'd723c71b-02f4-4049-bbdb-27cf51fcc14a',
      profileId: 'antigravity',
      agentName: 'Antigravity (agy)',
      title: 'Pricing and Recommendation Feature',
      preview: null,
      workingDir: null,
      updatedAt: iso(-180),
      status: 'active',
      sizeText: '9.7 MB',
      alreadyImportedTaskId: null,
    },
    {
      id: '01a29b60-c1e4-7a10-b9b2-51779bb50ee8',
      profileId: 'codex',
      agentName: 'OpenAI Codex',
      title: 'Audit backend module architecture',
      preview: 'Summarize service boundaries and dependency graph across packages',
      workingDir: '/Users/demo/workspace/acme-api',
      updatedAt: iso(-1400),
      status: 'idle',
      sizeText: null,
      alreadyImportedTaskId: null,
    },
    {
      id: '4fa9a86f-4763-4667-83bd-1a84e1c1d21d',
      profileId: 'claude',
      agentName: 'Claude Code',
      title: 'Merge feature branch into main and verify CI',
      preview: 'Check backend middleware compatibility before pushing changes.',
      workingDir: '/Users/demo/workspace/web-app',
      updatedAt: iso(-4200),
      status: 'idle',
      sizeText: null,
      alreadyImportedTaskId: null,
    },
  ];
}
