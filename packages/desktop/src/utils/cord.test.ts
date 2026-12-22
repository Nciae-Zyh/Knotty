import {
  createDefaultAgentProfiles,
  createDefaultAppearanceSettings,
  createEmptyAppStateSnapshot,
  type ConnectedAgent,
  type Task,
} from '@knotty/shared';
import { describe, expect, it } from 'vitest';
import { createFallbackAgentCapabilities } from '../services/demoData';
import { applyServerEvent } from '../store/useKnottyStore';
import {
  clampOpacity,
  compactAgentDisplayLabel,
  computeCollapsedCordHeight,
  computeEffectiveCordOpacity,
  computeEffectivePanelOpacity,
  filterTasksByMode,
  formatDirBasename,
  formatInlineAgentOptionsSummary,
  formatMilestoneTime,
  formatRelativeTime,
  formatShortSessionId,
  formatTaskModelLabel,
  getAgentActivityMeta,
  getAvailableEfforts,
  getCordKnotKind,
  getEffectiveAgentActivity,
  getMilestoneSourceLabel,
  getTaskVisualMeta,
  hasHighPriorityCordThread,
  hasLiveTmuxAttachment,
  isBoilerplateProgressNote,
  isFixedEffortModel,
  parseAppRoute,
  reconcileExpandedTaskId,
  resolveDefaultAgentTarget,
  resolveSessionAgentLabel,
  sanitizeEffortForModel,
  shouldShowInlineRedThreadBadge,
  sortTasksForCord,
  stepOpacity,
  substantiveProgressNote,
  toggleExpandedTaskId,
} from './cord';

function makeTask(partial: Partial<Task> & { id: string; title: string }): Task {
  return {
    description: '',
    status: 'pending',
    priority: 'normal',
    workingDir: null,
    agentTarget: { kind: 'none' },
    progress: null,
    progressNote: null,
    activeRunId: null,
    order: 0,
    createdAt: '2026-12-21T08:00:00.000Z',
    updatedAt: '2026-12-21T08:00:00.000Z',
    completedAt: null,
    ...partial,
  };
}

describe('cord opacity & hover boost helpers', () => {
  it('clamps cord opacity to [0.1, 1.0] and steps cleanly by ±5%', () => {
    expect(clampOpacity(0.02)).toBe(0.1);
    expect(clampOpacity(1.4)).toBe(1);
    expect(stepOpacity(0.85, 1)).toBe(0.9);
    expect(stepOpacity(0.85, -3)).toBe(0.7);
    expect(stepOpacity(0.12, -1)).toBe(0.1);
    expect(stepOpacity(0.98, 2)).toBe(1);
  });

  it('boosts cord opacity on hover when hoverOpacityBoost is enabled', () => {
    const settings = createDefaultAppearanceSettings();
    settings.cordOpacity = 0.35;
    settings.hoverOpacityBoost = true;
    settings.hoverOpacityTarget = 0.96;

    expect(
      computeEffectiveCordOpacity(settings, { isHovering: false, isExpanded: false }),
    ).toBe(0.35);
    expect(
      computeEffectiveCordOpacity(settings, { isHovering: true, isExpanded: false }),
    ).toBe(0.96);

    // When disabled, hovering keeps user's chosen cordOpacity
    expect(
      computeEffectiveCordOpacity(
        { ...settings, hoverOpacityBoost: false },
        { isHovering: true, isExpanded: false },
      ),
    ).toBe(0.35);
  });

  it('clamps panel opacity to [0.3, 1.0]', () => {
    expect(computeEffectivePanelOpacity({ panelOpacity: 0.1 })).toBe(0.3);
    expect(computeEffectivePanelOpacity({ panelOpacity: 0.88 })).toBe(0.88);
    expect(computeEffectivePanelOpacity({ panelOpacity: 1.5 })).toBe(1);
  });
});

describe('knot visual states & sorting', () => {
  const profiles = createDefaultAgentProfiles();
  const agents: ConnectedAgent[] = [
    {
      id: 'mcp-1',
      name: 'Antigravity',
      clientType: 'antigravity',
      workingDir: '/Users/demo/workspace/acme-api',
      capabilities: ['dispatch_task', 'steer'],
      status: 'idle',
      currentTaskId: null,
      registeredAt: '2026-12-21T08:00:00.000Z',
      lastHeartbeatAt: '2026-12-21T08:01:00.000Z',
    },
  ];

  it('maps every task status & priority to the right knot visual kind', () => {
    expect(getCordKnotKind({ status: 'completed', priority: 'normal' })).toBe('tight-knot');
    expect(getCordKnotKind({ status: 'pending', priority: 'normal' })).toBe('open-loop');
    expect(getCordKnotKind({ status: 'pending', priority: 'high' })).toBe('accent-tie');
    expect(getCordKnotKind({ status: 'in_progress', priority: 'normal' })).toBe('active-weave');
    expect(getCordKnotKind({ status: 'paused', priority: 'normal' })).toBe('paused-loop');
    expect(getCordKnotKind({ status: 'failed', priority: 'high' })).toBe('failed-knot');

    const metaCli = getTaskVisualMeta(
      makeTask({
        id: 't1',
        title: 'Run tests',
        status: 'in_progress',
        agentTarget: { kind: 'cli', profileId: 'claude' },
      }),
      profiles,
      agents,
    );
    expect(metaCli.statusLabel).toBe('Running · Claude Code');
    expect(metaCli.statusLabelEn).toBe('Running · Claude Code');
    expect(metaCli.statusLabelZh).toBe('执行中 · Claude Code');
    expect(metaCli.agentLabel).toBe('Claude Code');

    const metaMcp = getTaskVisualMeta(
      makeTask({
        id: 't2',
        title: 'Sync docs',
        status: 'paused',
        agentTarget: { kind: 'mcp', agentId: 'mcp-1' },
      }),
      profiles,
      agents,
    );
    expect(metaMcp.statusLabelEn).toBe('Paused · Antigravity');
    expect(metaMcp.isHighPriority).toBe(false);

    // High-priority red-thread sync across all non-pending statuses (running, paused, completed, failed)
    const highRunning = makeTask({
      id: 't-high-run',
      title: 'Urgent running task',
      status: 'in_progress',
      priority: 'high',
    });
    expect(hasHighPriorityCordThread(highRunning)).toBe(true);
    expect(shouldShowInlineRedThreadBadge(highRunning)).toBe(true);
    expect(getTaskVisualMeta(highRunning, profiles, agents).knotKind).toBe('active-weave');
    expect(getTaskVisualMeta(highRunning, profiles, agents).isHighPriority).toBe(true);

    expect(shouldShowInlineRedThreadBadge({ status: 'paused', priority: 'high' })).toBe(true);
    expect(shouldShowInlineRedThreadBadge({ status: 'completed', priority: 'high' })).toBe(true);
    expect(shouldShowInlineRedThreadBadge({ status: 'failed', priority: 'high' })).toBe(true);
    expect(shouldShowInlineRedThreadBadge({ status: 'pending', priority: 'high' })).toBe(false);
    expect(shouldShowInlineRedThreadBadge({ status: 'in_progress', priority: 'normal' })).toBe(false);
    expect(hasHighPriorityCordThread({ priority: 'normal' })).toBe(false);
  });

  it('sorts settled-bottom (default) with active/high-priority/pending at top and completed at bottom, while preserving settled-top and chronological', () => {
    const tasks = [
      makeTask({ id: 'p1', title: 'Pending', status: 'pending', order: 0 }),
      makeTask({ id: 'pHigh', title: 'Urgent', status: 'pending', priority: 'high', order: 3 }),
      makeTask({ id: 'r1', title: 'Running', status: 'in_progress', order: 1 }),
      makeTask({ id: 'c1', title: 'Done 1', status: 'completed', order: 2 }),
      makeTask({ id: 'c2', title: 'Done 2', status: 'completed', order: 1 }),
    ];

    const settledBottom = sortTasksForCord(tasks, 'settled-bottom');
    expect(settledBottom.map((t) => t.id)).toEqual(['r1', 'pHigh', 'p1', 'c2', 'c1']);

    const settledTop = sortTasksForCord(tasks, 'settled-top');
    expect(settledTop.map((t) => t.id)).toEqual(['c2', 'c1', 'r1', 'pHigh', 'p1']);

    const chrono = sortTasksForCord(tasks, 'chronological');
    expect(chrono.map((t) => t.id)).toEqual(['p1', 'r1', 'c2', 'c1', 'pHigh']);
  });

  it('grows collapsed cord height dynamically as more knots accumulate', () => {
    const emptyHeight = computeCollapsedCordHeight([]);
    const threeHeight = computeCollapsedCordHeight([
      { status: 'in_progress', priority: 'normal' },
      { status: 'pending', priority: 'high' },
      { status: 'completed', priority: 'normal' },
    ]);
    const twelveTasks = Array.from({ length: 12 }, (_, idx) => ({
      status: (idx < 8 ? 'pending' : 'completed') as Task['status'],
      priority: 'normal' as Task['priority'],
    }));
    const twelveHeight = computeCollapsedCordHeight(twelveTasks);

    expect(emptyHeight).toBe(224);
    expect(threeHeight).toBeGreaterThan(emptyHeight);
    expect(twelveHeight).toBeGreaterThan(600);
  });

  it('extracts clean folder basenames and filters tasks cleanly', () => {
    expect(formatDirBasename('/Users/demo/workspace/acme-api/')).toBe('acme-api');
    expect(formatDirBasename('/')).toBe('/');
    expect(formatDirBasename(null)).toBe('');

    const tasks = [
      makeTask({ id: '1', title: 'A', status: 'pending' }),
      makeTask({ id: '2', title: 'B', status: 'in_progress' }),
      makeTask({ id: '3', title: 'C', status: 'completed' }),
    ];
    expect(filterTasksByMode(tasks, 'active').map((t) => t.id)).toEqual(['2']);
    expect(filterTasksByMode(tasks, 'completed').map((t) => t.id)).toEqual(['3']);
    expect(filterTasksByMode(tasks, 'pending').map((t) => t.id)).toEqual(['1']);
  });

  it('resolves default agent target for none-target tasks and localizes Antigravity Desktop MCP label', () => {
    const workspaces = [
      {
        id: 'ws-1',
        name: 'acme-api',
        path: '/Users/demo/workspace/acme-api',
        defaultAgentProfileId: 'codex',
        color: '#3D5A80',
        lastUsedAt: null,
      },
    ];
    const detectedProfiles = profiles.map((p) => ({
      ...p,
      detected: p.id === 'claude' || p.id === 'shell',
    }));

    // 1. Respects explicit task target
    expect(
      resolveDefaultAgentTarget(
        makeTask({
          id: 'explicit',
          title: 'Explicit',
          agentTarget: { kind: 'mcp', agentId: 'mcp-1' },
        }),
        workspaces,
        detectedProfiles,
        agents,
      ),
    ).toEqual({ kind: 'mcp', agentId: 'mcp-1' });

    // 2. Falls back to matching workspace defaultAgentProfileId
    expect(
      resolveDefaultAgentTarget(
        makeTask({
          id: 'ws-match',
          title: 'Workspace match',
          workingDir: '/Users/demo/workspace/acme-api/',
        }),
        workspaces,
        detectedProfiles,
        agents,
      ),
    ).toEqual({ kind: 'cli', profileId: 'codex' });

    // 3. Falls back to first detected non-shell CLI
    expect(
      resolveDefaultAgentTarget(
        makeTask({ id: 'cli-fallback', title: 'CLI fallback', workingDir: '/tmp' }),
        workspaces,
        detectedProfiles,
        agents,
      ),
    ).toEqual({ kind: 'cli', profileId: 'claude' });

    // 4. Falls back to online MCP agent when no CLI is detected
    const undetectedProfiles = profiles.map((p) => ({ ...p, detected: false }));
    expect(
      resolveDefaultAgentTarget(
        makeTask({ id: 'mcp-fallback', title: 'MCP fallback', workingDir: '/tmp' }),
        [],
        undetectedProfiles,
        agents,
      ),
    ).toEqual({ kind: 'mcp', agentId: 'mcp-1' });

    // 5. Resolves Antigravity Desktop (MCP) & specific MCP workspace defaults
    const mcpWorkspaces = [
      {
        id: 'ws-agy',
        name: 'Desktop Project',
        path: '/Users/demo/workspace/web-app',
        defaultAgentProfileId: 'mcp-client:antigravity',
        color: '#4F6BF0',
        lastUsedAt: null,
      },
      {
        id: 'ws-mcp-id',
        name: 'Pinned MCP',
        path: '/Users/demo/workspace/design-system',
        defaultAgentProfileId: 'mcp:mcp-1',
        color: '#588157',
        lastUsedAt: null,
      },
    ];
    expect(
      resolveDefaultAgentTarget(
        makeTask({ id: 'agy-ws', title: 'Agy WS', workingDir: '/Users/demo/workspace/web-app/' }),
        mcpWorkspaces,
        detectedProfiles,
        [],
      ),
    ).toEqual({ kind: 'mcp', agentId: 'mcp-client:antigravity' });
    expect(
      resolveDefaultAgentTarget(
        makeTask({
          id: 'pinned-ws',
          title: 'Pinned WS',
          workingDir: '/Users/demo/workspace/design-system',
        }),
        mcpWorkspaces,
        detectedProfiles,
        agents,
      ),
    ).toEqual({ kind: 'mcp', agentId: 'mcp-1' });

    // 6. Visual meta renders Antigravity Desktop localized cleanly for both 'en' (default) and 'zh-CN'
    const agyTask = makeTask({
      id: 'agy-t',
      title: 'Run in desktop',
      status: 'in_progress',
      agentTarget: { kind: 'mcp', agentId: 'mcp-client:antigravity' },
    });
    const agyMetaEn = getTaskVisualMeta(agyTask, profiles, [], 'en');
    expect(agyMetaEn.agentLabel).toBe('Antigravity Desktop');
    expect(agyMetaEn.statusLabel).toBe('Running · Antigravity Desktop');
    expect(agyMetaEn.statusLabelEn).toBe('Running · Antigravity Desktop');

    const agyMetaZh = getTaskVisualMeta(agyTask, profiles, [], 'zh-CN');
    expect(agyMetaZh.agentLabel).toBe('Antigravity 桌面端');
    expect(agyMetaZh.statusLabel).toBe('执行中 · Antigravity 桌面端');
    expect(agyMetaZh.statusLabelZh).toBe('执行中 · Antigravity 桌面端');
  });
});

describe('WebSocket incremental event reducer', () => {
  it('applies task, settings, agent, and command server events immutably', () => {
    let state = createEmptyAppStateSnapshot('/tmp');
    const task = makeTask({ id: 't-100', title: 'Tie first knot' });

    state = applyServerEvent(state, {
      type: 'task.created',
      payload: task,
      timestamp: '2026-12-21T08:05:00.000Z',
    });
    expect(state.tasks).toHaveLength(1);

    state = applyServerEvent(state, {
      type: 'task.updated',
      payload: { ...task, status: 'completed', progress: 100 },
      timestamp: '2026-12-21T08:06:00.000Z',
    });
    expect(state.tasks[0].status).toBe('completed');

    state = applyServerEvent(state, {
      type: 'settings.updated',
      payload: { ...state.settings, cordOpacity: 0.45, dockEdge: 'left', language: 'zh-CN' },
      timestamp: '2026-12-21T08:07:00.000Z',
    });
    expect(state.settings.cordOpacity).toBe(0.45);
    expect(state.settings.dockEdge).toBe('left');
    expect(state.settings.language).toBe('zh-CN');

    state = applyServerEvent(state, {
      type: 'agent.connected',
      payload: {
        id: 'agent-x',
        name: 'Cursor MCP',
        clientType: 'cursor',
        workingDir: '/tmp',
        capabilities: ['dispatch_task'],
        status: 'idle',
        currentTaskId: null,
        registeredAt: '2026-12-21T08:07:00.000Z',
        lastHeartbeatAt: '2026-12-21T08:07:00.000Z',
      },
      timestamp: '2026-12-21T08:07:00.000Z',
    });
    expect(state.connectedAgents).toHaveLength(1);

    state = applyServerEvent(state, {
      type: 'agent.disconnected',
      payload: { id: 'agent-x' },
      timestamp: '2026-12-21T08:08:00.000Z',
    });
    expect(state.connectedAgents[0].status).toBe('disconnected');

    state = applyServerEvent(state, {
      type: 'task.deleted',
      payload: { id: 't-100' },
      timestamp: '2026-12-21T08:09:00.000Z',
    });
    expect(state.tasks).toHaveLength(0);
  });
});

describe('agent capability effort & model display helpers', () => {
  it('distinguishes fixed-effort models (supportedEfforts: []) from unrestricted models and formats family labels cleanly', () => {
    const caps = createFallbackAgentCapabilities();
    const agy = caps.antigravity;
    expect(agy.models).toHaveLength(5);
    expect(agy.defaultModel).toBe('gemini-2.5-pro');
    expect(agy.defaultEffort).toBe('high');
    expect(agy.efforts.map((e) => e.value)).toEqual(['low', 'medium', 'high', 'xhigh']);
    expect(agy.modes.map((m) => m.value)).toEqual([
      'auto',
      'accept-edits',
      'plan',
      'default',
      'turbo',
    ]);

    expect(isFixedEffortModel('gemini-2.5-flash-lite', agy)).toBe(true);
    expect(getAvailableEfforts('gemini-2.5-flash-lite', agy)).toEqual([]);
    expect(sanitizeEffortForModel('xhigh', 'gemini-2.5-flash-lite', agy)).toBeNull();

    expect(isFixedEffortModel('gemini-2.5-pro', agy)).toBe(false);
    expect(getAvailableEfforts('gemini-2.5-pro', agy).map((e) => e.value)).toEqual([
      'low',
      'medium',
      'high',
      'xhigh',
    ]);
    expect(getAvailableEfforts('gemini-2.5-flash', agy).map((e) => e.value)).toEqual([
      'low',
      'medium',
      'high',
    ]);
    expect(sanitizeEffortForModel('xhigh', 'gemini-2.5-flash', agy)).toBeNull();
    expect(sanitizeEffortForModel('high', 'gemini-2.5-flash', agy)).toBe('high');

    // Undefined supportedEfforts falls back to all spec efforts
    const openSpec = {
      ...agy,
      models: [{ value: 'custom-open', label: 'Custom Open' }],
    };
    expect(isFixedEffortModel('custom-open', openSpec)).toBe(false);
    expect(getAvailableEfforts('custom-open', openSpec)).toHaveLength(4);

    // Clean family label formatting without redundant effort suffixes
    expect(formatTaskModelLabel('gemini-2.5-pro', agy, true)).toBe('Gemini 2.5 Pro');
    expect(formatTaskModelLabel('gemini-2.5-pro-xhigh', agy, true)).toBe('Gemini 2.5 Pro');
    expect(formatTaskModelLabel('gemini-2.5-pro-xhigh', agy, false)).toBe('Gemini 2.5 Pro (XHigh)');
    expect(formatTaskModelLabel('gemini-2.5-flash-lite', agy, false)).toBe('Gemini 2.5 Flash Lite');

    // Zero dead controls across codex, claude, gemini, and mcp-client:antigravity fallbacks
    expect(caps.codex.defaultMode).toBe('on-request');
    expect(caps.codex.defaultModel).toBe('gpt-5.4');
    expect(caps.claude.defaultEffort).toBe('medium');
    expect(caps.claude.modes.map((m) => m.value)).toEqual([
      'auto',
      'acceptEdits',
      'plan',
      'manual',
      'dontAsk',
      'turbo',
    ]);
    expect(caps.claude.workflows.map((w) => w.value)).toEqual([
      '/plan',
      '/review',
      '/security-review',
    ]);
    expect(caps.gemini.efforts).toEqual([]);
    expect(caps.gemini.defaultEffort).toBeNull();
    expect(caps.gemini.modes.map((m) => m.value)).toEqual([
      'default',
      'auto_edit',
      'plan',
      'turbo',
    ]);
    expect(caps.gemini.workflows).toEqual([]);
    const mcpAgy = caps['mcp-client:antigravity'];
    expect(mcpAgy.modes).toEqual([]);
    expect(mcpAgy.defaultMode).toBeNull();
    expect(mcpAgy.toggles).toEqual([]);
    expect(mcpAgy.models.some((m) => m.value === 'gemini-2.5-flash-lite')).toBe(true);

    // Compact agent display labels, boilerplate progressNote suppression, and inline options summary
    expect(compactAgentDisplayLabel('OpenAI Codex')).toBe('Codex');
    expect(compactAgentDisplayLabel('Claude Code')).toBe('Claude');
    expect(compactAgentDisplayLabel('Antigravity (agy)')).toBe('Antigravity');
    expect(compactAgentDisplayLabel('Antigravity Desktop')).toBe('Antigravity');
    expect(compactAgentDisplayLabel('Antigravity 桌面端')).toBe('Antigravity');
    expect(compactAgentDisplayLabel('Custom Bot')).toBe('Custom Bot');

    expect(isBoilerplateProgressNote('Tied cleanly', 'completed')).toBe(true);
    expect(
      isBoilerplateProgressNote('已向 Antigravity (agy) 对话发送任务 · 可随时切入查看', 'in_progress'),
    ).toBe(true);
    expect(isBoilerplateProgressNote('正在 tmux 中启动 OpenAI Codex 对话...', 'in_progress')).toBe(true);
    expect(isBoilerplateProgressNote('Running OpenAI Codex in tmux (codex-foo)', 'in_progress')).toBe(true);
    expect(
      isBoilerplateProgressNote('已续接 OpenAI Codex 历史对话 · 可随时切入或输入引导', 'in_progress'),
    ).toBe(true);
    expect(
      substantiveProgressNote('Running vitest suite (14/18 passing)...', 'in_progress'),
    ).toBe('Running vitest suite (14/18 passing)...');
    expect(
      substantiveProgressNote('Waiting for terminal trust/login confirmation', 'in_progress'),
    ).toBe('Waiting for terminal trust/login confirmation');
    expect(substantiveProgressNote('boom-from-stderr', 'failed')).toBe('boom-from-stderr');
    expect(substantiveProgressNote('Tied cleanly', 'completed')).toBeNull();

    const summaryEn = formatInlineAgentOptionsSummary(
      {
        workflow: '/goal',
        model: 'gpt-5.4',
        effort: 'xhigh',
        permissionMode: 'turbo',
        extraFlags: ['--search'],
      },
      caps.codex,
      'en',
    );
    expect(summaryEn.workflow).toBe('/goal');
    expect(summaryEn.details).toEqual(['GPT-5.4', 'XHigh', 'Turbo', 'Web']);

    const summaryZh = formatInlineAgentOptionsSummary(
      {
        workflow: '/goal',
        model: 'gpt-5.4',
        effort: 'xhigh',
        permissionMode: 'turbo',
        extraFlags: ['--search'],
      },
      caps.codex,
      'zh-CN',
    );
    expect(summaryZh.details).toEqual(['GPT-5.4', 'XHigh', 'Turbo', '联网']);
  });
});

describe('single-task accordion & multi-surface route parsing', () => {
  it('enforces single-task accordion transitions (only one expanded task at a time)', () => {
    let expanded = toggleExpandedTaskId(null, 'task-1');
    expect(expanded).toBe('task-1');

    expanded = toggleExpandedTaskId(expanded, 'task-2');
    expect(expanded).toBe('task-2');

    expanded = toggleExpandedTaskId(expanded, 'task-2');
    expect(expanded).toBeNull();
  });

  it('reconciles expandedTaskId when the expanded task is deleted or cleared', () => {
    const tasks = [
      makeTask({ id: 't1', title: 'First' }),
      makeTask({ id: 't2', title: 'Second' }),
    ];

    expect(reconcileExpandedTaskId('t1', tasks)).toBe('t1');
    expect(reconcileExpandedTaskId('t-deleted', tasks)).toBeNull();
    expect(reconcileExpandedTaskId(null, tasks)).toBeNull();
  });

  it('parses independent Electron 4-surface routes (?view=cord|workspace|create|task) and browser preview params', () => {
    const cordRoute = parseAppRoute('?view=cord');
    expect(cordRoute.surface).toBe('cord');
    expect(cordRoute.taskId).toBeNull();
    expect(cordRoute.viewMode).toBe('tasks');

    const workspaceRoute = parseAppRoute('?view=workspace&taskId=task-42&panel=settings');
    expect(workspaceRoute.surface).toBe('workspace');
    expect(workspaceRoute.taskId).toBeNull();
    expect(workspaceRoute.initialTaskId).toBe('task-42');
    expect(workspaceRoute.viewMode).toBe('settings');

    const createRoute = parseAppRoute('?view=create');
    expect(createRoute.surface).toBe('create');
    expect(createRoute.taskId).toBeNull();

    const taskRoute = parseAppRoute('?view=task&taskId=task%2F42%2Bbeta');
    expect(taskRoute.surface).toBe('task');
    expect(taskRoute.taskId).toBe('task/42+beta');
    expect(taskRoute.initialTaskId).toBe('task/42+beta');

    const combinedDefault = parseAppRoute('');
    expect(combinedDefault.surface).toBe('combined');
    expect(combinedDefault.taskId).toBeNull();
    expect(combinedDefault.collapsed).toBe(false);
    expect(combinedDefault.createOpen).toBe(false);

    const legacyMcpPreview = parseAppRoute('?view=mcp&collapsed=0&create=open&theme=dark&dock=left');
    expect(legacyMcpPreview.surface).toBe('combined');
    expect(legacyMcpPreview.viewMode).toBe('mcp');
    expect(legacyMcpPreview.createOpen).toBe(true);
    expect(legacyMcpPreview.themeOverride).toBe('dark');
    expect(legacyMcpPreview.dockOverride).toBe('left');
  });
});

describe('inner-agent activity & session memory helpers', () => {
  const profiles = createDefaultAgentProfiles();

  it('maps every AgentActivityState to semantic labels in both English (default) and Chinese', () => {
    const workingEn = getAgentActivityMeta('working');
    expect(workingEn.label).toBe('Working');
    expect(workingEn.pillLabel).toBe('● Working');
    expect(workingEn.labelZh).toBe('执行中');
    expect(workingEn.pillLabelZh).toBe('● 执行中');
    expect(workingEn.tone).toBe('indigo');
    expect(workingEn.shouldPulse).toBe(true);

    const workingZh = getAgentActivityMeta('working', 'zh-CN');
    expect(workingZh.label).toBe('执行中');
    expect(workingZh.pillLabel).toBe('● 执行中');

    const needsInputEn = getAgentActivityMeta('needs_input', 'en');
    expect(needsInputEn.label).toBe('Needs Input');
    expect(needsInputEn.pillLabel).toBe('? Needs Input');
    expect(needsInputEn.tone).toBe('amber');
    expect(needsInputEn.shouldPulse).toBe(true);

    const needsInputZh = getAgentActivityMeta('needs_input', 'zh-CN');
    expect(needsInputZh.label).toBe('待你回答');
    expect(needsInputZh.pillLabel).toBe('? 待你回答');

    const turnDoneEn = getAgentActivityMeta('turn_completed', 'en');
    expect(turnDoneEn.label).toBe('Done');
    expect(turnDoneEn.pillLabel).toBe('✓ Done');
    expect(turnDoneEn.tone).toBe('emerald');
    expect(turnDoneEn.shouldPulse).toBe(false);

    const turnDoneZh = getAgentActivityMeta('turn_completed', 'zh-CN');
    expect(turnDoneZh.label).toBe('已跑完');
    expect(turnDoneZh.pillLabel).toBe('✓ 已跑完');

    const idleEn = getAgentActivityMeta('idle', 'en');
    expect(idleEn.label).toBe('Idle');
    expect(idleEn.pillLabel).toBe('Idle');
    expect(idleEn.tone).toBe('muted');
    expect(idleEn.shouldPulse).toBe(false);

    const idleZh = getAgentActivityMeta('idle', 'zh-CN');
    expect(idleZh.label).toBe('待命');
    expect(idleZh.pillLabel).toBe('待命');

    expect(getAgentActivityMeta(undefined).activity).toBe('idle');
    expect(getAgentActivityMeta(null).activity).toBe('idle');
  });

  it('computes effective activity, short session IDs, localized milestone labels, relative time, and live tmux attachment', () => {
    expect(
      getEffectiveAgentActivity({ status: 'in_progress', agentActivity: 'needs_input' }),
    ).toBe('needs_input');
    expect(
      getEffectiveAgentActivity({ status: 'completed', agentActivity: 'working' }),
    ).toBe('idle');
    expect(
      getEffectiveAgentActivity({ status: 'failed', agentActivity: 'turn_completed' }),
    ).toBe('idle');
    expect(getEffectiveAgentActivity({ status: 'in_progress' })).toBe('idle');

    expect(formatShortSessionId('d723c71b-02f4-4049-bbdb-27cf51fcc14a')).toBe('d723c71b');
    expect(formatShortSessionId('  short1  ')).toBe('short1');
    expect(formatShortSessionId('   ')).toBeNull();
    expect(formatShortSessionId(null)).toBeNull();
    expect(formatShortSessionId(undefined)).toBeNull();

    // Default English milestone source labels
    expect(getMilestoneSourceLabel('terminal')).toBe('Terminal');
    expect(getMilestoneSourceLabel('session')).toBe('Session');
    expect(getMilestoneSourceLabel('mcp')).toBe('MCP');

    // Simplified Chinese milestone source labels
    expect(getMilestoneSourceLabel('terminal', 'zh-CN')).toBe('终端');
    expect(getMilestoneSourceLabel('session', 'zh-CN')).toBe('会话');
    expect(getMilestoneSourceLabel('mcp', 'zh-CN')).toBe('MCP');

    // Relative time localization
    const baseMs = Date.parse('2026-12-22T10:00:00.000Z');
    expect(formatRelativeTime('2026-12-22T09:59:55.000Z', baseMs, 'en')).toBe('just now');
    expect(formatRelativeTime('2026-12-22T09:59:55.000Z', baseMs, 'zh-CN')).toBe('刚刚');
    expect(formatRelativeTime('2026-12-22T09:55:00.000Z', baseMs, 'en')).toBe('5m ago');
    expect(formatRelativeTime('2026-12-22T09:55:00.000Z', baseMs, 'zh-CN')).toBe('5m 前');

    expect(formatMilestoneTime('2026-12-22T08:05:00.000Z')).toMatch(/^\d{2}:\d{2}$/);
    expect(formatMilestoneTime('not-a-date')).toBe('');

    expect(
      resolveSessionAgentLabel(
        { agentTarget: { kind: 'cli', profileId: 'codex' }, sessionProfileId: 'claude' },
        profiles,
        [],
      ),
    ).toBe('Claude');
    expect(
      resolveSessionAgentLabel(
        { agentTarget: { kind: 'cli', profileId: 'codex' }, sessionProfileId: null },
        profiles,
        [],
      ),
    ).toBe('Codex');

    expect(
      hasLiveTmuxAttachment(
        { activeRunId: 'run-1' },
        { id: 'run-1', status: 'running', tmuxWindowId: '@2' },
      ),
    ).toBe(true);
    expect(
      hasLiveTmuxAttachment(
        { activeRunId: null },
        { id: 'run-1', status: 'cancelled', tmuxWindowId: '@2' },
      ),
    ).toBe(false);
    expect(
      hasLiveTmuxAttachment(
        { activeRunId: 'run-1' },
        { id: 'run-1', status: 'running', tmuxWindowId: '@2' },
        { available: true, paneDead: true },
      ),
    ).toBe(false);
    expect(hasLiveTmuxAttachment({ activeRunId: null }, undefined)).toBe(false);
  });
});
