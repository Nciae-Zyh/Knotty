import type {
  AgentCapabilitySpec,
  AgentProfile,
  AgentRun,
  AppearanceSettings,
  ConnectedAgent,
  ControlCommand,
  ControlCommandType,
  CreateAgentProfileInput,
  CreateTaskInput,
  CreateWorkspacePresetInput,
  DockEdge,
  ExternalAgentSession,
  ImportExternalSessionInput,
  McpClientConfigs,
  Task,
  UpdateAppearanceSettingsInput,
  UpdateTaskInput,
  UpdateWorkspacePresetInput,
  WorkspacePreset,
} from '@knotty/shared';
import {
  Droplets,
  History,
  Layers,
  Pin,
  Plus,
  Radio,
  Scissors,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef } from 'react';
import type { ConnectionMode } from '../store/useKnottyStore';
import {
  computeEffectivePanelOpacity,
  type TaskFilterMode,
} from '../utils/cord';
import { resolveLanguage, t } from '../utils/i18n';
import { AgentMcpDrawer } from './AgentMcpDrawer';
import { KnotEmblem } from './KnotEmblem';
import { OpacityPopover } from './OpacityPopover';
import { SessionImportDrawer } from './SessionImportDrawer';
import { SettingsModal } from './SettingsModal';
import { TaskRow } from './TaskRow';

export type PanelViewMode = 'tasks' | 'import' | 'mcp' | 'settings';

export interface ExpandedPanelProps {
  visibleTasks: readonly Task[];
  allTasks: readonly Task[];
  allTasksCount: number;
  completedCount: number;
  settings: AppearanceSettings;
  workspaces: readonly WorkspacePreset[];
  agentProfiles: readonly AgentProfile[];
  connectedAgents: readonly ConnectedAgent[];
  runs: readonly AgentRun[];
  commands: readonly ControlCommand[];
  mcpConfigs: McpClientConfigs;
  agentCapabilities: Record<string, AgentCapabilitySpec>;
  tmuxAvailable: boolean;
  tmuxSessionName: string;
  externalSessions: readonly ExternalAgentSession[];
  isLoadingExternalSessions: boolean;
  connectionMode: ConnectionMode;
  filterMode: TaskFilterMode;
  viewMode: PanelViewMode;
  opacityPopoverOpen: boolean;
  openTaskIds: readonly string[];
  isDetachedWindow?: boolean;
  isPinned?: boolean;
  onTogglePin?: () => void;
  onOpenCreateTask: () => void;
  onOpenTaskWindow: (taskId: string) => void;
  onCloseAllTaskWindows?: () => void;
  onFilterModeChange: (mode: TaskFilterMode) => void;
  onViewModeChange: (mode: PanelViewMode) => void;
  onToggleOpacityPopover: () => void;
  onCloseOpacityPopover: () => void;
  onCollapse: () => void;
  onUpdateSettings: (patch: UpdateAppearanceSettingsInput, immediate?: boolean) => void;
  onDockEdgeChange: (dockEdge: DockEdge) => void;
  onCreateTask: (input: CreateTaskInput & { autoDispatch?: boolean }) => Promise<unknown>;
  onToggleComplete: (task: Task) => void;
  onUpdateTask: (taskId: string, patch: UpdateTaskInput) => Promise<void>;
  onClearCompleted: () => Promise<void>;
  onPauseTask: (taskId: string) => Promise<void>;
  onResumeTask: (taskId: string) => Promise<void>;
  onCancelTask: (taskId: string) => Promise<void>;
  onSteerTask: (taskId: string, message: string) => Promise<void>;
  onFocusTask: (task: Task) => Promise<void>;
  onCreateWorkspace: (input: CreateWorkspacePresetInput) => Promise<void>;
  onUpdateWorkspace: (id: string, input: UpdateWorkspacePresetInput) => Promise<void>;
  onDeleteWorkspace: (id: string) => Promise<void>;
  onCreateAgentProfile: (input: CreateAgentProfileInput) => Promise<void>;
  onDeleteAgentProfile: (id: string) => Promise<void>;
  onSendAgentCommand: (
    agentId: string,
    type: ControlCommandType,
    payload?: Record<string, unknown>,
    taskId?: string | null,
  ) => Promise<void>;
  onRefreshExternalSessions: (params?: {
    profileId?: string;
    query?: string;
    limit?: number;
  }) => Promise<unknown>;
  onImportExternalSession: (input: ImportExternalSessionInput) => Promise<Task | null>;
  onLocateImportedTask: (taskId: string) => void;
  onToast: (message: string) => void;
}

/**
 * Compact Task Hub (`?view=workspace`, 460×600).
 * Keeps every task row sleek & compact; clicking any task opens its own independent OS window.
 */
export const ExpandedPanel: React.FC<ExpandedPanelProps> = ({
  visibleTasks,
  allTasks,
  allTasksCount,
  completedCount,
  settings,
  workspaces,
  agentProfiles,
  connectedAgents,
  runs,
  commands,
  mcpConfigs,
  agentCapabilities,
  tmuxAvailable,
  tmuxSessionName,
  externalSessions,
  isLoadingExternalSessions,
  connectionMode,
  filterMode,
  viewMode,
  opacityPopoverOpen,
  openTaskIds,
  isDetachedWindow = false,
  isPinned = false,
  onTogglePin,
  onOpenCreateTask,
  onOpenTaskWindow,
  onCloseAllTaskWindows,
  onFilterModeChange,
  onViewModeChange,
  onToggleOpacityPopover,
  onCloseOpacityPopover,
  onCollapse,
  onUpdateSettings,
  onDockEdgeChange,
  onCreateTask,
  onToggleComplete,
  onUpdateTask,
  onClearCompleted,
  onPauseTask,
  onResumeTask,
  onCancelTask,
  onSteerTask,
  onFocusTask,
  onCreateWorkspace,
  onUpdateWorkspace,
  onDeleteWorkspace,
  onCreateAgentProfile,
  onDeleteAgentProfile,
  onSendAgentCommand,
  onRefreshExternalSessions,
  onImportExternalSession,
  onLocateImportedTask,
  onToast,
}) => {
  const lang = resolveLanguage(settings.language);
  const headerActionsRef = useRef<HTMLDivElement | null>(null);

  const openTaskIdSet = useMemo(() => new Set(openTaskIds), [openTaskIds]);
  const openCount = openTaskIdSet.size;

  const filterOptions: readonly { id: TaskFilterMode; label: string }[] = useMemo(
    () => [
      { id: 'all', label: t(lang, 'All', '全部') },
      { id: 'pending', label: t(lang, 'Pending', '待办') },
      { id: 'active', label: t(lang, 'Active', '执行中') },
      { id: 'completed', label: t(lang, 'Done', '已完成') },
    ],
    [lang],
  );

  // Close opacity popover when clicking outside header actions
  useEffect(() => {
    if (!opacityPopoverOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (headerActionsRef.current && !headerActionsRef.current.contains(e.target as Node)) {
        onCloseOpacityPopover();
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [opacityPopoverOpen, onCloseOpacityPopover]);

  const panelAlpha = computeEffectivePanelOpacity(settings);
  const onlineAgentCount = connectedAgents.filter((a) => a.status !== 'disconnected').length;
  const activeRunCount = visibleTasks.filter((t) => t.status === 'in_progress').length;
  const badgeTotal = onlineAgentCount + activeRunCount;

  return (
    <div
      className={`knotty-card-wrap ${isDetachedWindow ? 'is-detached-window' : 'is-floating-card'}`}
      data-knotty-interactive="true"
    >
      <div
        className={`knotty-card is-hub ${isDetachedWindow ? 'is-detached-window' : ''}`}
        style={{
          backgroundColor: `rgba(var(--k-surface-rgb), ${panelAlpha})`,
        }}
        data-testid="knotty-expanded-panel"
      >
        {/* Header (acts as native drag bar in Electron Task Hub window) */}
        <header className={`knotty-header ${isDetachedWindow ? 'knotty-drag-region' : ''}`}>
          <div className="knotty-brand">
            <div className="knotty-emblem-box">
              <KnotEmblem size={22} />
            </div>
            <div className="knotty-brand-text">
              <div className="knotty-title-row">
                <h1 className="knotty-title">Knotty</h1>
                <span
                  className={`knotty-mode-dot ${connectionMode === 'live' ? 'live' : ''}`}
                  title={
                    connectionMode === 'live'
                      ? t(lang, 'Connected to local Knotty Daemon', '已连接本地 Knotty Daemon')
                      : t(
                          lang,
                          'Local Demo Mode (auto-enabled while daemon is offline)',
                          '本地演示模式 (Daemon 未运行时自动启用)',
                        )
                  }
                >
                  <span className="dot" />
                  {connectionMode === 'live' ? 'Live' : 'Demo'}
                </span>
              </div>
              <div className="knotty-subtitle">
                {completedCount} of {allTasksCount} tied
                {openCount > 0
                  ? t(lang, ` · ${openCount} open`, ` · ${openCount} 窗已开`)
                  : ''}
              </div>
            </div>
          </div>

          <div className="knotty-header-actions knotty-no-drag" ref={headerActionsRef}>
            {/* Prominent Standalone New Task Trigger */}
            <button
              type="button"
              className="knotty-new-task-btn"
              onClick={onOpenCreateTask}
              title={t(
                lang,
                'Open standalone New Task window (⌘N / ⌘⇧K)',
                '打开独立新建任务窗口 (⌘N / ⌘⇧K)',
              )}
              aria-label={t(lang, 'New Task', '新建任务')}
              data-testid="header-new-task-btn"
            >
              <Plus size={12.5} strokeWidth={2.4} />
              <span>{t(lang, 'New', '新建')}</span>
            </button>

            {/* Quick Close-All Task Windows when 1+ task windows are open */}
            {openCount > 0 && onCloseAllTaskWindows && (
              <button
                type="button"
                className="knotty-icon-btn active"
                onClick={onCloseAllTaskWindows}
                title={t(
                  lang,
                  `Close all open task windows (${openCount})`,
                  `关闭全部已打开的任务窗口 (${openCount})`,
                )}
                aria-label={t(lang, 'Close All Task Windows', '关闭全部任务窗口')}
                data-testid="header-close-all-tasks-btn"
              >
                <Layers size={14} />
                <span className="knotty-badge-dot">{openCount}</span>
              </button>
            )}

            {/* Always-on-Top Pin Toggle */}
            {onTogglePin && (
              <button
                type="button"
                className={`knotty-icon-btn ${isPinned ? 'active' : ''}`}
                onClick={onTogglePin}
                title={
                  isPinned
                    ? t(lang, 'Task Hub pinned (click to unpin)', '已置顶任务中心（点击取消置顶）')
                    : t(lang, 'Pin Task Hub on top', '将任务中心置顶')
                }
                aria-label={isPinned ? t(lang, 'Unpin window', '取消置顶') : t(lang, 'Pin window', '置顶窗口')}
                aria-pressed={isPinned}
                data-testid="header-pin-btn"
              >
                <Pin size={14} />
              </button>
            )}

            {/* Opacity Control Button */}
            <button
              type="button"
              className={`knotty-icon-btn ${opacityPopoverOpen ? 'active' : ''}`}
              onClick={onToggleOpacityPopover}
              title={t(
                lang,
                `Opacity (Cord ${Math.round(settings.cordOpacity * 100)}% / Panel ${Math.round(settings.panelOpacity * 100)}%)`,
                `透明度调节 (绳结 ${Math.round(settings.cordOpacity * 100)}% / 面板 ${Math.round(settings.panelOpacity * 100)}%)`,
              )}
              aria-label={t(lang, 'Opacity Controls', '调节透明度')}
              data-testid="header-opacity-btn"
            >
              <Droplets size={15} />
            </button>

            {/* Historical Agent Sessions Import Button */}
            <button
              type="button"
              className={`knotty-icon-btn ${viewMode === 'import' ? 'active' : ''}`}
              onClick={() => onViewModeChange(viewMode === 'import' ? 'tasks' : 'import')}
              title={t(
                lang,
                'Import Antigravity / Codex / Claude session history as tasks',
                '导入 Antigravity / Codex / Claude 历史对话为任务',
              )}
              aria-label={t(lang, 'Import Session History', '导入历史对话')}
              data-testid="header-import-btn"
            >
              <History size={15} />
            </button>

            {/* Agents & MCP Reverse-Control Drawer Toggle */}
            <button
              type="button"
              className={`knotty-icon-btn ${viewMode === 'mcp' ? 'active' : ''}`}
              onClick={() => onViewModeChange(viewMode === 'mcp' ? 'tasks' : 'mcp')}
              title={t(
                lang,
                'Connected MCP Agents reverse control & client setup',
                '已连接 MCP Agents 反向控制与接入配置',
              )}
              aria-label={t(lang, 'MCP & Agents Console', 'MCP 与 Agent 控制台')}
              data-testid="header-mcp-btn"
            >
              <Radio size={15} />
              {badgeTotal > 0 && <span className="knotty-badge-dot">{badgeTotal}</span>}
            </button>

            {/* Settings Button */}
            <button
              type="button"
              className={`knotty-icon-btn ${viewMode === 'settings' ? 'active' : ''}`}
              onClick={() => onViewModeChange(viewMode === 'settings' ? 'tasks' : 'settings')}
              title={t(
                lang,
                'Language, Workspaces, CLI Agents & Appearance',
                '语言、工作目录、CLI Agent 与外观设置',
              )}
              aria-label={t(lang, 'Settings', '设置')}
              data-testid="header-settings-btn"
            >
              <SlidersHorizontal size={14.5} />
            </button>

            {/* Close / Hide Compact Task Hub */}
            <button
              type="button"
              className="knotty-icon-btn"
              onClick={onCollapse}
              title={t(
                lang,
                'Hide Task Hub (floating cord and task windows stay open)',
                '隐藏任务中心（悬浮挂绳与独立任务窗保持运行）',
              )}
              aria-label={t(lang, 'Hide Task Hub', '隐藏任务中心')}
              data-testid="header-collapse-btn"
            >
              <X size={15} />
            </button>

            {opacityPopoverOpen && (
              <OpacityPopover
                settings={settings}
                language={lang}
                onUpdate={onUpdateSettings}
                onClose={onCloseOpacityPopover}
              />
            )}
          </div>
        </header>

        {/* Body View Switcher */}
        {viewMode === 'import' ? (
          <SessionImportDrawer
            sessions={externalSessions}
            isLoading={isLoadingExternalSessions}
            tasks={allTasks}
            workspaces={workspaces}
            defaultWorkingDir={settings.defaultWorkingDir}
            language={lang}
            onRefresh={onRefreshExternalSessions}
            onImportSession={onImportExternalSession}
            onLocateTask={onLocateImportedTask}
            onClose={() => onViewModeChange('tasks')}
            onToast={onToast}
          />
        ) : viewMode === 'mcp' ? (
          <AgentMcpDrawer
            connectedAgents={connectedAgents}
            commands={commands}
            mcpConfigs={mcpConfigs}
            defaultWorkingDir={settings.defaultWorkingDir}
            language={lang}
            onCreateTask={onCreateTask}
            onPauseTask={onPauseTask}
            onResumeTask={onResumeTask}
            onCancelTask={onCancelTask}
            onSteerTask={onSteerTask}
            onSendCommand={onSendAgentCommand}
            onClose={() => onViewModeChange('tasks')}
            onToast={onToast}
          />
        ) : viewMode === 'settings' ? (
          <SettingsModal
            settings={settings}
            language={lang}
            workspaces={workspaces}
            agentProfiles={agentProfiles}
            connectedAgents={connectedAgents}
            tmuxAvailable={tmuxAvailable}
            tmuxSessionName={tmuxSessionName}
            onUpdateSettings={onUpdateSettings}
            onDockEdgeChange={onDockEdgeChange}
            onCreateWorkspace={onCreateWorkspace}
            onUpdateWorkspace={onUpdateWorkspace}
            onDeleteWorkspace={onDeleteWorkspace}
            onCreateAgentProfile={onCreateAgentProfile}
            onDeleteAgentProfile={onDeleteAgentProfile}
            onClose={() => onViewModeChange('tasks')}
          />
        ) : (
          <>
            <div className="knotty-task-list">
              {visibleTasks.length === 0 ? (
                <div className="knotty-empty-state">
                  <div>{t(lang, 'No knots match this filter', '当前筛选下暂无绳结')}</div>
                  <button
                    type="button"
                    className="knotty-mini-btn primary"
                    style={{ height: 28, padding: '0 12px', fontSize: 11.5 }}
                    onClick={onOpenCreateTask}
                  >
                    <Plus size={12} />
                    <span>{t(lang, 'New Task (⌘N)', '新建结绳任务 (⌘N)')}</span>
                  </button>
                </div>
              ) : (
                visibleTasks.map((task) => {
                  const latestRun = runs.find((r) => r.taskId === task.id);
                  return (
                    <TaskRow
                      key={task.id}
                      task={task}
                      latestRun={latestRun}
                      agentProfiles={agentProfiles}
                      connectedAgents={connectedAgents}
                      agentCapabilities={agentCapabilities}
                      workspaces={workspaces}
                      language={lang}
                      isWindowOpen={openTaskIdSet.has(task.id)}
                      onOpenTaskWindow={onOpenTaskWindow}
                      onToggleComplete={onToggleComplete}
                      onUpdateTask={onUpdateTask}
                      onFocusTask={onFocusTask}
                    />
                  );
                })
              )}
            </div>

            {/* Footer with Scissors Clear-Completed */}
            <footer className="knotty-footer">
              <span>
                {t(
                  lang,
                  `Knots: ${completedCount}/${allTasksCount}`,
                  `结绳：${completedCount}/${allTasksCount}`,
                )}
              </span>

              <div
                className="knotty-filters"
                role="tablist"
                aria-label={t(lang, 'Task Filters', '任务筛选')}
              >
                {filterOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={filterMode === opt.id}
                    className={`knotty-filter-pill ${filterMode === opt.id ? 'active' : ''}`}
                    onClick={() => onFilterModeChange(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className="knotty-scissors-btn"
                disabled={completedCount === 0}
                onClick={() => void onClearCompleted()}
                title={t(lang, 'Clear all completed knots', '剪断并清理所有已完成绳结')}
              >
                <Scissors size={11.5} />
                {t(lang, 'Clear', '解绳')}
              </button>
            </footer>
          </>
        )}
      </div>
    </div>
  );
};
