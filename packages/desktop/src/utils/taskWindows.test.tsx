import {
  createDefaultAgentProfiles,
  createDefaultAppearanceSettings,
  type AgentLogEntry,
  type AgentRun,
  type Task,
} from '@knotty/shared';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ExpandedPanel } from '../components/ExpandedPanel';
import { KnotCord } from '../components/KnotCord';
import { TaskDetailWindow } from '../components/TaskDetailWindow';
import { TaskRow } from '../components/TaskRow';
import {
  createFallbackAgentCapabilities,
  createFallbackMcpConfigs,
} from '../services/demoData';
import { parseAppRoute } from './cord';
import {
  COMPACT_HUB_WINDOW_SIZE,
  CREATE_TASK_WINDOW_SIZE,
  DEFAULT_TASK_WINDOW_SIZE,
  TASK_WINDOW_CASCADE_STEP,
  addOpenTaskId,
  buildTaskWindowSearch,
  computeCascadedTaskWindowBounds,
  reconcileOpenTaskIds,
  removeOpenTaskId,
  shouldAutoCloseTaskWindow,
} from './taskWindows';

function makeTask(partial: Partial<Task> & { id: string; title: string }): Task {
  return {
    description: '',
    status: 'pending',
    priority: 'normal',
    workingDir: '/Users/demo/workspace/acme-api',
    agentTarget: { kind: 'cli', profileId: 'codex' },
    agentOptions: null,
    resumeSessionId: null,
    progress: null,
    progressNote: null,
    activeRunId: null,
    order: 0,
    createdAt: '2026-12-22T08:00:00.000Z',
    updatedAt: '2026-12-22T08:00:00.000Z',
    completedAt: null,
    ...partial,
  };
}

const noop = () => {};
const asyncNoop = async () => {};

describe('per-task independent window coordination', () => {
  it('defines exact 4-surface window dimensions and cascade offsets', () => {
    expect(DEFAULT_TASK_WINDOW_SIZE).toEqual({
      width: 680,
      height: 580,
      minWidth: 500,
      minHeight: 420,
    });
    expect(COMPACT_HUB_WINDOW_SIZE).toEqual({
      width: 460,
      height: 600,
      minWidth: 380,
      minHeight: 420,
    });
    expect(CREATE_TASK_WINDOW_SIZE).toEqual({
      width: 580,
      height: 620,
      minWidth: 480,
      minHeight: 460,
    });
    expect(TASK_WINDOW_CASCADE_STEP).toEqual({ x: 28, y: 28 });
  });

  it('builds and parses URL-encoded ?view=task&taskId=... routes cleanly', () => {
    const id = 'task/special+id 99';
    const search = buildTaskWindowSearch(id);
    expect(search).toBe('?view=task&taskId=task%2Fspecial%2Bid%2099');

    const parsed = parseAppRoute(search);
    expect(parsed.surface).toBe('task');
    expect(parsed.taskId).toBe(id);
  });

  it('cascades multiple simultaneously open task windows by +28px, +28px within workArea', () => {
    const workArea = { x: 0, y: 25, width: 1728, height: 1055 };

    const first = computeCascadedTaskWindowBounds([], workArea, 'right');
    expect(first.width).toBe(680);
    expect(first.height).toBe(580);

    const second = computeCascadedTaskWindowBounds([first], workArea, 'right');
    expect(second.x - first.x).toBe(28);
    expect(second.y - first.y).toBe(28);

    const third = computeCascadedTaskWindowBounds([first, second], workArea, 'right');
    expect(third.x - second.x).toBe(28);
    expect(third.y - second.y).toBe(28);

    const reused = computeCascadedTaskWindowBounds([second, third], workArea, 'right');
    expect(reused.x).toBe(first.x);
    expect(reused.y).toBe(first.y);
  });

  it('clamps task window bounds cleanly inside compact displays', () => {
    const smallDisplay = { x: 0, y: 0, width: 800, height: 600 };
    const bounds = computeCascadedTaskWindowBounds([], smallDisplay, 'left');
    expect(bounds.width).toBeGreaterThanOrEqual(DEFAULT_TASK_WINDOW_SIZE.minWidth);
    expect(bounds.height).toBeGreaterThanOrEqual(DEFAULT_TASK_WINDOW_SIZE.minHeight);
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(smallDisplay.width);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(smallDisplay.height);
  });

  it('manages open-task ID registry immutably and determines deletion auto-close safely', () => {
    let openIds: string[] = [];
    openIds = addOpenTaskId(openIds, 'task-1');
    openIds = addOpenTaskId(openIds, 'task-2');
    openIds = addOpenTaskId(openIds, 'task-1');
    expect(openIds).toEqual(['task-1', 'task-2']);

    openIds = removeOpenTaskId(openIds, 'task-1');
    expect(openIds).toEqual(['task-2']);

    const tasks = [makeTask({ id: 'task-2', title: 'Keep me' })];
    expect(reconcileOpenTaskIds(['task-1', 'task-2', 'task-3'], tasks)).toEqual(['task-2']);

    expect(shouldAutoCloseTaskWindow('task-new', false, tasks)).toBe(false);
    expect(shouldAutoCloseTaskWindow('task-2', true, tasks)).toBe(false);
    expect(shouldAutoCloseTaskWindow('task-deleted', true, tasks)).toBe(true);
  });
});

describe('compact Task Hub row & 4-surface component rendering', () => {
  const profiles = createDefaultAgentProfiles();
  const capabilities = createFallbackAgentCapabilities();
  const settingsEn = createDefaultAppearanceSettings();
  const settingsZh = { ...settingsEn, language: 'zh-CN' as const };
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

  it('renders TaskRow strictly compact without inline console and toggles subtle Open / 已开窗 badge', () => {
    const runningTask = makeTask({
      id: 'task-run',
      title: 'Implement per-task OS windows',
      description: 'Should NOT be rendered inline inside the compact hub row',
      status: 'in_progress',
      progress: 64,
    });
    const run: AgentRun = {
      id: 'run-1',
      taskId: 'task-run',
      targetKind: 'cli',
      targetId: 'codex',
      workingDir: '/Users/demo/workspace/acme-api',
      pid: 12345,
      status: 'running',
      startedAt: '2026-12-22T08:00:00.000Z',
      endedAt: null,
      exitCode: null,
      error: null,
      tmuxSession: 'knotty',
      tmuxWindowId: '@2',
      tmuxWindowName: 'codex-win',
      tmuxPaneId: '%2',
    };

    const closedHtml = renderToStaticMarkup(
      React.createElement(TaskRow, {
        task: runningTask,
        latestRun: run,
        agentProfiles: profiles,
        connectedAgents: [],
        agentCapabilities: capabilities,
        workspaces,
        isWindowOpen: false,
        onOpenTaskWindow: noop,
        onToggleComplete: noop,
        onUpdateTask: asyncNoop,
        onFocusTask: asyncNoop,
      }),
    );

    expect(closedHtml).toContain('Implement per-task OS windows');
    expect(closedHtml).toContain('64%');
    expect(closedHtml).toContain('data-window-open="false"');
    expect(closedHtml).not.toContain('task-open-badge-task-run');
    expect(closedHtml).not.toContain('task-detail-task-run');
    expect(closedHtml).not.toContain('task-console-task-run');
    expect(closedHtml).not.toContain('Should NOT be rendered inline');

    const openHtmlEn = renderToStaticMarkup(
      React.createElement(TaskRow, {
        task: runningTask,
        latestRun: run,
        agentProfiles: profiles,
        connectedAgents: [],
        agentCapabilities: capabilities,
        workspaces,
        isWindowOpen: true,
        onOpenTaskWindow: noop,
        onToggleComplete: noop,
        onUpdateTask: asyncNoop,
        onFocusTask: asyncNoop,
      }),
    );

    expect(openHtmlEn).toContain('data-window-open="true"');
    expect(openHtmlEn).toContain('Open');
    expect(openHtmlEn).toContain('task-open-badge-task-run');

    const openHtmlZh = renderToStaticMarkup(
      React.createElement(TaskRow, {
        task: runningTask,
        latestRun: run,
        agentProfiles: profiles,
        connectedAgents: [],
        agentCapabilities: capabilities,
        workspaces,
        language: 'zh-CN',
        isWindowOpen: true,
        onOpenTaskWindow: noop,
        onToggleComplete: noop,
        onUpdateTask: asyncNoop,
        onFocusTask: asyncNoop,
      }),
    );
    expect(openHtmlZh).toContain('已开窗');
  });

  it('renders Compact Task Hub with live open-window badge & close-all control in EN and ZH', () => {
    const tasks = [
      makeTask({ id: 't1', title: 'Alpha task', status: 'in_progress' }),
      makeTask({ id: 't2', title: 'Beta task', status: 'pending' }),
    ];

    const hubProps = {
      visibleTasks: tasks,
      allTasks: tasks,
      allTasksCount: tasks.length,
      completedCount: 0,
      workspaces,
      agentProfiles: profiles,
      connectedAgents: [],
      runs: [],
      commands: [],
      mcpConfigs: createFallbackMcpConfigs('http://127.0.0.1:47891'),
      agentCapabilities: capabilities,
      tmuxAvailable: true,
      tmuxSessionName: 'knotty',
      externalSessions: [],
      isLoadingExternalSessions: false,
      connectionMode: 'live' as const,
      filterMode: 'all' as const,
      viewMode: 'tasks' as const,
      opacityPopoverOpen: false,
      openTaskIds: ['t1'],
      isDetachedWindow: true,
      isPinned: false,
      onTogglePin: noop,
      onOpenCreateTask: noop,
      onOpenTaskWindow: noop,
      onCloseAllTaskWindows: noop,
      onFilterModeChange: noop,
      onViewModeChange: noop,
      onToggleOpacityPopover: noop,
      onCloseOpacityPopover: noop,
      onCollapse: noop,
      onUpdateSettings: noop,
      onDockEdgeChange: noop,
      onCreateTask: async () => null,
      onToggleComplete: noop,
      onUpdateTask: asyncNoop,
      onClearCompleted: asyncNoop,
      onPauseTask: asyncNoop,
      onResumeTask: asyncNoop,
      onCancelTask: asyncNoop,
      onSteerTask: asyncNoop,
      onFocusTask: asyncNoop,
      onCreateWorkspace: asyncNoop,
      onUpdateWorkspace: asyncNoop,
      onDeleteWorkspace: asyncNoop,
      onCreateAgentProfile: asyncNoop,
      onDeleteAgentProfile: asyncNoop,
      onSendAgentCommand: asyncNoop,
      onRefreshExternalSessions: asyncNoop,
      onImportExternalSession: async () => null,
      onLocateImportedTask: noop,
      onToast: noop,
    };

    const hubEn = renderToStaticMarkup(
      React.createElement(ExpandedPanel, { ...hubProps, settings: settingsEn }),
    );
    expect(hubEn).toContain('1 open');
    expect(hubEn).toContain('header-close-all-tasks-btn');
    expect(hubEn).toContain('task-open-badge-t1');
    expect(hubEn).not.toContain('task-open-badge-t2');
    expect(hubEn).not.toContain('header-width-btn');
    expect(hubEn).toContain('Knots: 0/2');
    expect(hubEn).toContain('Clear');

    const hubZh = renderToStaticMarkup(
      React.createElement(ExpandedPanel, { ...hubProps, settings: settingsZh }),
    );
    expect(hubZh).toContain('1 窗已开');
    expect(hubZh).toContain('结绳：0/2');
    expect(hubZh).toContain('解绳');
  });

  it('renders standalone TaskDetailWindow with hero title, pin/close controls, actions, and full-height live console in EN and ZH', () => {
    const task = makeTask({
      id: 'task-solo',
      title: 'Standalone Per-Task Console Window',
      description: 'Inspect ANSI output and steer agent independently',
      status: 'in_progress',
      progress: 50,
      progressNote: 'Running unit test suite...',
    });
    const run: AgentRun = {
      id: 'run-solo',
      taskId: 'task-solo',
      targetKind: 'cli',
      targetId: 'codex',
      workingDir: '/Users/demo/workspace/acme-api',
      pid: 9999,
      status: 'running',
      startedAt: '2026-12-22T08:00:00.000Z',
      endedAt: null,
      exitCode: null,
      error: null,
      tmuxSession: 'knotty',
      tmuxWindowId: '@4',
      tmuxWindowName: 'codex-solo',
      tmuxPaneId: '%4',
    };
    const logs: AgentLogEntry[] = [
      {
        id: 'log-1',
        runId: 'run-solo',
        taskId: 'task-solo',
        stream: 'stdout',
        text: 'All checks green',
        timestamp: '2026-12-22T08:01:00.000Z',
      },
    ];

    const htmlEn = renderToStaticMarkup(
      React.createElement(TaskDetailWindow, {
        taskId: task.id,
        task,
        latestRun: run,
        agentProfiles: profiles,
        connectedAgents: [],
        agentCapabilities: capabilities,
        workspaces,
        logs,
        panelOpacity: 0.9,
        isPinned: true,
        presentation: 'window',
        onTogglePin: noop,
        onClose: noop,
        onToggleComplete: noop,
        onUpdateTask: asyncNoop,
        onDeleteTask: asyncNoop,
        onDispatch: asyncNoop,
        onPause: asyncNoop,
        onResume: asyncNoop,
        onCancel: asyncNoop,
        onSteer: asyncNoop,
        onFocusTask: asyncNoop,
        onLoadTaskLogs: asyncNoop,
        onFetchTaskScreen: async () => null,
      }),
    );

    expect(htmlEn).toContain('task-detail-window-task-solo');
    expect(htmlEn).toContain('Standalone Per-Task Console Window');
    expect(htmlEn).toContain('Inspect ANSI output and steer agent independently');
    expect(htmlEn).toContain('Running unit test suite...');
    expect(htmlEn).toContain('task-window-pin-btn');
    expect(htmlEn).toContain('aria-pressed="true"');
    expect(htmlEn).toContain('task-window-close-btn');
    expect(htmlEn).toContain('Open Terminal');
    expect(htmlEn).toContain('Pause');
    expect(htmlEn).toContain('Steer');
    expect(htmlEn).toContain('Stop');
    expect(htmlEn).toContain('Priority');
    expect(htmlEn).toContain('task-console-task-solo');
    expect(htmlEn).toContain('task-window-steer-input');

    const htmlZh = renderToStaticMarkup(
      React.createElement(TaskDetailWindow, {
        taskId: task.id,
        task,
        latestRun: run,
        agentProfiles: profiles,
        connectedAgents: [],
        agentCapabilities: capabilities,
        workspaces,
        logs,
        panelOpacity: 0.9,
        isPinned: true,
        language: 'zh-CN',
        presentation: 'window',
        onTogglePin: noop,
        onClose: noop,
        onToggleComplete: noop,
        onUpdateTask: asyncNoop,
        onDeleteTask: asyncNoop,
        onDispatch: asyncNoop,
        onPause: asyncNoop,
        onResume: asyncNoop,
        onCancel: asyncNoop,
        onSteer: asyncNoop,
        onFocusTask: asyncNoop,
        onLoadTaskLogs: asyncNoop,
        onFetchTaskScreen: async () => null,
      }),
    );
    expect(htmlZh).toContain('切入终端');
    expect(htmlZh).toContain('暂停');
    expect(htmlZh).toContain('引导');
    expect(htmlZh).toContain('停止');
    expect(htmlZh).toContain('红绳');
  });

  it('renders Floating Cord with standalone "+" quick-create button and open-window knot indicators', () => {
    const tasks = [
      makeTask({ id: 'k1', title: 'Open Knot', status: 'in_progress' }),
      makeTask({ id: 'k2', title: 'Closed Knot', status: 'pending' }),
    ];

    const cordHtml = renderToStaticMarkup(
      React.createElement(KnotCord, {
        tasks,
        settings: settingsEn,
        agentProfiles: profiles,
        connectedAgents: [],
        openTaskIds: ['k1'],
        recentlyTiedTaskId: null,
        onOpenWorkspace: noop,
        onOpenCreateTask: noop,
        onSelectTask: noop,
        onToggleTask: noop,
        onDispatchTask: noop,
        onOpacityChange: noop,
        onPinDragStart: noop,
        swayDirection: 'none',
      }),
    );

    expect(cordHtml).toContain('cord-new-task-btn');
    expect(cordHtml).toContain('data-task-id="k1" data-window-open="true"');
    expect(cordHtml).toContain('data-task-id="k2" data-window-open="false"');
    expect(cordHtml).toContain('knotty-open-window-ring');
  });

  it('syncs coral-red priority thread on running/paused cord knots, task hub rows, and draggable task detail headers', () => {
    const runningHigh = makeTask({
      id: 'k-high-run',
      title: 'High-priority running task with full-header drag',
      status: 'in_progress',
      priority: 'high',
    });
    const pausedHigh = makeTask({
      id: 'k-high-pause',
      title: 'High-priority paused task',
      status: 'paused',
      priority: 'high',
    });
    const runningNormal = makeTask({
      id: 'k-norm-run',
      title: 'Normal running task',
      status: 'in_progress',
      priority: 'normal',
    });
    const run: AgentRun = {
      id: 'run-high',
      taskId: runningHigh.id,
      targetKind: 'cli',
      targetId: 'codex',
      workingDir: '/Users/demo/workspace/acme-api',
      pid: 7777,
      status: 'running',
      startedAt: '2026-12-22T08:00:00.000Z',
      endedAt: null,
      exitCode: null,
      error: null,
      tmuxSession: 'knotty',
      tmuxWindowId: '@7',
      tmuxWindowName: 'codex-high',
      tmuxPaneId: '%7',
    };

    const cordHtml = renderToStaticMarkup(
      React.createElement(KnotCord, {
        tasks: [runningHigh, pausedHigh, runningNormal],
        settings: settingsEn,
        agentProfiles: profiles,
        connectedAgents: [],
        openTaskIds: [runningHigh.id],
        recentlyTiedTaskId: null,
        onOpenWorkspace: noop,
        onOpenCreateTask: noop,
        onSelectTask: noop,
        onToggleTask: noop,
        onDispatchTask: noop,
        onOpacityChange: noop,
        onPinDragStart: noop,
        swayDirection: 'none',
      }),
    );
    expect(cordHtml).toContain(
      'data-task-id="k-high-run" data-window-open="true" data-priority="high" data-high-priority-thread="true"',
    );
    expect(cordHtml).toContain(
      'data-task-id="k-high-pause" data-window-open="false" data-priority="high" data-high-priority-thread="true"',
    );
    expect(cordHtml).toContain(
      'data-task-id="k-norm-run" data-window-open="false" data-priority="normal" data-high-priority-thread="false"',
    );
    expect(cordHtml).toContain('url(#knottyActivePriorityAura)');
    expect(cordHtml).toContain('knotty-red-thread-accent');

    const highRowHtmlEn = renderToStaticMarkup(
      React.createElement(TaskRow, {
        task: runningHigh,
        latestRun: run,
        agentProfiles: profiles,
        connectedAgents: [],
        agentCapabilities: capabilities,
        workspaces,
        isWindowOpen: true,
        onOpenTaskWindow: noop,
        onToggleComplete: noop,
        onUpdateTask: asyncNoop,
        onFocusTask: asyncNoop,
      }),
    );
    expect(highRowHtmlEn).toContain('task-row-red-thread-badge-k-high-run');
    expect(highRowHtmlEn).toContain('Priority');

    const highRowHtmlZh = renderToStaticMarkup(
      React.createElement(TaskRow, {
        task: runningHigh,
        latestRun: run,
        agentProfiles: profiles,
        connectedAgents: [],
        agentCapabilities: capabilities,
        workspaces,
        language: 'zh-CN',
        isWindowOpen: true,
        onOpenTaskWindow: noop,
        onToggleComplete: noop,
        onUpdateTask: asyncNoop,
        onFocusTask: asyncNoop,
      }),
    );
    expect(highRowHtmlZh).toContain('红绳');

    const normalRowHtml = renderToStaticMarkup(
      React.createElement(TaskRow, {
        task: runningNormal,
        agentProfiles: profiles,
        connectedAgents: [],
        agentCapabilities: capabilities,
        workspaces,
        isWindowOpen: false,
        onOpenTaskWindow: noop,
        onToggleComplete: noop,
        onUpdateTask: asyncNoop,
        onFocusTask: asyncNoop,
      }),
    );
    expect(normalRowHtml).not.toContain('task-row-red-thread-badge-k-norm-run');

    const detailHtml = renderToStaticMarkup(
      React.createElement(TaskDetailWindow, {
        taskId: runningHigh.id,
        task: runningHigh,
        latestRun: run,
        agentProfiles: profiles,
        connectedAgents: [],
        agentCapabilities: capabilities,
        workspaces,
        logs: [],
        panelOpacity: 0.9,
        isPinned: false,
        presentation: 'window',
        onTogglePin: noop,
        onClose: noop,
        onToggleComplete: noop,
        onUpdateTask: asyncNoop,
        onDeleteTask: asyncNoop,
        onDispatch: asyncNoop,
        onPause: asyncNoop,
        onResume: asyncNoop,
        onCancel: asyncNoop,
        onSteer: asyncNoop,
        onFocusTask: asyncNoop,
        onLoadTaskLogs: asyncNoop,
        onFetchTaskScreen: async () => null,
      }),
    );
    expect(detailHtml).toContain('knotty-task-window-header knotty-drag-region');
    expect(detailHtml).not.toContain('knotty-task-meta-line knotty-no-drag');
    expect(detailHtml).toContain('task-window-red-thread-badge');
    expect(detailHtml).toContain('knotty-tmux-micro knotty-no-drag');
  });
});
