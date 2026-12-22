import {
  createDefaultAgentProfiles,
  createDefaultAppearanceSettings,
  type AgentRun,
  type Task,
  type TaskProgressMilestone,
} from '@knotty/shared';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KnotCord } from '../components/KnotCord';
import { TaskDetailWindow } from '../components/TaskDetailWindow';
import { TaskRow } from '../components/TaskRow';
import { KnottyApiClient } from '../services/api';
import { createFallbackAgentCapabilities } from '../services/demoData';

function makeTask(partial: Partial<Task> & { id: string; title: string }): Task {
  return {
    description: '',
    status: 'pending',
    priority: 'normal',
    workingDir: '/Users/demo/workspace/acme-api',
    agentTarget: { kind: 'cli', profileId: 'codex' },
    agentOptions: null,
    resumeSessionId: null,
    sessionProfileId: null,
    sessionBoundAt: null,
    initialPromptDispatched: false,
    agentActivity: 'idle',
    agentActivityDetail: null,
    agentActivityUpdatedAt: null,
    progressMilestones: [],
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

function makeRun(partial: Partial<AgentRun> & { id: string; taskId: string }): AgentRun {
  return {
    targetKind: 'cli',
    targetId: 'codex',
    workingDir: '/Users/demo/workspace/acme-api',
    pid: 4242,
    status: 'running',
    startedAt: '2026-12-22T08:00:00.000Z',
    endedAt: null,
    exitCode: null,
    error: null,
    tmuxSession: 'knotty',
    tmuxWindowId: '@4',
    tmuxWindowName: 'codex-session',
    tmuxPaneId: '%4',
    ...partial,
  };
}

const noop = () => {};
const asyncNoop = async () => {};

describe('KnottyApiClient session memory & anti-duplicate dispatch payloads', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('forwards freshSession & followUpPrompt in dispatchTask and clears session fields in unbindTaskSession', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ task: makeTask({ id: 't-api', title: 'API task' }) }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const client = new KnottyApiClient('http://127.0.0.1:47891');
    await client.dispatchTask('t-api', {
      freshSession: true,
      followUpPrompt: 'Continue validating edge cases',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [dispatchUrl, dispatchInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(dispatchUrl).toBe('http://127.0.0.1:47891/api/tasks/t-api/dispatch');
    expect(dispatchInit.method).toBe('POST');
    expect(JSON.parse(String(dispatchInit.body))).toEqual({
      freshSession: true,
      followUpPrompt: 'Continue validating edge cases',
    });

    await client.unbindTaskSession('t-api');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [unbindUrl, unbindInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(unbindUrl).toBe('http://127.0.0.1:47891/api/tasks/t-api');
    expect(unbindInit.method).toBe('PATCH');
    expect(JSON.parse(String(unbindInit.body))).toEqual({
      resumeSessionId: null,
      sessionProfileId: null,
      sessionBoundAt: null,
      initialPromptDispatched: false,
    });
  });
});

describe('Floating Cord & Hover Bubble inner-agent activity rendering (en & zh-CN)', () => {
  const profiles = createDefaultAgentProfiles();
  const settingsEn = createDefaultAppearanceSettings();
  const settingsZh = { ...settingsEn, language: 'zh-CN' as const };

  it('differentiates working, needs_input, turn_completed, and idle active knots on the cord', () => {
    const workingTask = makeTask({
      id: 'k-working',
      title: 'Running tests',
      status: 'in_progress',
      agentActivity: 'working',
    });
    const needsInputTask = makeTask({
      id: 'k-needs-input',
      title: 'Awaiting decision',
      status: 'in_progress',
      priority: 'high',
      agentActivity: 'needs_input',
      agentActivityDetail: 'Keep legacy API compatibility layer?',
    });
    const turnCompletedTask = makeTask({
      id: 'k-turn-done',
      title: 'Finished refactor',
      status: 'in_progress',
      agentActivity: 'turn_completed',
      agentActivityDetail: '18/18 unit tests passing',
    });
    const idleTask = makeTask({
      id: 'k-idle',
      title: 'Standing by',
      status: 'in_progress',
      agentActivity: 'idle',
    });

    const html = renderToStaticMarkup(
      React.createElement(KnotCord, {
        tasks: [workingTask, needsInputTask, turnCompletedTask, idleTask],
        settings: settingsEn,
        agentProfiles: profiles,
        connectedAgents: [],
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

    expect(html).toContain('data-task-id="k-working"');
    expect(html).toContain('data-agent-activity="working"');
    expect(html).toContain('knotty-weave-halo is-working');

    expect(html).toContain('data-task-id="k-needs-input"');
    expect(html).toContain('data-agent-activity="needs_input"');
    expect(html).toContain('url(#knottyNeedsInputAura)');
    expect(html).toContain('knotty-weave-halo is-needs-input');
    expect(html).toContain('data-activity-badge="needs_input"');
    expect(html).toContain('knotty-red-thread-accent');

    expect(html).toContain('data-task-id="k-turn-done"');
    expect(html).toContain('data-agent-activity="turn_completed"');
    expect(html).toContain('data-activity-badge="turn_completed"');

    expect(html).toContain('data-task-id="k-idle"');
    expect(html).toContain('data-agent-activity="idle"');
    expect(html).toContain('knotty-weave-halo is-steady');

    const turnDoneOnlyHtml = renderToStaticMarkup(
      React.createElement(KnotCord, {
        tasks: [turnCompletedTask],
        settings: settingsEn,
        agentProfiles: profiles,
        connectedAgents: [],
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
    expect(turnDoneOnlyHtml).not.toContain('knotty-weave-halo');
    expect(turnDoneOnlyHtml).toContain('data-activity-badge="turn_completed"');
  });

  it('renders hover micro-tooltip bubble cleanly in English (default) and Chinese (zh-CN)', () => {
    const rememberedTask = makeTask({
      id: 'k-remembered',
      title: 'Fix reconnect race',
      status: 'pending',
      resumeSessionId: 'd723c71b-02f4-4049-bbdb-27cf51fcc14a',
      sessionProfileId: 'antigravity',
      agentActivity: 'needs_input',
      agentActivityDetail: 'Increase backoff cap to 15s?',
    });
    const freshTask = makeTask({
      id: 'k-fresh',
      title: 'Brand new task',
      status: 'pending',
      resumeSessionId: null,
      agentActivity: 'idle',
    });

    // English (default)
    const rememberedEn = renderToStaticMarkup(
      React.createElement(KnotCord, {
        tasks: [rememberedTask, freshTask],
        settings: settingsEn,
        agentProfiles: profiles,
        connectedAgents: [],
        initialHoveredTaskId: rememberedTask.id,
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
    expect(rememberedEn).toContain('? Needs Input');
    expect(rememberedEn).toContain('🔗 d723c71b');
    expect(rememberedEn).toContain('Increase backoff cap to 15s?');
    expect(rememberedEn).toContain('Open Window');
    expect(rememberedEn).toContain('Tie Knot');
    expect(rememberedEn).toContain('Resume');
    expect(rememberedEn).not.toContain('hover-bubble-dispatch-btn');

    // Chinese (zh-CN)
    const rememberedZh = renderToStaticMarkup(
      React.createElement(KnotCord, {
        tasks: [rememberedTask, freshTask],
        settings: settingsZh,
        agentProfiles: profiles,
        connectedAgents: [],
        initialHoveredTaskId: rememberedTask.id,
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
    expect(rememberedZh).toContain('? 待你回答');
    expect(rememberedZh).toContain('打开窗口');
    expect(rememberedZh).toContain('打结');
    expect(rememberedZh).toContain('续接');

    // Fresh task: Dispatch in EN, 派发 in ZH
    const freshEn = renderToStaticMarkup(
      React.createElement(KnotCord, {
        tasks: [rememberedTask, freshTask],
        settings: settingsEn,
        agentProfiles: profiles,
        connectedAgents: [],
        initialHoveredTaskId: freshTask.id,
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
    expect(freshEn).toContain('hover-bubble-dispatch-btn');
    expect(freshEn).toContain('Dispatch');
    expect(freshEn).not.toContain('hover-bubble-resume-btn');

    const freshZh = renderToStaticMarkup(
      React.createElement(KnotCord, {
        tasks: [rememberedTask, freshTask],
        settings: settingsZh,
        agentProfiles: profiles,
        connectedAgents: [],
        initialHoveredTaskId: freshTask.id,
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
    expect(freshZh).toContain('派发');
  });
});

describe('Compact Task Hub (TaskRow) inner-activity, session pill & 1-line detail preview', () => {
  const profiles = createDefaultAgentProfiles();
  const capabilities = createFallbackAgentCapabilities();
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

  it('displays real inner-activity status, bound 🔗 <8char> pill, and 1-line detail preview in both EN and ZH', () => {
    const needsInputTask = makeTask({
      id: 'row-ask',
      title: 'Migrate DB schema',
      status: 'in_progress',
      agentTarget: { kind: 'cli', profileId: 'codex' },
      resumeSessionId: '01a29b60-c1e4-7a10-b9b2-51779bb50ee8',
      agentActivity: 'needs_input',
      agentActivityDetail: 'Confirm destructive schema migration?',
    });

    const askEn = renderToStaticMarkup(
      React.createElement(TaskRow, {
        task: needsInputTask,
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
    expect(askEn).toContain('? Needs Input · Codex');
    expect(askEn).toContain('🔗 01a29b60');
    expect(askEn).toContain('Confirm destructive schema migration?');

    const askZh = renderToStaticMarkup(
      React.createElement(TaskRow, {
        task: needsInputTask,
        agentProfiles: profiles,
        connectedAgents: [],
        agentCapabilities: capabilities,
        workspaces,
        language: 'zh-CN',
        isWindowOpen: false,
        onOpenTaskWindow: noop,
        onToggleComplete: noop,
        onUpdateTask: asyncNoop,
        onFocusTask: asyncNoop,
      }),
    );
    expect(askZh).toContain('? 待你回答 · Codex');

    const turnDoneTask = makeTask({
      id: 'row-done',
      title: 'Build desktop bundle',
      status: 'in_progress',
      agentTarget: { kind: 'cli', profileId: 'claude' },
      resumeSessionId: '4fa9a86f-4763-4667-83bd-1a84e1c1d21d',
      agentActivity: 'turn_completed',
      agentActivityDetail: 'Build green, 32/32 tests passed',
    });
    const doneEn = renderToStaticMarkup(
      React.createElement(TaskRow, {
        task: turnDoneTask,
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
    expect(doneEn).toContain('✓ Done · Claude');
    expect(doneEn).toContain('🔗 4fa9a86f');
    expect(doneEn).toContain('Build green, 32/32 tests passed');

    const doneZh = renderToStaticMarkup(
      React.createElement(TaskRow, {
        task: turnDoneTask,
        agentProfiles: profiles,
        connectedAgents: [],
        agentCapabilities: capabilities,
        workspaces,
        language: 'zh-CN',
        isWindowOpen: false,
        onOpenTaskWindow: noop,
        onToggleComplete: noop,
        onUpdateTask: asyncNoop,
        onFocusTask: asyncNoop,
      }),
    );
    expect(doneZh).toContain('✓ 已跑完 · Claude');

    const workingTask = makeTask({
      id: 'row-work',
      title: 'Run vitest',
      status: 'in_progress',
      agentTarget: { kind: 'cli', profileId: 'claude' },
      agentActivity: 'working',
      agentActivityDetail: 'Running test file 3/8',
    });
    const workEn = renderToStaticMarkup(
      React.createElement(TaskRow, {
        task: workingTask,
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
    expect(workEn).toContain('Working · Claude');
    expect(workEn).not.toContain('task-row-activity-detail-row-work');
  });
});

describe('Per-Task Independent Window (TaskDetailWindow) session memory, milestones & anti-duplicate actions', () => {
  const profiles = createDefaultAgentProfiles();
  const capabilities = createFallbackAgentCapabilities();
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

  const baseProps = {
    agentProfiles: profiles,
    connectedAgents: [],
    agentCapabilities: capabilities,
    workspaces,
    logs: [],
    panelOpacity: 0.9,
    isPinned: false,
    presentation: 'window' as const,
    onTogglePin: noop,
    onClose: noop,
    onToggleComplete: noop,
    onUpdateTask: asyncNoop,
    onUnbindSession: asyncNoop,
    onDeleteTask: asyncNoop,
    onDispatch: asyncNoop,
    onPause: asyncNoop,
    onResume: asyncNoop,
    onCancel: asyncNoop,
    onSteer: asyncNoop,
    onFocusTask: asyncNoop,
    onLoadTaskLogs: asyncNoop,
    onFetchTaskScreen: async () => null,
    onToast: noop,
  };

  it('renders Session & Progress Memory Strip in English (default) and Chinese (zh-CN)', () => {
    const milestones: TaskProgressMilestone[] = [
      {
        timestamp: '2026-12-22T08:10:00.000Z',
        summary: 'Added protocol schema and store unit tests',
        activity: 'working',
        source: 'terminal',
      },
      {
        timestamp: '2026-12-22T08:22:00.000Z',
        summary: 'Waiting for confirmation to reset legacy cache',
        activity: 'needs_input',
        source: 'session',
      },
      {
        timestamp: '2026-12-22T08:30:00.000Z',
        summary: 'MCP verification finished',
        activity: 'turn_completed',
        source: 'mcp',
      },
    ];

    const needsInputTask = makeTask({
      id: 'win-ask',
      title: 'Session Memory & Milestones Task',
      status: 'pending',
      agentTarget: { kind: 'cli', profileId: 'antigravity' },
      resumeSessionId: 'd723c71b-02f4-4049-bbdb-27cf51fcc14a',
      sessionProfileId: 'antigravity',
      sessionBoundAt: '2026-12-22T08:01:00.000Z',
      initialPromptDispatched: true,
      agentActivity: 'needs_input',
      agentActivityDetail: 'Clear legacy cache directory as well?',
      agentActivityUpdatedAt: '2026-12-22T08:22:00.000Z',
      progressMilestones: milestones,
    });

    // English default (collapsed)
    const collapsedEn = renderToStaticMarkup(
      React.createElement(TaskDetailWindow, {
        ...baseProps,
        taskId: needsInputTask.id,
        task: needsInputTask,
      }),
    );
    expect(collapsedEn).toContain('? Needs Input');
    expect(collapsedEn).toContain('🔗 Antigravity · d723c71b');
    expect(collapsedEn).toContain('Unbind');
    expect(collapsedEn).toContain('Progress Trail (3)');
    expect(collapsedEn).not.toContain('task-milestones-list');

    // English expanded
    const expandedEn = renderToStaticMarkup(
      React.createElement(TaskDetailWindow, {
        ...baseProps,
        taskId: needsInputTask.id,
        task: needsInputTask,
        defaultMilestonesExpanded: true,
      }),
    );
    expect(expandedEn).toContain('task-milestones-list');
    expect(expandedEn).toContain('Terminal');
    expect(expandedEn).toContain('Session');
    expect(expandedEn).toContain('MCP');

    // Chinese expanded
    const expandedZh = renderToStaticMarkup(
      React.createElement(TaskDetailWindow, {
        ...baseProps,
        taskId: needsInputTask.id,
        task: needsInputTask,
        language: 'zh-CN',
        defaultMilestonesExpanded: true,
      }),
    );
    expect(expandedZh).toContain('? 待你回答');
    expect(expandedZh).toContain('解绑');
    expect(expandedZh).toContain('进度轨迹 (3)');
    expect(expandedZh).toContain('终端');
    expect(expandedZh).toContain('会话');
    expect(expandedZh).toContain('MCP');

    // Emerald callout for turn_completed
    const turnDoneTask = makeTask({
      id: 'win-done',
      title: 'Turn Completed Task',
      status: 'in_progress',
      agentActivity: 'turn_completed',
      agentActivityDetail: 'Refactor and tests complete, ready for review.',
    });
    const turnDoneEn = renderToStaticMarkup(
      React.createElement(TaskDetailWindow, {
        ...baseProps,
        taskId: turnDoneTask.id,
        task: turnDoneTask,
      }),
    );
    expect(turnDoneEn).toContain('✓ Done');
    expect(turnDoneEn).toContain('knotty-activity-callout is-emerald');

    const turnDoneZh = renderToStaticMarkup(
      React.createElement(TaskDetailWindow, {
        ...baseProps,
        taskId: turnDoneTask.id,
        task: turnDoneTask,
        language: 'zh-CN',
      }),
    );
    expect(turnDoneZh).toContain('✓ 已跑完');
  });

  it('switches smart anti-duplicate actions cleanly in both EN and ZH', () => {
    const liveTask = makeTask({
      id: 'win-live',
      title: 'Live tmux task',
      status: 'in_progress',
      resumeSessionId: '4fa9a86f-4763-4667-83bd-1a84e1c1d21d',
      activeRunId: 'run-live',
      agentActivity: 'working',
    });
    const liveEn = renderToStaticMarkup(
      React.createElement(TaskDetailWindow, {
        ...baseProps,
        taskId: liveTask.id,
        task: liveTask,
        latestRun: makeRun({ id: 'run-live', taskId: liveTask.id, status: 'running' }),
      }),
    );
    expect(liveEn).toContain('Open Terminal');
    expect(liveEn).not.toContain('task-resume-session-btn');
    expect(liveEn).not.toContain('task-fresh-session-btn');
    expect(liveEn).not.toContain('task-dispatch-btn');

    const liveZh = renderToStaticMarkup(
      React.createElement(TaskDetailWindow, {
        ...baseProps,
        taskId: liveTask.id,
        task: liveTask,
        language: 'zh-CN',
        latestRun: makeRun({ id: 'run-live', taskId: liveTask.id, status: 'running' }),
      }),
    );
    expect(liveZh).toContain('切入终端');

    const boundTask = makeTask({
      id: 'win-bound',
      title: 'Bound session without live tmux',
      status: 'pending',
      resumeSessionId: '4fa9a86f-4763-4667-83bd-1a84e1c1d21d',
      sessionProfileId: 'claude',
      activeRunId: null,
      agentActivity: 'idle',
    });
    const boundEn = renderToStaticMarkup(
      React.createElement(TaskDetailWindow, {
        ...baseProps,
        taskId: boundTask.id,
        task: boundTask,
        latestRun: makeRun({ id: 'run-old', taskId: boundTask.id, status: 'cancelled' }),
      }),
    );
    expect(boundEn).toContain('Resume Session');
    expect(boundEn).toContain('New Session');
    expect(boundEn).not.toContain('Open Terminal');
    expect(boundEn).not.toContain('task-dispatch-btn');

    const boundZh = renderToStaticMarkup(
      React.createElement(TaskDetailWindow, {
        ...baseProps,
        taskId: boundTask.id,
        task: boundTask,
        language: 'zh-CN',
        latestRun: makeRun({ id: 'run-old', taskId: boundTask.id, status: 'cancelled' }),
      }),
    );
    expect(boundZh).toContain('续接原对话');
    expect(boundZh).toContain('新开对话');

    const brandNewTask = makeTask({
      id: 'win-new',
      title: 'Brand new task',
      status: 'pending',
      resumeSessionId: null,
      agentActivity: 'idle',
      agentActivityDetail: null,
      progressMilestones: [],
    });
    const brandNewEn = renderToStaticMarkup(
      React.createElement(TaskDetailWindow, {
        ...baseProps,
        taskId: brandNewTask.id,
        task: brandNewTask,
      }),
    );
    expect(brandNewEn).toContain('task-dispatch-btn');
    expect(brandNewEn).toContain('Dispatch');
    expect(brandNewEn).not.toContain('task-session-memory-strip');
  });
});
