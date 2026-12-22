import {
  ANTIGRAVITY_DESKTOP_MCP_TARGET_ID,
  formatPromptWithWorkflow,
  isAntigravityAgent,
  isAntigravityDesktopMcpTarget,
  type AgentCapabilitySpec,
  type AgentLogEntry,
  type AgentProfile,
  type AgentRun,
  type AppLanguage,
  type ConnectedAgent,
  type DispatchTaskInput,
  type Task,
  type TaskScreenResponse,
  type UpdateTaskInput,
  type WorkspacePreset,
} from '@knotty/shared';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Flame,
  Folder,
  FolderOpen,
  History,
  Loader2,
  MessageSquare,
  Pause,
  Pin,
  Play,
  Plus,
  RotateCcw,
  Send,
  Square,
  Terminal,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getKnottyBridge } from '../types/bridge';
import { parseAnsiScreen } from '../utils/ansi';
import {
  compactAgentDisplayLabel,
  formatDirBasename,
  formatInlineAgentOptionsSummary,
  formatMilestoneTime,
  formatRelativeTime,
  formatShortSessionId,
  getAgentActivityMeta,
  getEffectiveAgentActivity,
  getMilestoneSourceLabel,
  getTaskVisualMeta,
  hasLiveTmuxAttachment,
  resolveSessionAgentLabel,
  shouldShowInlineRedThreadBadge,
  substantiveProgressNote,
} from '../utils/cord';
import { getAntigravityDesktopLabel, resolveLanguage, t } from '../utils/i18n';

export interface TmuxTerminalViewProps {
  taskId: string;
  screenData: TaskScreenResponse | null;
  logsCount: number;
  language?: AppLanguage;
  onSwitchToLogs: () => void;
}

export const TmuxTerminalView: React.FC<TmuxTerminalViewProps> = ({
  taskId,
  screenData,
  logsCount,
  language,
  onSwitchToLogs,
}) => {
  const lang = resolveLanguage(language);
  const screenBoxRef = useRef<HTMLDivElement | null>(null);
  const parsedAnsiLines = useMemo(
    () => (screenData?.available ? parseAnsiScreen(screenData.ansiScreen) : []),
    [screenData],
  );

  useEffect(() => {
    const box = screenBoxRef.current;
    if (!box) return;
    if (box.scrollHeight > box.clientHeight + 2) {
      box.scrollTop = box.scrollHeight;
    }
  }, [parsedAnsiLines.length]);

  return (
    <div
      className="knotty-terminal-screen is-full-height"
      ref={screenBoxRef}
      data-testid={`task-screen-${taskId}`}
    >
      {!screenData ? (
        <div style={{ color: '#78849b' }}>
          {t(lang, 'Connecting to live tmux screen...', '正在连接 tmux 实时画面...')}
        </div>
      ) : !screenData.available ? (
        <div style={{ color: '#8f9bb3' }}>
          <span>{t(lang, 'tmux window unavailable', 'tmux 窗口暂不可用')}</span>
          {logsCount > 0 && (
            <>
              {' · '}
              <button
                type="button"
                className="knotty-console-inline-link"
                onClick={onSwitchToLogs}
              >
                {t(lang, `View Logs (${logsCount})`, `查看历史日志 (${logsCount})`)}
              </button>
            </>
          )}
        </div>
      ) : parsedAnsiLines.length === 0 ? (
        <div style={{ color: '#78849b' }}>
          {t(lang, 'Waiting for terminal output...', '等待终端画面输出...')}
        </div>
      ) : (
        parsedAnsiLines.map((spans, lineIdx) => (
          <div key={lineIdx} className="knotty-terminal-line">
            {spans.length === 0
              ? '\u00A0'
              : spans.map((span, spanIdx) => {
                  const style: React.CSSProperties = {};
                  if (span.fg) style.color = span.fg;
                  if (span.bg) style.backgroundColor = span.bg;
                  if (span.bold) style.fontWeight = 700;
                  if (span.dim) style.opacity = 0.62;
                  if (span.italic) style.fontStyle = 'italic';
                  const decorations: string[] = [];
                  if (span.underline) decorations.push('underline');
                  if (span.strikethrough) decorations.push('line-through');
                  if (decorations.length > 0) {
                    style.textDecoration = decorations.join(' ');
                  }
                  return (
                    <span key={spanIdx} style={style}>
                      {span.text}
                    </span>
                  );
                })}
          </div>
        ))
      )}
    </div>
  );
};

export interface TaskDetailWindowProps {
  taskId: string;
  task: Task | undefined;
  latestRun?: AgentRun;
  agentProfiles: readonly AgentProfile[];
  connectedAgents: readonly ConnectedAgent[];
  agentCapabilities: Record<string, AgentCapabilitySpec>;
  workspaces: readonly WorkspacePreset[];
  logs: readonly AgentLogEntry[];
  panelOpacity: number;
  isPinned: boolean;
  language?: AppLanguage;
  presentation?: 'window' | 'floating';
  /** Optional initial expanded state for the progress milestone trail */
  defaultMilestonesExpanded?: boolean;
  onTogglePin: () => void;
  onClose: () => void;
  onToggleComplete: (task: Task) => void;
  onUpdateTask: (taskId: string, patch: UpdateTaskInput) => Promise<void>;
  onUnbindSession?: (taskId: string) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
  onDispatch: (taskId: string, options?: DispatchTaskInput) => Promise<void>;
  onPause: (taskId: string) => Promise<void>;
  onResume: (taskId: string) => Promise<void>;
  onCancel: (taskId: string) => Promise<void>;
  onSteer: (taskId: string, message: string) => Promise<void>;
  onFocusTask: (task: Task) => Promise<void>;
  onLoadTaskLogs: (taskId: string) => Promise<void>;
  onFetchTaskScreen: (taskId: string) => Promise<TaskScreenResponse | null>;
  onToast?: (message: string) => void;
}

export const TaskDetailWindow: React.FC<TaskDetailWindowProps> = ({
  taskId,
  task,
  latestRun,
  agentProfiles,
  connectedAgents,
  agentCapabilities,
  workspaces,
  logs,
  panelOpacity,
  isPinned,
  language,
  presentation = 'window',
  defaultMilestonesExpanded = false,
  onTogglePin,
  onClose,
  onToggleComplete,
  onUpdateTask,
  onUnbindSession,
  onDeleteTask,
  onDispatch,
  onPause,
  onResume,
  onCancel,
  onSteer,
  onFocusTask,
  onLoadTaskLogs,
  onFetchTaskScreen,
  onToast,
}) => {
  const lang = resolveLanguage(language);
  const [steerText, setSteerText] = useState('');
  const [dirMenuOpen, setDirMenuOpen] = useState(false);
  const [consoleView, setConsoleView] = useState<'screen' | 'logs'>('screen');
  const [screenData, setScreenData] = useState<TaskScreenResponse | null>(null);
  const [milestonesExpanded, setMilestonesExpanded] = useState(defaultMilestonesExpanded);
  const [sessionCopied, setSessionCopied] = useState(false);
  const logsBoxRef = useRef<HTMLDivElement | null>(null);
  const steerInputRef = useRef<HTMLInputElement | null>(null);
  const dirMenuRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Sync OS window title with the task's title
  useEffect(() => {
    if (presentation !== 'window' || typeof document === 'undefined') return;
    document.title = task ? `${task.title} — Knotty` : t(lang, 'Knotty Task', 'Knotty 任务');
  }, [lang, presentation, task]);

  // Hydrate historical logs for this task on mount
  useEffect(() => {
    void onLoadTaskLogs(taskId);
  }, [taskId, onLoadTaskLogs]);

  // Close working directory dropdown on outside click
  useEffect(() => {
    if (!dirMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (dirMenuRef.current && !dirMenuRef.current.contains(e.target as Node)) {
        setDirMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [dirMenuOpen]);

  // Esc closes this standalone task window when no input/textarea/select is focused
  useEffect(() => {
    if (presentation !== 'window') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      if (dirMenuOpen) {
        e.preventDefault();
        setDirMenuOpen(false);
        return;
      }
      const activeEl = document.activeElement as HTMLElement | null;
      const activeTag = (activeEl?.tagName ?? '').toLowerCase();
      if (
        activeTag === 'input' ||
        activeTag === 'textarea' ||
        activeTag === 'select' ||
        activeEl?.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [presentation, dirMenuOpen, onClose]);

  const hasTmuxWindow = Boolean(
    task && hasLiveTmuxAttachment(task, latestRun, screenData),
  );
  const isRunning = task?.status === 'in_progress';
  const isPaused = task?.status === 'paused';
  const isLiveRun = isRunning || isPaused;
  const effectiveConsoleView: 'screen' | 'logs' = hasTmuxWindow ? consoleView : 'logs';

  // Poll live ANSI tmux screen snapshot every 500ms while this task window is open
  useEffect(() => {
    if (!task || !hasTmuxWindow || effectiveConsoleView !== 'screen') {
      return;
    }

    let cancelled = false;
    let inFlight = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const refresh = async () => {
      if (cancelled || inFlight) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      inFlight = true;
      try {
        const snap = await onFetchTaskScreen(task.id);
        if (!cancelled && snap) {
          setScreenData(snap);
          if (snap.paneDead && !isLiveRun && pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
        }
      } finally {
        inFlight = false;
      }
    };

    void refresh();
    pollTimer = setInterval(() => {
      void refresh();
    }, 500);

    return () => {
      cancelled = true;
      if (pollTimer) {
        clearInterval(pollTimer);
      }
    };
  }, [
    task,
    hasTmuxWindow,
    effectiveConsoleView,
    latestRun?.id,
    isLiveRun,
    onFetchTaskScreen,
  ]);

  useEffect(() => {
    if (effectiveConsoleView === 'logs' && logsBoxRef.current) {
      const box = logsBoxRef.current;
      if (box.scrollHeight > box.clientHeight + 2) {
        box.scrollTop = box.scrollHeight;
      }
    }
  }, [effectiveConsoleView, logs.length]);

  const taskCapSpec = useMemo(() => {
    if (!task) return null;
    if (task.agentTarget.kind === 'cli') {
      return agentCapabilities[task.agentTarget.profileId] ?? null;
    }
    if (task.agentTarget.kind === 'mcp') {
      const targetAgentId = task.agentTarget.agentId;
      if (isAntigravityDesktopMcpTarget(task.agentTarget)) {
        return agentCapabilities[ANTIGRAVITY_DESKTOP_MCP_TARGET_ID] ?? null;
      }
      const bound = connectedAgents.find((a) => a.id === targetAgentId);
      if (
        (bound && isAntigravityAgent(bound)) ||
        targetAgentId.toLowerCase().includes('antigravity')
      ) {
        return agentCapabilities[ANTIGRAVITY_DESKTOP_MCP_TARGET_ID] ?? null;
      }
      return agentCapabilities[targetAgentId] ?? null;
    }
    return null;
  }, [agentCapabilities, connectedAgents, task]);

  const inlineOpts = useMemo(
    () => formatInlineAgentOptionsSummary(task?.agentOptions, taskCapSpec, lang),
    [task?.agentOptions, taskCapSpec, lang],
  );

  if (!task) {
    return (
      <div
        className={`knotty-task-window ${presentation === 'floating' ? 'is-floating-preview' : ''}`}
        style={{ backgroundColor: `rgba(var(--k-surface-rgb), ${panelOpacity})` }}
        data-testid={`task-detail-window-${taskId}`}
        data-knotty-interactive="true"
      >
        <header
          className={`knotty-task-window-header ${presentation === 'window' ? 'knotty-drag-region' : ''}`}
        >
          <div className="knotty-task-window-hero">
            <h1 className="knotty-task-window-title">{t(lang, 'Task Window', '任务窗口')}</h1>
          </div>
          <div className="knotty-task-window-controls knotty-no-drag">
            <button
              type="button"
              className="knotty-icon-btn"
              onClick={onClose}
              title={t(lang, 'Close window (Esc)', '关闭窗口 (Esc)')}
              aria-label={t(lang, 'Close task window', '关闭任务窗口')}
              data-testid="task-window-close-btn"
            >
              <X size={15} />
            </button>
          </div>
        </header>
        <div className="knotty-empty-state" style={{ flex: 1, justifyContent: 'center' }}>
          <div>{t(lang, 'Loading task or task was deleted', '正在加载任务或该任务已被删除')}</div>
          <button
            type="button"
            className="knotty-mini-btn primary"
            style={{ height: 28, padding: '0 12px', fontSize: 11.5 }}
            onClick={onClose}
          >
            {t(lang, 'Close Window', '关闭窗口')}
          </button>
        </div>
      </div>
    );
  }

  const meta = getTaskVisualMeta(task, agentProfiles, connectedAgents, lang);
  const effectiveActivity = getEffectiveAgentActivity(task);
  const activityMeta = getAgentActivityMeta(effectiveActivity, lang);
  const shortSessionId = formatShortSessionId(task.resumeSessionId);
  const hasBoundSession = Boolean(shortSessionId);
  const sessionAgentLabel = resolveSessionAgentLabel(task, agentProfiles, connectedAgents);
  const activityDetail = task.agentActivityDetail?.trim() || null;
  const milestones = task.progressMilestones ?? [];
  const showSessionMemoryStrip = Boolean(
    shortSessionId || activityDetail || milestones.length > 0,
  );
  const showHeaderActivityPill = Boolean(
    isLiveRun || effectiveActivity !== 'idle' || shortSessionId,
  );
  const isCompleted = task.status === 'completed';
  const dirBasename = formatDirBasename(task.workingDir);
  const trimmedDesc = task.description.trim();
  const baseTaskPrompt = trimmedDesc ? `${task.title}\n\n${trimmedDesc}` : task.title;
  const fullTaskPrompt = formatPromptWithWorkflow(baseTaskPrompt, task.agentOptions?.workflow);
  const shortAgentLabel = compactAgentDisplayLabel(meta.agentLabel);
  const conciseStatusText = (() => {
    switch (meta.knotKind) {
      case 'tight-knot':
        return t(lang, 'Done', '已完成');
      case 'active-weave':
        return shortAgentLabel || t(lang, 'Running', '运行中');
      case 'paused-loop': {
        const label = t(lang, 'Paused', '已暂停');
        return shortAgentLabel ? `${label} · ${shortAgentLabel}` : label;
      }
      case 'failed-knot': {
        const label = t(lang, 'Failed', '失败');
        return shortAgentLabel ? `${label} · ${shortAgentLabel}` : label;
      }
      case 'accent-tie': {
        const label = t(lang, 'Priority', '高优');
        return shortAgentLabel ? `${label} · ${shortAgentLabel}` : label;
      }
      case 'open-loop':
      default: {
        const label = t(lang, 'Pending', '待办');
        return shortAgentLabel ? `${label} · ${shortAgentLabel}` : label;
      }
    }
  })();

  const visibleProgressNote = substantiveProgressNote(task.progressNote, task.status);
  const lowerNote = visibleProgressNote?.toLowerCase() ?? '';
  const isWarningProgressNote = Boolean(
    visibleProgressNote &&
      (visibleProgressNote.includes('等待终端') ||
        visibleProgressNote.includes('未能启动') ||
        visibleProgressNote.includes('超时') ||
        lowerNote.includes('waiting for') ||
        lowerNote.includes('failed to start') ||
        lowerNote.includes('timed out')),
  );
  const tmuxWindowDisplayName = latestRun?.tmuxWindowName || latestRun?.tmuxWindowId || 'tmux';
  const isAntigravityMcp =
    task.agentTarget.kind === 'mcp' &&
    (isAntigravityDesktopMcpTarget(task.agentTarget) ||
      connectedAgents.some(
        (a) =>
          task.agentTarget.kind === 'mcp' &&
          a.id === task.agentTarget.agentId &&
          isAntigravityAgent(a),
      ) ||
      task.agentTarget.agentId.toLowerCase().includes('antigravity'));
  const agyDesktopLabel = getAntigravityDesktopLabel(lang, false);

  const handleSteerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = steerText.trim();
    if (!trimmed) return;
    setSteerText('');
    await onSteer(task.id, trimmed);
    if (hasTmuxWindow && effectiveConsoleView === 'screen') {
      setTimeout(() => {
        void onFetchTaskScreen(task.id).then((snap) => {
          if (snap) setScreenData(snap);
        });
      }, 150);
    }
  };

  const handleSendTaskPrompt = async () => {
    const trimmed = fullTaskPrompt.trim();
    if (!trimmed) return;
    await onSteer(task.id, trimmed);
    if (hasTmuxWindow && effectiveConsoleView === 'screen') {
      setTimeout(() => {
        void onFetchTaskScreen(task.id).then((snap) => {
          if (snap) setScreenData(snap);
        });
      }, 180);
    }
  };

  const handlePickDir = async () => {
    const bridge = getKnottyBridge();
    if (bridge) {
      const picked = await bridge.pickDirectory(task.workingDir || undefined);
      if (picked) {
        await onUpdateTask(task.id, { workingDir: picked });
      }
      setDirMenuOpen(false);
    }
  };

  const handleDeleteAndClose = async () => {
    await onDeleteTask(task.id);
    onClose();
  };

  const handleCopySessionId = async () => {
    const fullId = task.resumeSessionId?.trim();
    if (!fullId) return;
    try {
      await navigator.clipboard?.writeText(fullId);
    } catch {
      // ignore clipboard permission failure in headless preview
    }
    setSessionCopied(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setSessionCopied(false), 1800);
    onToast?.(
      t(
        lang,
        `Copied session ID: ${shortSessionId ?? fullId}`,
        `已复制会话 ID: ${shortSessionId ?? fullId}`,
      ),
    );
  };

  const handleUnbindSession = async () => {
    if (onUnbindSession) {
      await onUnbindSession(task.id);
      return;
    }
    await onUpdateTask(task.id, {
      resumeSessionId: null,
      sessionProfileId: null,
      sessionBoundAt: null,
      initialPromptDispatched: false,
    });
    onToast?.(t(lang, 'Unbound remembered session for this task', '已解绑该任务的记忆会话'));
  };

  return (
    <div
      className={`knotty-task-window ${isLiveRun ? 'is-active' : ''} ${presentation === 'floating' ? 'is-floating-preview' : ''}`}
      style={{
        backgroundColor: `rgba(var(--k-surface-rgb), ${panelOpacity})`,
      }}
      data-testid={`task-detail-window-${task.id}`}
      data-task-id={task.id}
      data-agent-activity={effectiveActivity}
      data-knotty-interactive="true"
    >
      {/* Top Bar: Knot Status Toggle + Crisp 16px Hero Title + Metadata + Working-Dir Selector + Pin + Close */}
      <header
        className={`knotty-task-window-header ${presentation === 'window' ? 'knotty-drag-region' : ''}`}
      >
        <div className="knotty-task-window-hero">
          <button
            type="button"
            className={`knotty-status-btn is-hero ${meta.knotKind}${
              meta.knotKind === 'active-weave' ? ` is-activity-${activityMeta.tone}` : ''
            } knotty-no-drag`}
            onClick={() => onToggleComplete(task)}
            title={
              isCompleted
                ? t(lang, 'Untie knot to reopen task', '解开死结，恢复待办')
                : t(lang, 'Complete task and tie knot', '完成任务并收紧死结')
            }
            aria-label={`Toggle ${task.title}`}
            data-testid="task-window-status-btn"
          >
            {meta.knotKind === 'tight-knot' && <Check size={12} strokeWidth={2.8} />}
            {meta.knotKind === 'active-weave' &&
              (effectiveActivity === 'working' ? (
                <Loader2 size={11.5} style={{ animation: 'spin 1.8s linear infinite' }} />
              ) : effectiveActivity === 'needs_input' ? (
                <span className="knotty-status-glyph-q" aria-hidden="true">?</span>
              ) : effectiveActivity === 'turn_completed' ? (
                <Check size={11.5} strokeWidth={2.8} />
              ) : (
                <span className="knotty-status-glyph-dot" aria-hidden="true" />
              ))}
            {meta.knotKind === 'paused-loop' && <Pause size={10} strokeWidth={2.6} />}
            {meta.knotKind === 'failed-knot' && <AlertCircle size={11.5} strokeWidth={2.5} />}
          </button>

          <div className="knotty-task-window-title-wrap">
            <h1
              className={`knotty-task-window-title ${isCompleted ? 'completed' : ''}`}
              title={task.title}
            >
              {task.title}
            </h1>

            <div className={`knotty-task-meta-line ${isCompleted ? 'completed' : ''}`}>
              {showHeaderActivityPill && (
                <span
                  className={`knotty-activity-pill is-${activityMeta.tone}`}
                  data-testid="task-window-activity-pill"
                  title={t(
                    lang,
                    `Live agent status: ${activityMeta.detailBannerTitle}`,
                    `当前内部状态: ${activityMeta.detailBannerTitle}`,
                  )}
                >
                  {activityMeta.pillLabel}
                </span>
              )}

              <span
                className={`knotty-status-label ${meta.knotKind}`}
                title={meta.agentLabel ? `${conciseStatusText} (${meta.agentLabel})` : conciseStatusText}
              >
                {conciseStatusText}
              </span>

              {shouldShowInlineRedThreadBadge(task) && (
                <span
                  className="knotty-red-thread-micro"
                  data-testid="task-window-red-thread-badge"
                  title={t(lang, 'Marked as high-priority red thread', '已标记为红绳高优任务')}
                >
                  <Flame size={9.5} />
                  {t(lang, 'Priority', '红绳')}
                </span>
              )}

              {isLiveRun && task.progress !== null && (
                <>
                  <span className="knotty-meta-dot" aria-hidden="true">·</span>
                  <span className="knotty-inline-pct">{Math.round(task.progress)}%</span>
                </>
              )}

              <span className="knotty-meta-dot" aria-hidden="true">·</span>

              {/* Interactive Working-Dir Selector */}
              <div ref={dirMenuRef} className="knotty-no-drag" style={{ position: 'relative', flexShrink: 0 }}>
                <button
                  type="button"
                  className="knotty-dir-link"
                  onClick={() => setDirMenuOpen((prev) => !prev)}
                  title={
                    task.workingDir
                      ? t(lang, `Working dir: ${task.workingDir}`, `工作目录: ${task.workingDir}`)
                      : t(lang, 'Set working directory', '绑定工作目录')
                  }
                  data-testid="task-window-workdir-btn"
                >
                  <Folder size={10.5} />
                  <span>{dirBasename || t(lang, 'No folder', '未设目录')}</span>
                </button>

                {dirMenuOpen && (
                  <div className="knotty-dropdown" style={{ minWidth: 204 }}>
                    <div className="knotty-dropdown-title">
                      {t(lang, 'Switch Working Directory', '切换任务目录')}
                    </div>
                    {workspaces.map((ws) => (
                      <button
                        key={ws.id}
                        type="button"
                        className={`knotty-dropdown-item ${task.workingDir === ws.path ? 'selected' : ''}`}
                        onClick={() => {
                          void onUpdateTask(task.id, { workingDir: ws.path });
                          setDirMenuOpen(false);
                        }}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span
                            style={{
                              width: 6,
                              height: 6,
                              borderRadius: '50%',
                              background: ws.color,
                            }}
                          />
                          {ws.name}
                        </span>
                        {task.workingDir === ws.path && <Check size={11} />}
                      </button>
                    ))}
                    {getKnottyBridge() && (
                      <button
                        type="button"
                        className="knotty-dropdown-item"
                        style={{ color: 'var(--k-accent-indigo)', fontWeight: 600 }}
                        onClick={() => void handlePickDir()}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                          <FolderOpen size={11.5} />
                          {t(lang, 'Browse Folder...', '浏览文件夹...')}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {hasTmuxWindow && (
                <>
                  <span className="knotty-meta-dot" aria-hidden="true">·</span>
                  <button
                    type="button"
                    className="knotty-tmux-micro knotty-no-drag"
                    onClick={() => void onFocusTask(task)}
                    title={t(
                      lang,
                      `Focus tmux window (${tmuxWindowDisplayName})`,
                      `点击切入 tmux 子窗口 (${tmuxWindowDisplayName})`,
                    )}
                  >
                    tmux
                  </button>
                </>
              )}

              {(inlineOpts.workflow || inlineOpts.details.length > 0) && (
                <>
                  <span className="knotty-meta-dot" aria-hidden="true">·</span>
                  {inlineOpts.workflow && (
                    <span
                      className={`knotty-workflow-micro ${
                        inlineOpts.workflow === '/swarm' || inlineOpts.workflow === '/goal'
                          ? 'is-coral'
                          : 'is-indigo'
                      }`}
                    >
                      {inlineOpts.workflow}
                    </span>
                  )}
                  {inlineOpts.details.length > 0 && (
                    <span
                      className="knotty-meta-options-text"
                      title={inlineOpts.details.join(' · ')}
                    >
                      {inlineOpts.details.join(' · ')}
                    </span>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        <div className="knotty-task-window-controls knotty-no-drag">
          <button
            type="button"
            className={`knotty-icon-btn ${isPinned ? 'active' : ''}`}
            onClick={onTogglePin}
            title={
              isPinned
                ? t(lang, 'Task window pinned (click to unpin)', '已置顶此任务窗口（点击取消置顶）')
                : t(lang, 'Pin this task window on top', '独立置顶此任务窗口')
            }
            aria-label={
              isPinned
                ? t(lang, 'Unpin task window', '取消置顶任务窗口')
                : t(lang, 'Pin task window', '置顶任务窗口')
            }
            aria-pressed={isPinned}
            data-testid="task-window-pin-btn"
          >
            <Pin size={14} />
          </button>
          <button
            type="button"
            className="knotty-icon-btn"
            onClick={onClose}
            title={t(lang, 'Close task window (Esc)', '关闭此任务窗口 (Esc)')}
            aria-label={t(lang, 'Close task window', '关闭任务窗口')}
            data-testid="task-window-close-btn"
          >
            <X size={15} />
          </button>
        </div>
      </header>

      {/* Main Flex Body: Top Context/Controls + Full-Height Live Console */}
      <div className="knotty-task-window-body">
        <div className="knotty-task-window-top-section">
          {/* Clickable Description / Prompt Card */}
          {trimmedDesc.length > 0 && (
            <button
              type="button"
              className={`knotty-task-desc is-expanded ${isCompleted ? 'completed' : ''} ${hasTmuxWindow ? 'has-tmux' : ''}`}
              onClick={() => void onFocusTask(task)}
              title={t(
                lang,
                'Click to focus the corresponding agent window',
                '点击直接聚焦并切入对应的 Agent 窗口',
              )}
              data-testid="task-window-desc-card"
            >
              <span className="knotty-task-desc-text is-full">{trimmedDesc}</span>
              {(hasTmuxWindow || isAntigravityMcp) && (
                <ArrowUpRight size={12} className="knotty-task-desc-icon" />
              )}
            </button>
          )}

          {/* Live Progress Bar & Substantive Note */}
          {(task.progress !== null && !isCompleted) || visibleProgressNote ? (
            <div className="knotty-progress-wrap">
              {task.progress !== null && !isCompleted && (
                <div className="knotty-progress-track">
                  <div
                    className="knotty-progress-fill"
                    style={{ width: `${Math.max(4, Math.min(100, task.progress))}%` }}
                  />
                </div>
              )}
              {visibleProgressNote && (
                <div
                  className={`knotty-progress-note ${
                    task.status === 'failed'
                      ? 'is-error'
                      : isWarningProgressNote
                        ? 'is-warn'
                        : ''
                  }`}
                  title={visibleProgressNote}
                >
                  {task.progress !== null && !isCompleted ? `${Math.round(task.progress)}% · ` : ''}
                  {visibleProgressNote}
                </div>
              )}
            </div>
          ) : null}

          {/* Compact Session & Progress Memory Strip */}
          {showSessionMemoryStrip && (
            <div
              className="knotty-memory-strip"
              data-testid="task-session-memory-strip"
            >
              <div className="knotty-memory-strip-top">
                <div className="knotty-memory-strip-left">
                  {shortSessionId ? (
                    <>
                      <button
                        type="button"
                        className={`knotty-session-copy-btn ${sessionCopied ? 'is-copied' : ''}`}
                        onClick={() => void handleCopySessionId()}
                        data-testid="session-copy-btn"
                        title={`${t(lang, 'Click to copy full session ID', '点击复制完整会话 ID')}: ${task.resumeSessionId}${
                          task.sessionBoundAt
                            ? ` · ${t(lang, 'bound', '绑定于')} ${formatRelativeTime(task.sessionBoundAt, Date.now(), lang)}`
                            : ''
                        }`}
                      >
                        <span>
                          🔗 {sessionAgentLabel ? `${sessionAgentLabel} · ` : ''}
                          {shortSessionId}
                        </span>
                        {sessionCopied ? <Check size={10} /> : <Copy size={10} />}
                      </button>
                      <button
                        type="button"
                        className="knotty-session-unbind-btn"
                        onClick={() => void handleUnbindSession()}
                        data-testid="session-unbind-btn"
                        title={t(
                          lang,
                          'Unbind this remembered session (next dispatch starts a fresh session)',
                          '解绑此记忆会话（下次派发将开启全新对话）',
                        )}
                      >
                        <Unlink size={10} />
                        {t(lang, 'Unbind', '解绑')}
                      </button>
                    </>
                  ) : (
                    <span className={`knotty-activity-pill is-${activityMeta.tone}`}>
                      {activityMeta.symbol} {activityMeta.detailBannerTitle}
                    </span>
                  )}
                </div>

                {milestones.length > 0 && (
                  <button
                    type="button"
                    className={`knotty-milestones-toggle-btn ${milestonesExpanded ? 'is-open' : ''}`}
                    onClick={() => setMilestonesExpanded((prev) => !prev)}
                    aria-expanded={milestonesExpanded}
                    data-testid="milestones-toggle-btn"
                    title={t(
                      lang,
                      'Expand or collapse remembered progress milestones',
                      '展开或收起已记忆的进度轨迹',
                    )}
                  >
                    <History size={10.5} />
                    <span>
                      {t(
                        lang,
                        `Progress Trail (${milestones.length})`,
                        `进度轨迹 (${milestones.length})`,
                      )}
                    </span>
                    {milestonesExpanded ? (
                      <ChevronDown size={11} />
                    ) : (
                      <ChevronRight size={11} />
                    )}
                  </button>
                )}
              </div>

              {activityDetail && (
                <div
                  className={`knotty-activity-callout is-${activityMeta.tone}`}
                  data-testid="task-activity-callout"
                  title={activityDetail}
                >
                  <span className="knotty-activity-callout-badge" aria-hidden="true">
                    {activityMeta.symbol}
                  </span>
                  <span className="knotty-activity-callout-text">{activityDetail}</span>
                  {task.agentActivityUpdatedAt && (
                    <span className="knotty-activity-callout-time">
                      {formatRelativeTime(task.agentActivityUpdatedAt, Date.now(), lang)}
                    </span>
                  )}
                </div>
              )}

              {milestonesExpanded && milestones.length > 0 && (
                <div
                  className="knotty-milestones-list"
                  data-testid="task-milestones-list"
                >
                  {milestones.map((m, idx) => {
                    const mMeta = getAgentActivityMeta(m.activity, lang);
                    const timeStr = formatMilestoneTime(m.timestamp);
                    return (
                      <div
                        key={`${m.timestamp}-${idx}`}
                        className="knotty-milestone-item"
                      >
                        <span className="knotty-milestone-time">{timeStr || '--:--'}</span>
                        <span
                          className={`knotty-milestone-dot is-${mMeta.tone}`}
                          title={mMeta.label}
                        />
                        <span className="knotty-milestone-summary" title={m.summary}>
                          {m.summary}
                        </span>
                        <span className="knotty-milestone-source">
                          {getMilestoneSourceLabel(m.source, lang)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Restrained Reverse-Control Action Bar */}
          <div className="knotty-row-actions always-visible" data-testid="task-window-actions">
            {isCompleted ? (
              <>
                {hasTmuxWindow ? (
                  <button
                    type="button"
                    className="knotty-mini-btn tmux"
                    onClick={() => void onFocusTask(task)}
                    title={t(lang, 'Focus tmux window to inspect final output', '切入 tmux 子窗口查看最终输出')}
                  >
                    <Terminal size={10.5} />
                    {t(lang, 'Open Terminal', '切入终端')}
                  </button>
                ) : hasBoundSession ? (
                  <>
                    <button
                      type="button"
                      className="knotty-mini-btn primary"
                      onClick={() => void onDispatch(task.id)}
                      data-testid="task-resume-session-btn"
                      title={t(
                        lang,
                        `Silently resume session (${shortSessionId}) without re-sending the old prompt`,
                        `静默续接原对话 (${shortSessionId})，不重复发送旧提示词`,
                      )}
                    >
                      <RotateCcw size={10.5} />
                      {t(lang, 'Resume Session', '续接原对话')}
                    </button>
                    <button
                      type="button"
                      className="knotty-mini-btn"
                      onClick={() => void onDispatch(task.id, { freshSession: true })}
                      data-testid="task-fresh-session-btn"
                      title={t(
                        lang,
                        'Clear remembered session ID and dispatch a brand-new conversation',
                        '清空已记忆会话 ID 并以全新对话重新派发',
                      )}
                    >
                      <Plus size={10.5} />
                      {t(lang, 'New Session', '新开对话')}
                    </button>
                  </>
                ) : isAntigravityMcp ? (
                  <button
                    type="button"
                    className="knotty-mini-btn primary"
                    onClick={() => void onFocusTask(task)}
                    title={t(lang, `Focus ${agyDesktopLabel}`, `切换到 ${agyDesktopLabel} 窗口`)}
                  >
                    <ArrowUpRight size={10.5} />
                    {t(lang, 'Focus', '聚焦')}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="knotty-mini-btn hover-indigo"
                  onClick={() => onToggleComplete(task)}
                  title={t(lang, 'Untie knot and reopen task', '解开死结，恢复待办状态')}
                >
                  <RotateCcw size={10.5} />
                  {t(lang, 'Reopen', '恢复待办')}
                </button>
                <button
                  type="button"
                  className="knotty-mini-btn danger knotty-delete-icon-btn"
                  onClick={() => void handleDeleteAndClose()}
                  title={t(lang, 'Delete task and close window', '删除任务并关闭窗口')}
                >
                  <Trash2 size={10.5} />
                  {t(lang, 'Delete', '删除')}
                </button>
              </>
            ) : isRunning ? (
              <>
                {hasTmuxWindow ? (
                  <button
                    type="button"
                    className="knotty-mini-btn tmux"
                    onClick={() => void onFocusTask(task)}
                    title={t(
                      lang,
                      'Focus tmux window in iTerm2 / Terminal',
                      '切入 iTerm2 / Terminal 中的 tmux 子窗口查看实时交互',
                    )}
                  >
                    <Terminal size={10.5} />
                    {t(lang, 'Open Terminal', '切入终端')}
                  </button>
                ) : hasBoundSession && !isAntigravityMcp ? (
                  <>
                    <button
                      type="button"
                      className="knotty-mini-btn primary"
                      onClick={() => void onDispatch(task.id)}
                      data-testid="task-resume-session-btn"
                      title={t(
                        lang,
                        `Silently resume session (${shortSessionId}) without re-sending the old prompt`,
                        `静默续接原对话 (${shortSessionId})，不重复发送旧提示词`,
                      )}
                    >
                      <RotateCcw size={10.5} />
                      {t(lang, 'Resume Session', '续接原对话')}
                    </button>
                    <button
                      type="button"
                      className="knotty-mini-btn"
                      onClick={() => void onDispatch(task.id, { freshSession: true })}
                      data-testid="task-fresh-session-btn"
                      title={t(
                        lang,
                        'Clear remembered session ID and dispatch a brand-new conversation',
                        '清空已记忆会话 ID 并以全新对话重新派发',
                      )}
                    >
                      <Plus size={10.5} />
                      {t(lang, 'New Session', '新开对话')}
                    </button>
                  </>
                ) : isAntigravityMcp ? (
                  <button
                    type="button"
                    className="knotty-mini-btn primary"
                    onClick={() => void onFocusTask(task)}
                    title={t(lang, `Focus ${agyDesktopLabel}`, `聚焦 ${agyDesktopLabel}`)}
                  >
                    <ArrowUpRight size={10.5} />
                    {t(lang, 'Focus', '聚焦')}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="knotty-mini-btn hover-amber"
                  onClick={() => void onPause(task.id)}
                  title={t(
                    lang,
                    'Pause agent execution (SIGSTOP / MCP pause)',
                    '暂停 Agent 执行 (SIGSTOP / MCP pause)',
                  )}
                >
                  <Pause size={10.5} />
                  {t(lang, 'Pause', '暂停')}
                </button>
                <button
                  type="button"
                  className={`knotty-mini-btn ${!hasTmuxWindow && !isAntigravityMcp && !hasBoundSession ? 'primary' : 'hover-indigo'}`}
                  onClick={() => steerInputRef.current?.focus()}
                  title={t(lang, 'Send live steering instruction to agent', '向运行中的 Agent 发送实时引导指令')}
                >
                  <MessageSquare size={10.5} />
                  {t(lang, 'Steer', '引导')}
                </button>
                <button
                  type="button"
                  className="knotty-mini-btn danger"
                  onClick={() => void onCancel(task.id)}
                  title={t(lang, 'Stop task execution', '停止任务执行')}
                >
                  <Square size={9.5} />
                  {t(lang, 'Stop', '停止')}
                </button>
                <button
                  type="button"
                  className={`knotty-mini-btn ${task.priority === 'high' ? 'is-coral-active' : 'hover-coral'}`}
                  onClick={() =>
                    void onUpdateTask(task.id, {
                      priority: task.priority === 'high' ? 'normal' : 'high',
                    })
                  }
                  title={t(lang, 'Toggle high-priority red thread', '切换红绳重点标记')}
                >
                  <Flame size={10.5} />
                  {task.priority === 'high'
                    ? t(lang, 'High Priority', '取消红绳')
                    : t(lang, 'Priority', '红绳')}
                </button>
                <button
                  type="button"
                  className="knotty-mini-btn danger knotty-delete-icon-btn"
                  onClick={() => void handleDeleteAndClose()}
                  title={t(lang, 'Delete task and close window', '删除任务并关闭窗口')}
                >
                  <Trash2 size={10.5} />
                </button>
              </>
            ) : isPaused ? (
              <>
                {hasTmuxWindow ? (
                  <button
                    type="button"
                    className="knotty-mini-btn hover-emerald"
                    onClick={() => void onFocusTask(task)}
                  >
                    <Terminal size={10.5} />
                    {t(lang, 'Open Terminal', '切入终端')}
                  </button>
                ) : hasBoundSession ? (
                  <>
                    <button
                      type="button"
                      className="knotty-mini-btn primary"
                      onClick={() => void onDispatch(task.id)}
                      data-testid="task-resume-session-btn"
                      title={t(
                        lang,
                        `Silently resume session (${shortSessionId}) without re-sending the old prompt`,
                        `静默续接原对话 (${shortSessionId})，不重复发送旧提示词`,
                      )}
                    >
                      <RotateCcw size={10.5} />
                      {t(lang, 'Resume Session', '续接原对话')}
                    </button>
                    <button
                      type="button"
                      className="knotty-mini-btn"
                      onClick={() => void onDispatch(task.id, { freshSession: true })}
                      data-testid="task-fresh-session-btn"
                      title={t(
                        lang,
                        'Clear remembered session ID and dispatch a brand-new conversation',
                        '清空已记忆会话 ID 并以全新对话重新派发',
                      )}
                    >
                      <Plus size={10.5} />
                      {t(lang, 'New Session', '新开对话')}
                    </button>
                  </>
                ) : isAntigravityMcp ? (
                  <button
                    type="button"
                    className="knotty-mini-btn hover-indigo"
                    onClick={() => void onFocusTask(task)}
                  >
                    <ArrowUpRight size={10.5} />
                    {t(lang, 'Focus', '聚焦')}
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`knotty-mini-btn ${hasBoundSession && !hasTmuxWindow ? 'hover-indigo' : 'primary'}`}
                  onClick={() => void onResume(task.id)}
                  title={t(
                    lang,
                    'Resume agent execution (SIGCONT / MCP resume)',
                    '恢复 Agent 执行 (SIGCONT / MCP resume)',
                  )}
                >
                  <Play size={10.5} />
                  {t(lang, 'Resume', '恢复')}
                </button>
                <button
                  type="button"
                  className="knotty-mini-btn hover-indigo"
                  onClick={() => steerInputRef.current?.focus()}
                >
                  <MessageSquare size={10.5} />
                  {t(lang, 'Steer', '引导')}
                </button>
                <button
                  type="button"
                  className="knotty-mini-btn danger"
                  onClick={() => void onCancel(task.id)}
                >
                  <Square size={9.5} />
                  {t(lang, 'Stop', '停止')}
                </button>
                <button
                  type="button"
                  className={`knotty-mini-btn ${task.priority === 'high' ? 'is-coral-active' : 'hover-coral'}`}
                  onClick={() =>
                    void onUpdateTask(task.id, {
                      priority: task.priority === 'high' ? 'normal' : 'high',
                    })
                  }
                  title={t(lang, 'Toggle high-priority red thread', '切换红绳重点标记')}
                >
                  <Flame size={10.5} />
                  {task.priority === 'high'
                    ? t(lang, 'High Priority', '取消红绳')
                    : t(lang, 'Priority', '红绳')}
                </button>
                <button
                  type="button"
                  className="knotty-mini-btn danger knotty-delete-icon-btn"
                  onClick={() => void handleDeleteAndClose()}
                  title={t(lang, 'Delete task and close window', '删除任务并关闭窗口')}
                >
                  <Trash2 size={10.5} />
                </button>
              </>
            ) : (
              <>
                {hasTmuxWindow ? (
                  <button
                    type="button"
                    className="knotty-mini-btn tmux"
                    onClick={() => void onFocusTask(task)}
                    title={t(lang, 'Focus tmux window to view output', '切入 tmux 子窗口查看输出')}
                  >
                    <Terminal size={10.5} />
                    {t(lang, 'Open Terminal', '切入终端')}
                  </button>
                ) : hasBoundSession ? (
                  <>
                    <button
                      type="button"
                      className="knotty-mini-btn primary"
                      onClick={() => void onDispatch(task.id)}
                      data-testid="task-resume-session-btn"
                      title={t(
                        lang,
                        `Silently resume session (${shortSessionId}) without re-sending the old prompt`,
                        `静默续接原对话 (${shortSessionId})，不重复发送旧提示词`,
                      )}
                    >
                      <RotateCcw size={10.5} />
                      {t(lang, 'Resume Session', '续接原对话')}
                    </button>
                    <button
                      type="button"
                      className="knotty-mini-btn"
                      onClick={() => void onDispatch(task.id, { freshSession: true })}
                      data-testid="task-fresh-session-btn"
                      title={t(
                        lang,
                        'Clear remembered session ID and dispatch a brand-new conversation',
                        '清空已记忆会话 ID 并以全新对话重新派发',
                      )}
                    >
                      <Plus size={10.5} />
                      {t(lang, 'New Session', '新开对话')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="knotty-mini-btn primary"
                    onClick={() => void onDispatch(task.id)}
                    data-testid="task-dispatch-btn"
                    title={t(
                      lang,
                      'Dispatch task to agent in working directory',
                      '派发给 Agent 在指定目录执行',
                    )}
                  >
                    <Play size={10.5} />
                    {t(lang, 'Dispatch', '派发')}
                  </button>
                )}
                {!hasTmuxWindow && !hasBoundSession && isAntigravityMcp ? (
                  <button
                    type="button"
                    className="knotty-mini-btn hover-indigo"
                    onClick={() => void onFocusTask(task)}
                    title={t(lang, `Focus ${agyDesktopLabel}`, `聚焦 ${agyDesktopLabel}`)}
                  >
                    <ArrowUpRight size={10.5} />
                    {t(lang, 'Focus', '聚焦')}
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`knotty-mini-btn ${task.priority === 'high' ? 'is-coral-active' : 'hover-coral'}`}
                  onClick={() =>
                    void onUpdateTask(task.id, {
                      priority: task.priority === 'high' ? 'normal' : 'high',
                    })
                  }
                  title={t(lang, 'Toggle high-priority red thread', '切换红绳重点标记')}
                >
                  <Flame size={10.5} />
                  {task.priority === 'high'
                    ? t(lang, 'High Priority', '取消红绳')
                    : t(lang, 'Priority', '红绳')}
                </button>
                <button
                  type="button"
                  className="knotty-mini-btn danger knotty-delete-icon-btn"
                  onClick={() => void handleDeleteAndClose()}
                  title={t(lang, 'Delete task and close window', '删除任务并关闭窗口')}
                >
                  <Trash2 size={10.5} />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Full-Height Flexing Live Terminal / Log Console + Bottom Steer Input Bar */}
        <div
          className="knotty-console knotty-task-window-console"
          data-testid={`task-console-${task.id}`}
        >
          <div className="knotty-console-head">
            <span className="knotty-console-path" title={task.workingDir || ''}>
              cwd: {task.workingDir || '(default)'}
            </span>
            <div className="knotty-console-head-right">
              {hasTmuxWindow && (
                <>
                  <button
                    type="button"
                    className="knotty-console-send-task-btn"
                    onClick={() => void handleSendTaskPrompt()}
                    title={t(
                      lang,
                      'Send current task title and description into the tmux session',
                      '将当前任务标题与描述发送到 tmux 对话中',
                    )}
                  >
                    <Send size={9.5} />
                    <span>{t(lang, 'Send Prompt', '发送任务')}</span>
                  </button>
                  <div
                    className="knotty-console-tabs"
                    role="tablist"
                    aria-label={t(lang, 'Console View', '控制台视图')}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={effectiveConsoleView === 'screen'}
                      className={`knotty-console-tab ${effectiveConsoleView === 'screen' ? 'active' : ''}`}
                      onClick={() => setConsoleView('screen')}
                    >
                      {t(lang, 'Terminal', '终端')}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={effectiveConsoleView === 'logs'}
                      className={`knotty-console-tab ${effectiveConsoleView === 'logs' ? 'active' : ''}`}
                      onClick={() => setConsoleView('logs')}
                    >
                      {t(lang, 'Logs', '日志')}
                    </button>
                  </div>
                </>
              )}
              {effectiveConsoleView === 'screen' && screenData?.available && (
                <span
                  className={`knotty-terminal-status ${screenData.paneDead ? 'dead' : 'live'}`}
                  title={`${screenData.cols}×${screenData.rows} (${screenData.paneId || ''})`}
                >
                  {screenData.paneDead
                    ? t(lang, 'Exited', '已结束')
                    : `${screenData.cols}×${screenData.rows}`}
                </span>
              )}
              <span className="knotty-console-badge">{meta.agentLabel || 'Agent'}</span>
            </div>
          </div>

          {effectiveConsoleView === 'screen' ? (
            <TmuxTerminalView
              taskId={task.id}
              screenData={screenData}
              logsCount={logs.length}
              language={lang}
              onSwitchToLogs={() => setConsoleView('logs')}
            />
          ) : (
            <div className="knotty-console-logs is-full-height" ref={logsBoxRef}>
              {logs.length === 0 ? (
                <div className="knotty-console-empty">
                  {isLiveRun
                    ? t(lang, 'Waiting for live agent logs...', '等待 Agent 实时日志输出...')
                    : hasBoundSession && !hasTmuxWindow
                      ? t(
                          lang,
                          'Session remembered — click "Resume Session" above to continue, or "New Session" to start fresh.',
                          '已记忆历史会话，点击上方「续接原对话」恢复原对话，或点击「新开对话」重新开始。',
                        )
                      : t(
                          lang,
                          'Not running yet — click "Dispatch" above to launch an agent terminal or send a steer prompt.',
                          '任务尚未运行，点击上方「派发」启动 Agent 终端或直接发送引导指令。',
                        )}
                </div>
              ) : (
                logs.map((entry) => (
                  <div key={entry.id} className={`knotty-log-line ${entry.stream}`}>
                    <span style={{ opacity: 0.6, flexShrink: 0 }}>
                      {entry.stream === 'steer'
                        ? t(lang, '↳ Steer:', '↳ 引导:')
                        : entry.stream === 'stderr'
                          ? '!'
                          : entry.stream === 'system'
                            ? '•'
                            : '›'}
                    </span>
                    <span>{entry.text}</span>
                  </div>
                ))
              )}
            </div>
          )}

          <form className="knotty-steer-form" onSubmit={(e) => void handleSteerSubmit(e)}>
            <input
              ref={steerInputRef}
              type="text"
              className="knotty-steer-input"
              value={steerText}
              onChange={(e) => setSteerText(e.target.value)}
              placeholder={t(
                lang,
                'Send live steering instruction to agent...',
                '向 Agent 发送实时引导指令 (Steer)...',
              )}
              data-testid="task-window-steer-input"
            />
            <button type="submit" className="knotty-steer-send">
              <Send size={10} />
              {t(lang, 'Send', '发送')}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
