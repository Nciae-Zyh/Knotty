import { describe, expect, it } from 'vitest';
import {
  AckControlCommandInputSchema,
  AgentActivityStateSchema,
  AgentCapabilitiesResponseSchema,
  AgentCapabilitySpecSchema,
  AgentHeartbeatInputSchema,
  AgentLaunchOptionsSchema,
  AgentLogEntrySchema,
  AgentModelOptionSchema,
  AgentOptionChoiceSchema,
  AgentProfileSchema,
  AgentRunSchema,
  ANTIGRAVITY_DESKTOP_MCP_LABEL,
  ANTIGRAVITY_DESKTOP_MCP_TARGET_ID,
  AppearanceSettingsSchema,
  AppLanguageSchema,
  AppStateSnapshotSchema,
  BUILT_IN_AGENT_PROFILES,
  buildDaemonUrl,
  buildDaemonWsUrl,
  buildMcpClientConfigs,
  buildMcpHttpUrl,
  ConnectedAgentSchema,
  ControlCommandSchema,
  CreateControlCommandInputSchema,
  CreateTaskInputSchema,
  CreateWorkspacePresetInputSchema,
  createDefaultAgentProfiles,
  createDefaultAppearanceSettings,
  createEmptyAppStateSnapshot,
  DEFAULT_APPEARANCE_SETTINGS,
  DEFAULT_DAEMON_HOST,
  DEFAULT_DAEMON_PORT,
  DEFAULT_DAEMON_URL,
  DispatchTaskInputSchema,
  ExecutionModeSchema,
  ExternalAgentSessionSchema,
  ExternalAgentSessionsResponseSchema,
  extractMcpClientType,
  formatPromptWithWorkflow,
  formatWorkspaceDefaultAgentLabel,
  getKnotVisualState,
  ImportExternalSessionInputSchema,
  isAntigravityAgent,
  isAntigravityDesktopMcpTarget,
  KnotLayoutSchema,
  MCP_AGENT_TARGET_PREFIX,
  MCP_CLIENT_TARGET_PREFIX,
  PanelWidthModeSchema,
  parseWorkspaceDefaultAgent,
  RegisterAgentInputSchema,
  renderArgsTemplate,
  REST_PATHS,
  TaskFocusResponseSchema,
  TaskProgressMilestoneSchema,
  TaskSchema,
  TaskScreenResponseSchema,
  toKnotDescriptor,
  UpdateAppearanceSettingsInputSchema,
  UpdateTaskInputSchema,
  WebSocketServerEventSchema,
  WorkspacePresetSchema,
} from '../index.js';

describe('@knotty/shared contracts', () => {
  it('validates Task & Knot schemas and visual states', () => {
    const now = '2026-12-21T08:00:00.000Z';
    const created = CreateTaskInputSchema.parse({
      title: '  Implement braided linen cord  ',
      priority: 'high',
      workingDir: '/Users/dev/project',
      agentTarget: { kind: 'cli', profileId: 'claude' },
    });

    expect(created.title).toBe('Implement braided linen cord');
    expect(created.description).toBe('');
    expect(created.status).toBe('pending');
    expect(created.progress).toBeNull();

    const task = TaskSchema.parse({
      ...created,
      id: 'task-1',
      status: 'in_progress',
      progress: 42,
      progressNote: 'Weaving cord SVG',
      activeRunId: 'run-1',
      order: 0,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    });

    expect(getKnotVisualState('pending')).toBe('loop');
    expect(getKnotVisualState('in_progress')).toBe('weaving');
    expect(getKnotVisualState('completed')).toBe('tight');
    expect(getKnotVisualState('paused')).toBe('paused');
    expect(getKnotVisualState('failed')).toBe('frayed');

    const knot = toKnotDescriptor(task);
    expect(knot).toEqual({
      taskId: 'task-1',
      visualState: 'weaving',
      isHighPriority: true,
      progress: 42,
      hasActiveAgent: true,
    });

    expect(() =>
      TaskSchema.parse({
        ...task,
        progress: 120,
      }),
    ).toThrow();

    const patch = UpdateTaskInputSchema.parse({ status: 'completed', progress: 100 });
    expect(patch).toEqual({ status: 'completed', progress: 100 });
  });

  it('validates AppearanceSettings defaults, opacity ranges, and partial updates', () => {
    const parsedDefaults = AppearanceSettingsSchema.parse({});
    expect(parsedDefaults).toEqual(DEFAULT_APPEARANCE_SETTINGS);
    expect(parsedDefaults.cordOpacity).toBe(0.85);
    expect(parsedDefaults.panelOpacity).toBe(0.88);
    expect(parsedDefaults.hoverOpacityBoost).toBe(true);
    expect(parsedDefaults.hoverOpacityTarget).toBe(0.96);
    expect(parsedDefaults.dockEdge).toBe('right');
    expect(parsedDefaults.cordX).toBeNull();
    expect(parsedDefaults.cordY).toBe(28);
    expect(parsedDefaults.soundEnabled).toBe(true);
    expect(parsedDefaults.knotLayout).toBe('settled-bottom');
    expect(KnotLayoutSchema.parse('settled-bottom')).toBe('settled-bottom');
    expect(KnotLayoutSchema.parse('settled-top')).toBe('settled-top');
    expect(KnotLayoutSchema.parse('chronological')).toBe('chronological');
    expect(parsedDefaults.theme).toBe('light');
    expect(parsedDefaults.globalShortcut).toBe('CommandOrControl+Shift+K');
    expect(parsedDefaults.executionMode).toBe('tmux');
    expect(parsedDefaults.panelWidthMode).toBe('wide');
    expect(parsedDefaults.language).toBe('en');
    expect(AppLanguageSchema.parse('en')).toBe('en');
    expect(AppLanguageSchema.parse('zh-CN')).toBe('zh-CN');
    expect(() => AppLanguageSchema.parse('fr')).toThrow();
    expect(PanelWidthModeSchema.parse('wide')).toBe('wide');
    expect(PanelWidthModeSchema.parse('compact')).toBe('compact');
    expect(() => PanelWidthModeSchema.parse('narrow')).toThrow();
    expect(ExecutionModeSchema.parse('background')).toBe('background');
    expect(() => ExecutionModeSchema.parse('invalid')).toThrow();

    expect(createDefaultAppearanceSettings('/tmp/work').defaultWorkingDir).toBe(
      '/tmp/work',
    );
    expect(createDefaultAppearanceSettings().panelWidthMode).toBe('wide');
    expect(createDefaultAppearanceSettings().language).toBe('en');

    // Legacy settings object lacking `language` defaults cleanly to `'en'`
    const legacySettings = AppearanceSettingsSchema.parse({ cordOpacity: 0.7 });
    expect(legacySettings.language).toBe('en');

    expect(() => AppearanceSettingsSchema.parse({ cordOpacity: 0.05 })).toThrow();
    expect(() => AppearanceSettingsSchema.parse({ cordOpacity: 1.05 })).toThrow();
    expect(() => AppearanceSettingsSchema.parse({ panelOpacity: 0.25 })).toThrow();
    expect(() => AppearanceSettingsSchema.parse({ panelOpacity: 1.1 })).toThrow();

    const patch = UpdateAppearanceSettingsInputSchema.parse({
      cordOpacity: 0.55,
      executionMode: 'background',
      panelWidthMode: 'compact',
      language: 'zh-CN',
    });
    expect(patch).toEqual({
      cordOpacity: 0.55,
      executionMode: 'background',
      panelWidthMode: 'compact',
      language: 'zh-CN',
    });
    expect('panelOpacity' in patch).toBe(false);
  });

  it('validates WorkspacePreset schemas', () => {
    const input = CreateWorkspacePresetInputSchema.parse({
      name: 'Knotty',
      path: '/Users/dev/Knotty',
    });
    expect(input.defaultAgentProfileId).toBeNull();
    expect(input.color).toMatch(/^#/);

    const preset = WorkspacePresetSchema.parse({
      id: 'ws-1',
      ...input,
      lastUsedAt: '2026-12-21T08:05:00.000Z',
    });
    expect(preset.name).toBe('Knotty');
  });

  it('provides built-in CLI AgentProfiles and renders argsTemplate placeholders', () => {
    const ids = BUILT_IN_AGENT_PROFILES.map((p) => p.id);
    expect(ids).toEqual(['antigravity', 'claude', 'codex', 'gemini', 'aider', 'shell']);
    expect(BUILT_IN_AGENT_PROFILES[0]).toMatchObject({
      id: 'antigravity',
      name: 'Antigravity (agy)',
      command: 'agy',
      argsTemplate: ['--mode', 'auto', '-p', '{{prompt}}'],
      interactiveArgsTemplate: [],
      supportsStdin: false,
      builtIn: true,
    });
    const byId = Object.fromEntries(BUILT_IN_AGENT_PROFILES.map((p) => [p.id, p]));
    expect(byId.claude?.supportsStdin).toBe(false);
    expect(byId.claude?.interactiveArgsTemplate).toEqual([]);
    expect(byId.codex?.supportsStdin).toBe(false);
    expect(byId.codex?.argsTemplate).toEqual([
      'exec',
      '--skip-git-repo-check',
      '{{prompt}}',
    ]);
    expect(byId.codex?.interactiveArgsTemplate).toEqual([]);
    expect(byId.gemini?.supportsStdin).toBe(false);
    expect(byId.gemini?.interactiveArgsTemplate).toEqual([]);
    expect(byId.aider?.supportsStdin).toBe(false);
    expect(byId.aider?.interactiveArgsTemplate).toEqual([]);
    expect(byId.shell?.supportsStdin).toBe(true);

    const profiles = createDefaultAgentProfiles();
    for (const profile of profiles) {
      expect(AgentProfileSchema.parse(profile).builtIn).toBe(true);
    }

    const rendered = renderArgsTemplate(
      [
        '--cwd={{workdir}}',
        '--task',
        '{{task_id}}:{{task_title}}',
        '--mcp',
        '{{mcp_url}}',
        '{{prompt}}',
      ],
      {
        prompt: 'Run tests',
        workdir: '/repo/app',
        task_id: 't-42',
        task_title: 'Verify build',
        mcp_url: 'http://127.0.0.1:47891/mcp',
      },
    );
    expect(rendered).toEqual([
      '--cwd=/repo/app',
      '--task',
      't-42:Verify build',
      '--mcp',
      'http://127.0.0.1:47891/mcp',
      'Run tests',
    ]);
  });

  it('validates AgentRun, AgentLogEntry, ConnectedAgent, and ControlCommand schemas', () => {
    const now = '2026-12-21T08:10:00.000Z';

    const run = AgentRunSchema.parse({
      id: 'run-1',
      taskId: 'task-1',
      targetKind: 'cli',
      targetId: 'shell',
      workingDir: '/tmp',
      pid: 12345,
      status: 'running',
      startedAt: now,
      endedAt: null,
      exitCode: null,
      error: null,
    });
    expect(run.status).toBe('running');
    expect(run.tmuxSession).toBeNull();
    expect(run.tmuxWindowId).toBeNull();
    expect(run.tmuxWindowName).toBeNull();
    expect(run.tmuxPaneId).toBeNull();

    const tmuxRun = AgentRunSchema.parse({
      ...run,
      tmuxSession: 'knotty',
      tmuxWindowId: '@3',
      tmuxWindowName: 'codex-fix',
      tmuxPaneId: '%5',
    });
    expect(tmuxRun.tmuxSession).toBe('knotty');
    expect(tmuxRun.tmuxWindowId).toBe('@3');
    expect(tmuxRun.tmuxWindowName).toBe('codex-fix');
    expect(tmuxRun.tmuxPaneId).toBe('%5');

    const log = AgentLogEntrySchema.parse({
      id: 'log-1',
      runId: 'run-1',
      taskId: 'task-1',
      stream: 'stdout',
      text: 'hello from knotty',
      timestamp: now,
    });
    expect(log.stream).toBe('stdout');

    const registerInput = RegisterAgentInputSchema.parse({
      name: 'Antigravity Primary',
      clientType: 'antigravity',
      workingDir: '/Users/dev/Knotty',
      capabilities: ['dispatch_task', 'steer', 'pause', 'resume', 'cancel'],
    });
    expect(registerInput.capabilities).toContain('steer');

    const agent = ConnectedAgentSchema.parse({
      id: 'agent-1',
      ...registerInput,
      status: 'idle',
      currentTaskId: null,
      registeredAt: now,
      lastHeartbeatAt: now,
    });
    expect(agent.status).toBe('idle');

    const heartbeat = AgentHeartbeatInputSchema.parse({
      status: 'busy',
      currentTaskId: 'task-1',
    });
    expect(heartbeat.status).toBe('busy');

    const cmdInput = CreateControlCommandInputSchema.parse({
      agentId: 'agent-1',
      taskId: 'task-1',
      type: 'steer',
      payload: { message: 'Focus on unit tests first' },
    });
    const cmd = ControlCommandSchema.parse({
      id: 'cmd-1',
      ...cmdInput,
      status: 'queued',
      createdAt: now,
      deliveredAt: null,
      ackedAt: null,
      result: null,
    });
    expect(cmd.type).toBe('steer');

    const ack = AckControlCommandInputSchema.parse({
      status: 'acked',
      result: { ok: true },
    });
    expect(ack.status).toBe('acked');
  });

  it('validates AppStateSnapshot, protocol constants, and WebSocketServerEvent union', () => {
    expect(DEFAULT_DAEMON_HOST).toBe('127.0.0.1');
    expect(DEFAULT_DAEMON_PORT).toBe(47891);
    expect(buildDaemonUrl()).toBe(DEFAULT_DAEMON_URL);
    expect(buildDaemonWsUrl()).toBe('ws://127.0.0.1:47891/ws');
    expect(buildMcpHttpUrl()).toBe('http://127.0.0.1:47891/mcp');
    expect(REST_PATHS.taskDispatch('task/1')).toBe('/api/tasks/task%2F1/dispatch');
    expect(REST_PATHS.taskFocus('task/1')).toBe('/api/tasks/task%2F1/focus');
    expect(REST_PATHS.taskScreen('task/1')).toBe('/api/tasks/task%2F1/screen');
    expect(REST_PATHS.agentPoll('agent-1')).toBe('/api/agents/agent-1/poll');
    expect(REST_PATHS.commandAck('cmd-1')).toBe('/api/commands/cmd-1/ack');

    expect(
      DispatchTaskInputSchema.parse({ executionMode: 'background' }).executionMode,
    ).toBe('background');
    expect(
      TaskFocusResponseSchema.parse({
        focused: true,
        mechanism: 'iterm2',
        session: 'knotty',
        windowId: '@2',
        message: 'Focused iTerm2 window',
      }).mechanism,
    ).toBe('iterm2');

    expect(
      TaskScreenResponseSchema.parse({
        available: true,
        ansiScreen: '\x1b[32mOK\x1b[0m',
        plainScreen: 'OK',
        cols: 120,
        rows: 36,
        paneDead: false,
        paneDeadStatus: null,
        session: 'knotty',
        windowId: '@2',
        windowName: 'codex-fix',
        paneId: '%3',
      }),
    ).toMatchObject({
      available: true,
      plainScreen: 'OK',
      cols: 120,
      rows: 36,
      paneDead: false,
      windowId: '@2',
      paneId: '%3',
    });

    expect(
      TaskScreenResponseSchema.parse({
        available: false,
        ansiScreen: '',
        plainScreen: '',
        cols: 0,
        rows: 0,
        paneDead: false,
        windowId: null,
        paneId: null,
      }).available,
    ).toBe(false);

    const snapshot = createEmptyAppStateSnapshot('/Users/dev');
    expect(AppStateSnapshotSchema.parse(snapshot).agentProfiles).toHaveLength(6);

    const wsEvent = WebSocketServerEventSchema.parse({
      type: 'state.snapshot',
      payload: snapshot,
      timestamp: '2026-12-21T08:15:00.000Z',
    });
    expect(wsEvent.type).toBe('state.snapshot');

    const logEvent = WebSocketServerEventSchema.parse({
      type: 'run.log',
      payload: {
        id: 'log-2',
        runId: 'run-1',
        taskId: 'task-1',
        stream: 'steer',
        text: 'Please switch branch',
        timestamp: '2026-12-21T08:16:00.000Z',
      },
      timestamp: '2026-12-21T08:16:00.000Z',
    });
    expect(logEvent.type).toBe('run.log');
  });

  it('builds ready-to-paste MCP client configs for Antigravity, Claude Desktop, Claude Code, and Cursor', () => {
    const configs = buildMcpClientConfigs({
      mcpCliPath: '/Users/dev/Knotty/packages/mcp-server/dist/cli.js',
      daemonUrl: 'http://127.0.0.1:47891/',
    });

    expect(configs.daemonUrl).toBe('http://127.0.0.1:47891');
    expect(configs.mcpHttpUrl).toBe('http://127.0.0.1:47891/mcp');

    for (const entry of [
      configs.antigravity,
      configs.claudeDesktop,
      configs.claudeCode,
      configs.cursor,
    ]) {
      const parsedStdio = JSON.parse(entry.stdioJson);
      expect(parsedStdio.mcpServers.knotty.command).toBe('node');
      expect(parsedStdio.mcpServers.knotty.args).toEqual([
        '/Users/dev/Knotty/packages/mcp-server/dist/cli.js',
      ]);
      expect(parsedStdio.mcpServers.knotty.env.KNOTTY_DAEMON_URL).toBe(
        'http://127.0.0.1:47891',
      );
    }

    expect(configs.antigravity.configPathHint).toBe('~/.gemini/config/mcp_config.json');
    expect(configs.antigravity.cliCommands?.http).toBe(
      'agy mcp add --type http knotty http://127.0.0.1:47891/mcp',
    );
    expect(configs.antigravity.cliCommands?.stdio).toBe(
      'agy mcp add --env KNOTTY_DAEMON_URL=http://127.0.0.1:47891 knotty -- node /Users/dev/Knotty/packages/mcp-server/dist/cli.js',
    );
    expect(JSON.parse(configs.antigravity.httpJson!).mcpServers.knotty.serverUrl).toBe(
      'http://127.0.0.1:47891/mcp',
    );
    expect(JSON.parse(configs.claudeCode.httpJson!).mcpServers.knotty).toEqual({
      type: 'http',
      url: 'http://127.0.0.1:47891/mcp',
    });
    expect(configs.claudeCode.cliCommands?.http).toContain(
      'claude mcp add --transport http knotty http://127.0.0.1:47891/mcp',
    );
    expect(JSON.parse(configs.cursor.httpJson!).mcpServers.knotty.url).toBe(
      'http://127.0.0.1:47891/mcp',
    );
    expect(configs.claudeDesktop.httpJson).toBeNull();
  });

  it('parses and formats workspace default agents for Antigravity Desktop MCP, specific MCP agents, and local CLI profiles', () => {
    expect(MCP_CLIENT_TARGET_PREFIX).toBe('mcp-client:');
    expect(MCP_AGENT_TARGET_PREFIX).toBe('mcp:');
    expect(ANTIGRAVITY_DESKTOP_MCP_TARGET_ID).toBe('mcp-client:antigravity');

    expect(parseWorkspaceDefaultAgent(null)).toEqual({ kind: 'none' });
    expect(parseWorkspaceDefaultAgent(undefined)).toEqual({ kind: 'none' });
    expect(parseWorkspaceDefaultAgent('')).toEqual({ kind: 'none' });
    expect(parseWorkspaceDefaultAgent('   ')).toEqual({ kind: 'none' });
    expect(parseWorkspaceDefaultAgent('mcp-client:')).toEqual({ kind: 'none' });
    expect(parseWorkspaceDefaultAgent('mcp:')).toEqual({ kind: 'none' });

    const agyTarget = parseWorkspaceDefaultAgent(ANTIGRAVITY_DESKTOP_MCP_TARGET_ID);
    expect(agyTarget).toEqual({ kind: 'mcp', agentId: 'mcp-client:antigravity' });
    expect(isAntigravityDesktopMcpTarget(agyTarget)).toBe(true);
    expect(extractMcpClientType('mcp-client:antigravity')).toBe('antigravity');
    expect(extractMcpClientType('claude-session-1')).toBeNull();

    expect(parseWorkspaceDefaultAgent('mcp:session-123')).toEqual({
      kind: 'mcp',
      agentId: 'session-123',
    });
    expect(parseWorkspaceDefaultAgent('antigravity')).toEqual({
      kind: 'cli',
      profileId: 'antigravity',
    });
    expect(parseWorkspaceDefaultAgent('claude')).toEqual({
      kind: 'cli',
      profileId: 'claude',
    });

    const profiles = createDefaultAgentProfiles();
    const now = '2026-12-21T08:10:00.000Z';
    const connectedAgents = [
      ConnectedAgentSchema.parse({
        id: 'session-123',
        name: 'Cursor Live',
        clientType: 'cursor',
        workingDir: '/Users/dev/Knotty',
        capabilities: ['dispatch_task'],
        status: 'idle',
        currentTaskId: null,
        registeredAt: now,
        lastHeartbeatAt: now,
      }),
      ConnectedAgentSchema.parse({
        id: 'agy-1',
        name: 'Antigravity Desktop',
        clientType: 'antigravity',
        workingDir: '/Users/dev/Knotty',
        capabilities: ['dispatch_task'],
        status: 'idle',
        currentTaskId: null,
        registeredAt: now,
        lastHeartbeatAt: now,
      }),
    ];

    expect(isAntigravityAgent(connectedAgents[0]!)).toBe(false);
    expect(isAntigravityAgent(connectedAgents[1]!)).toBe(true);

    expect(formatWorkspaceDefaultAgentLabel(null, profiles, connectedAgents)).toBeNull();
    expect(formatWorkspaceDefaultAgentLabel('', profiles, connectedAgents)).toBeNull();
    expect(
      formatWorkspaceDefaultAgentLabel(
        ANTIGRAVITY_DESKTOP_MCP_TARGET_ID,
        profiles,
        connectedAgents,
      ),
    ).toBe(ANTIGRAVITY_DESKTOP_MCP_LABEL);
    expect(
      formatWorkspaceDefaultAgentLabel('mcp:session-123', profiles, connectedAgents),
    ).toBe('Cursor Live');
    expect(
      formatWorkspaceDefaultAgentLabel('mcp:unknown-id', profiles, connectedAgents),
    ).toBe('unknown-id');
    expect(
      formatWorkspaceDefaultAgentLabel('antigravity', profiles, connectedAgents),
    ).toBe('Antigravity (agy)');
    expect(
      formatWorkspaceDefaultAgentLabel('claude', profiles, connectedAgents),
    ).toBe('Claude Code');
  });

  it('validates AgentLaunchOptions, AgentCapabilities schemas, REST_PATHS.agentCapabilities, and formatPromptWithWorkflow', () => {
    expect(REST_PATHS.agentCapabilities).toBe('/api/agent-capabilities');

    const opts = AgentLaunchOptionsSchema.parse({
      model: '  gpt-5.4  ',
      effort: ' xhigh ',
      permissionMode: 'auto',
      workflow: ' /goal ',
      extraFlags: [' --search ', '--worktree'],
    });
    expect(opts).toEqual({
      model: 'gpt-5.4',
      effort: 'xhigh',
      permissionMode: 'auto',
      workflow: '/goal',
      extraFlags: ['--search', '--worktree'],
    });

    // Backward-compatible Task parsing defaults missing agentOptions to null
    const now = '2026-12-22T01:00:00.000Z';
    const legacyTask = TaskSchema.parse({
      id: 'legacy-1',
      title: 'Legacy knot',
      description: '',
      status: 'pending',
      priority: 'normal',
      workingDir: null,
      agentTarget: { kind: 'none' },
      progress: null,
      progressNote: null,
      activeRunId: null,
      order: 0,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    });
    expect(legacyTask.agentOptions).toBeNull();

    const createdWithOpts = CreateTaskInputSchema.parse({
      title: 'Task with options',
      agentTarget: { kind: 'cli', profileId: 'codex' },
      agentOptions: opts,
    });
    expect(createdWithOpts.agentOptions).toEqual(opts);

    const dispatchWithOpts = DispatchTaskInputSchema.parse({
      agentOptions: { model: 'opus', effort: 'high', permissionMode: 'plan', workflow: '/plan' },
    });
    expect(dispatchWithOpts.agentOptions?.workflow).toBe('/plan');

    // Capability contract schemas
    const choice = AgentOptionChoiceSchema.parse({
      value: 'turbo',
      label: 'Turbo',
      description: 'Skip permissions',
      badge: 'Turbo',
    });
    const model = AgentModelOptionSchema.parse({
      value: 'gpt-5.4',
      label: 'GPT-5.4',
      supportedEfforts: ['low', 'medium', 'high', 'xhigh'],
    });
    const spec = AgentCapabilitySpecSchema.parse({
      targetId: 'codex',
      models: [model],
      defaultModel: 'gpt-5.4',
      efforts: [{ value: 'xhigh', label: 'XHigh' }],
      defaultEffort: 'xhigh',
      modes: [choice],
      defaultMode: 'turbo',
      workflows: [{ value: '/goal', label: '/goal' }],
      toggles: [{ value: '--search', label: 'Search' }],
    });
    const response = AgentCapabilitiesResponseSchema.parse({
      capabilities: { codex: spec },
      updatedAt: now,
    });
    expect(response.capabilities.codex?.defaultModel).toBe('gpt-5.4');

    // formatPromptWithWorkflow edge cases & no double-prefixing
    expect(formatPromptWithWorkflow('Fix auth bug', null)).toBe('Fix auth bug');
    expect(formatPromptWithWorkflow('Fix auth bug', '')).toBe('Fix auth bug');
    expect(formatPromptWithWorkflow('Fix auth bug', '/swarm')).toBe('/swarm Fix auth bug');
    expect(formatPromptWithWorkflow('  Fix auth bug', ' /goal ')).toBe('/goal Fix auth bug');
    expect(formatPromptWithWorkflow('/swarm Fix auth bug', '/swarm')).toBe('/swarm Fix auth bug');
    expect(formatPromptWithWorkflow('/SWARM Fix auth bug', '/swarm')).toBe('/SWARM Fix auth bug');
    expect(formatPromptWithWorkflow('/plan\nDesign architecture', '/plan')).toBe(
      '/plan\nDesign architecture',
    );
    expect(formatPromptWithWorkflow('/plan', '/plan')).toBe('/plan');
    expect(formatPromptWithWorkflow('/planning the release', '/plan')).toBe(
      '/plan /planning the release',
    );
    expect(formatPromptWithWorkflow('   ', '/goal')).toBe('/goal');
  });

  it('validates resumeSessionId and ExternalAgentSession import schemas & REST paths', () => {
    expect(REST_PATHS.agentSessions).toBe('/api/agent-sessions');
    expect(REST_PATHS.agentSessionImport).toBe('/api/agent-sessions/import');

    const now = '2026-12-22T04:00:00.000Z';
    const legacyTask = TaskSchema.parse({
      id: 'legacy-resume-1',
      title: 'Legacy knot',
      description: '',
      status: 'pending',
      priority: 'normal',
      workingDir: null,
      agentTarget: { kind: 'none' },
      progress: null,
      progressNote: null,
      activeRunId: null,
      order: 0,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    });
    expect(legacyTask.resumeSessionId).toBeNull();

    const importedTask = TaskSchema.parse({
      ...legacyTask,
      id: 'imported-1',
      resumeSessionId: '  sess-abc-123  ',
    });
    expect(importedTask.resumeSessionId).toBe('sess-abc-123');

    expect(
      CreateTaskInputSchema.parse({
        title: 'Resume codex thread',
        resumeSessionId: '  01a29b60-c1e4-7a10-b9b2-51779bb50ee8  ',
      }).resumeSessionId,
    ).toBe('01a29b60-c1e4-7a10-b9b2-51779bb50ee8');

    expect(
      UpdateTaskInputSchema.parse({ resumeSessionId: null }).resumeSessionId,
    ).toBeNull();
    expect(
      DispatchTaskInputSchema.parse({ resumeSessionId: 'conv-42' }).resumeSessionId,
    ).toBe('conv-42');

    const session = ExternalAgentSessionSchema.parse({
      id: 'd723c71b-02f4-4049-bbdb-27cf51fcc14a',
      profileId: 'antigravity',
      agentName: 'Antigravity (agy)',
      title: 'API Auth and Caching Refactor',
      updatedAt: now,
      status: 'active',
      sizeText: '9.7 MB',
    });
    expect(session.preview).toBeNull();
    expect(session.workingDir).toBeNull();
    expect(session.alreadyImportedTaskId).toBeNull();

    const response = ExternalAgentSessionsResponseSchema.parse({
      sessions: [session],
      scannedAt: now,
    });
    expect(response.sessions).toHaveLength(1);

    const importInput = ImportExternalSessionInputSchema.parse({
      sessionId: '  d723c71b-02f4-4049-bbdb-27cf51fcc14a  ',
      profileId: 'antigravity',
      title: '  API Auth and Caching Refactor  ',
      workingDir: '/Users/dev/Knotty',
      autoDispatch: true,
    });
    expect(importInput).toEqual({
      sessionId: 'd723c71b-02f4-4049-bbdb-27cf51fcc14a',
      profileId: 'antigravity',
      title: 'API Auth and Caching Refactor',
      description: '',
      workingDir: '/Users/dev/Knotty',
      priority: 'normal',
      autoDispatch: true,
    });
  });

  it('validates AgentActivityState, TaskProgressMilestone, session memory fields, and dispatch options with full backward compatibility', () => {
    const now = '2026-12-22T07:30:00.000Z';

    expect(AgentActivityStateSchema.parse('idle')).toBe('idle');
    expect(AgentActivityStateSchema.parse('working')).toBe('working');
    expect(AgentActivityStateSchema.parse('needs_input')).toBe('needs_input');
    expect(AgentActivityStateSchema.parse('turn_completed')).toBe('turn_completed');
    expect(() => AgentActivityStateSchema.parse('running')).toThrow();

    const milestone = TaskProgressMilestoneSchema.parse({
      timestamp: now,
      summary: '等待确认: 是否执行数据库迁移？',
      activity: 'needs_input',
      source: 'terminal',
    });
    expect(milestone.source).toBe('terminal');
    expect(() =>
      TaskProgressMilestoneSchema.parse({
        timestamp: now,
        summary: 'x'.repeat(241),
        activity: 'working',
        source: 'terminal',
      }),
    ).toThrow();

    // Legacy task without any new fields parses cleanly with defaults
    const legacyTask = TaskSchema.parse({
      id: 'legacy-act-1',
      title: 'Legacy task',
      description: '',
      status: 'pending',
      priority: 'normal',
      workingDir: null,
      agentTarget: { kind: 'none' },
      progress: null,
      progressNote: null,
      activeRunId: null,
      order: 0,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    });
    expect(legacyTask.sessionProfileId).toBeNull();
    expect(legacyTask.sessionBoundAt).toBeNull();
    expect(legacyTask.initialPromptDispatched).toBe(false);
    expect(legacyTask.agentActivity).toBe('idle');
    expect(legacyTask.agentActivityDetail).toBeNull();
    expect(legacyTask.agentActivityUpdatedAt).toBeNull();
    expect(legacyTask.progressMilestones).toEqual([]);

    // Progress milestones capped to last 8
    const manyMilestones = Array.from({ length: 12 }, (_, idx) => ({
      timestamp: now,
      summary: `Step ${idx + 1}`,
      activity: 'working' as const,
      source: 'session' as const,
    }));
    const cappedTask = TaskSchema.parse({
      ...legacyTask,
      sessionProfileId: 'codex',
      sessionBoundAt: now,
      initialPromptDispatched: true,
      agentActivity: 'turn_completed',
      agentActivityDetail: '完成全部单元测试',
      agentActivityUpdatedAt: now,
      progressMilestones: manyMilestones,
    });
    expect(cappedTask.progressMilestones).toHaveLength(8);
    expect(cappedTask.progressMilestones?.[0]?.summary).toBe('Step 5');
    expect(cappedTask.progressMilestones?.[7]?.summary).toBe('Step 12');

    // DispatchTaskInput supports freshSession, followUpPrompt, and target alias
    const dispatchParsed = DispatchTaskInputSchema.parse({
      freshSession: true,
      followUpPrompt: '补充边界测试',
      target: { kind: 'cli', profileId: 'claude' },
    });
    expect(dispatchParsed.freshSession).toBe(true);
    expect(dispatchParsed.followUpPrompt).toBe('补充边界测试');
    expect(dispatchParsed.target).toEqual({ kind: 'cli', profileId: 'claude' });

    // AgentRun backward compatibility for bound session metadata
    const legacyRun = AgentRunSchema.parse({
      id: 'run-legacy',
      taskId: 'legacy-act-1',
      targetKind: 'cli',
      targetId: 'claude',
      workingDir: '/tmp',
      pid: null,
      status: 'running',
      startedAt: now,
      endedAt: null,
      exitCode: null,
      error: null,
    });
    expect(legacyRun.resumeSessionId).toBeNull();
    expect(legacyRun.sessionProfileId).toBeNull();
    expect(legacyRun.sessionBoundAt).toBeNull();
  });
});
