import {
  ANTIGRAVITY_DESKTOP_MCP_TARGET_ID,
  isAntigravityAgent,
  isAntigravityDesktopMcpTarget,
  type AgentCapabilitySpec,
  type AgentProfile,
  type AgentRun,
  type AppLanguage,
  type ConnectedAgent,
  type Task,
  type UpdateTaskInput,
  type WorkspacePreset,
} from '@knotty/shared';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ExternalLink,
  Flame,
  Folder,
  FolderOpen,
  Loader2,
  Pause,
  Terminal,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getKnottyBridge } from '../types/bridge';
import {
  compactAgentDisplayLabel,
  formatDirBasename,
  formatInlineAgentOptionsSummary,
  formatShortSessionId,
  getAgentActivityMeta,
  getEffectiveAgentActivity,
  getTaskVisualMeta,
  hasLiveTmuxAttachment,
  shouldShowInlineRedThreadBadge,
} from '../utils/cord';
import { getAntigravityDesktopLabel, resolveLanguage, t } from '../utils/i18n';

export interface TaskRowProps {
  task: Task;
  latestRun?: AgentRun;
  agentProfiles: readonly AgentProfile[];
  connectedAgents: readonly ConnectedAgent[];
  agentCapabilities: Record<string, AgentCapabilitySpec>;
  workspaces: readonly WorkspacePreset[];
  language?: AppLanguage;
  /** Whether this task currently has its own independent window open */
  isWindowOpen: boolean;
  /** Opens (or focuses) this task's independent OS window */
  onOpenTaskWindow: (taskId: string) => void;
  onToggleComplete: (task: Task) => void;
  onUpdateTask: (taskId: string, patch: UpdateTaskInput) => Promise<void>;
  onFocusTask: (task: Task) => Promise<void>;
}

/**
 * Compact Task Hub row — always stays clean and single-card compact.
 * Clicking the row pops open (or brings to front) this task's dedicated independent window.
 */
export const TaskRow: React.FC<TaskRowProps> = ({
  task,
  latestRun,
  agentProfiles,
  connectedAgents,
  agentCapabilities,
  workspaces,
  language,
  isWindowOpen,
  onOpenTaskWindow,
  onToggleComplete,
  onUpdateTask,
  onFocusTask,
}) => {
  const lang = resolveLanguage(language);
  const [dirMenuOpen, setDirMenuOpen] = useState(false);
  const dirMenuRef = useRef<HTMLDivElement | null>(null);

  const meta = getTaskVisualMeta(task, agentProfiles, connectedAgents, lang);
  const isCompleted = task.status === 'completed';
  const isRunning = task.status === 'in_progress';
  const isPaused = task.status === 'paused';
  const isLiveRun = isRunning || isPaused;
  const dirBasename = formatDirBasename(task.workingDir);

  const taskCapSpec = useMemo(() => {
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
  }, [agentCapabilities, connectedAgents, task.agentTarget]);

  const inlineOpts = useMemo(
    () => formatInlineAgentOptionsSummary(task.agentOptions, taskCapSpec, lang),
    [task.agentOptions, taskCapSpec, lang],
  );
  const shortAgentLabel = compactAgentDisplayLabel(meta.agentLabel);
  const effectiveActivity = getEffectiveAgentActivity(task);
  const activityMeta = getAgentActivityMeta(effectiveActivity, lang);
  const shortSessionId = formatShortSessionId(task.resumeSessionId);
  const activityDetail = task.agentActivityDetail?.trim() || null;
  const showActivityDetailPreview = Boolean(
    activityDetail &&
      (effectiveActivity === 'needs_input' || effectiveActivity === 'turn_completed'),
  );
  const conciseStatusText = useMemo(() => {
    switch (meta.knotKind) {
      case 'tight-knot':
        return t(lang, 'Done', '已完成');
      case 'active-weave': {
        const prefix =
          effectiveActivity === 'working'
            ? t(lang, 'Working', '执行中')
            : effectiveActivity === 'needs_input'
              ? t(lang, '? Needs Input', '? 待你回答')
              : effectiveActivity === 'turn_completed'
                ? t(lang, '✓ Done', '✓ 已跑完')
                : t(lang, 'Idle', '待命');
        return shortAgentLabel ? `${prefix} · ${shortAgentLabel}` : prefix;
      }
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
  }, [effectiveActivity, lang, meta.knotKind, shortAgentLabel]);

  const hasTmuxWindow = hasLiveTmuxAttachment(task, latestRun);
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

  // Close directory menu on outside click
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

  const handlePickRowDir = async () => {
    const bridge = getKnottyBridge();
    if (bridge) {
      const picked = await bridge.pickDirectory(task.workingDir || undefined);
      if (picked) {
        await onUpdateTask(task.id, { workingDir: picked });
      }
      setDirMenuOpen(false);
    }
  };

  return (
    <div
      className={`knotty-task-row ${isLiveRun ? 'is-active' : ''} ${isWindowOpen ? 'is-window-open' : ''}`}
      data-task-id={task.id}
      data-window-open={isWindowOpen ? 'true' : 'false'}
      data-agent-activity={effectiveActivity}
    >
      {/* Compact Hub Row — clicking opens or brings to front this task's independent window */}
      <div
        className="knotty-task-main knotty-task-summary-header"
        role="button"
        tabIndex={0}
        onClick={() => onOpenTaskWindow(task.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpenTaskWindow(task.id);
          }
        }}
        title={
          isWindowOpen
            ? t(lang, 'Click to focus this task window', '点击切到该任务的独立窗口')
            : t(lang, 'Click to open this task window', '点击打开该任务的独立窗口')
        }
        data-testid={`task-row-header-${task.id}`}
      >
        {/* Left Knot / Status Circle */}
        <button
          type="button"
          className={`knotty-status-btn ${meta.knotKind}${
            meta.knotKind === 'active-weave' ? ` is-activity-${activityMeta.tone}` : ''
          }`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleComplete(task);
          }}
          title={
            isCompleted
              ? t(lang, 'Untie knot to reopen task', '解开死结，恢复待办')
              : t(lang, 'Complete task and tie knot', '完成任务并收紧死结')
          }
          aria-label={`Toggle ${task.title}`}
        >
          {meta.knotKind === 'tight-knot' && <Check size={11} strokeWidth={2.8} />}
          {meta.knotKind === 'active-weave' &&
            (effectiveActivity === 'working' ? (
              <Loader2 size={10.5} style={{ animation: 'spin 1.8s linear infinite' }} />
            ) : effectiveActivity === 'needs_input' ? (
              <span className="knotty-status-glyph-q" aria-hidden="true">?</span>
            ) : effectiveActivity === 'turn_completed' ? (
              <Check size={10.5} strokeWidth={2.8} />
            ) : (
              <span className="knotty-status-glyph-dot" aria-hidden="true" />
            ))}
          {meta.knotKind === 'paused-loop' && <Pause size={9.5} strokeWidth={2.6} />}
          {meta.knotKind === 'failed-knot' && <AlertCircle size={10.5} strokeWidth={2.5} />}
        </button>

        {/* Compact Summary: Title (+ subtle Open badge) + Quiet Single-Line Metadata */}
        <div className="knotty-task-body">
          <div className="knotty-task-title-line">
            <div className={`knotty-task-title ${isCompleted ? 'completed' : ''}`}>
              {task.title}
            </div>
            {isWindowOpen && (
              <span
                className="knotty-window-open-badge"
                data-testid={`task-open-badge-${task.id}`}
                title={t(lang, 'Task window is currently open', '该任务的独立窗口当前已打开')}
              >
                <span className="dot" />
                {t(lang, 'Open', '已开窗')}
              </span>
            )}
          </div>

          <div className={`knotty-task-meta-line ${isCompleted ? 'completed' : ''}`}>
            <span
              className={`knotty-status-label ${meta.knotKind}${
                meta.knotKind === 'active-weave' ? ` is-activity-${activityMeta.tone}` : ''
              }`}
              data-testid={`task-row-status-${task.id}`}
              title={meta.agentLabel ? `${conciseStatusText} (${meta.agentLabel})` : conciseStatusText}
            >
              {conciseStatusText}
            </span>

            {shouldShowInlineRedThreadBadge(task) && (
              <span
                className="knotty-red-thread-micro"
                data-testid={`task-row-red-thread-badge-${task.id}`}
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

            {/* Clean Borderless Clickable Working Directory */}
            <div ref={dirMenuRef} style={{ position: 'relative', flexShrink: 0 }}>
              <button
                type="button"
                className="knotty-dir-link"
                onClick={(e) => {
                  e.stopPropagation();
                  setDirMenuOpen((prev) => !prev);
                }}
                title={
                  task.workingDir
                    ? t(lang, `Working dir: ${task.workingDir}`, `工作目录: ${task.workingDir}`)
                    : t(lang, 'Set working directory', '绑定工作目录')
                }
              >
                <Folder size={10} />
                <span>{dirBasename || t(lang, 'No folder', '未设目录')}</span>
              </button>

              {dirMenuOpen && (
                <div
                  className="knotty-dropdown"
                  style={{ minWidth: 196 }}
                  onClick={(e) => e.stopPropagation()}
                >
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
                      onClick={() => void handlePickRowDir()}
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
                  className="knotty-tmux-micro"
                  onClick={(e) => {
                    e.stopPropagation();
                    void onFocusTask(task);
                  }}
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

            {shortSessionId && (
              <>
                <span className="knotty-meta-dot" aria-hidden="true">·</span>
                <span
                  className="knotty-session-micro"
                  data-testid={`task-row-session-${task.id}`}
                  title={t(
                    lang,
                    `Remembered session ID: ${task.resumeSessionId}`,
                    `已记忆会话 ID: ${task.resumeSessionId}`,
                  )}
                >
                  🔗 {shortSessionId}
                </span>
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

          {showActivityDetailPreview && activityDetail && (
            <div
              className={`knotty-row-activity-preview is-${activityMeta.tone}`}
              data-testid={`task-row-activity-detail-${task.id}`}
              title={activityDetail}
            >
              <span className="knotty-row-activity-preview-icon" aria-hidden="true">
                {effectiveActivity === 'needs_input' ? '?' : '✓'}
              </span>
              <span className="knotty-row-activity-preview-text">{activityDetail}</span>
            </div>
          )}
        </div>

        {/* Trailing Quick Focus Icon + Pop-Out Window Affordance */}
        <div className="knotty-task-trailing">
          {hasTmuxWindow ? (
            <button
              type="button"
              className="knotty-quick-focus-icon is-tmux"
              onClick={(e) => {
                e.stopPropagation();
                void onFocusTask(task);
              }}
              title={t(
                lang,
                `Focus tmux window (${tmuxWindowDisplayName})`,
                `切入 tmux 子窗口 (${tmuxWindowDisplayName})`,
              )}
              aria-label={t(lang, 'Open Terminal', '切入终端')}
            >
              <Terminal size={12.5} />
            </button>
          ) : isAntigravityMcp ? (
            <button
              type="button"
              className="knotty-quick-focus-icon is-mcp"
              onClick={(e) => {
                e.stopPropagation();
                void onFocusTask(task);
              }}
              title={t(
                lang,
                `Focus ${getAntigravityDesktopLabel(lang, false)}`,
                `聚焦 ${getAntigravityDesktopLabel(lang, false)}`,
              )}
              aria-label={t(lang, 'Focus Desktop', '聚焦桌面端')}
            >
              <ArrowUpRight size={13} />
            </button>
          ) : null}

          <span
            className={`knotty-open-window-icon ${isWindowOpen ? 'is-open' : ''}`}
            aria-hidden="true"
          >
            <ExternalLink size={12.5} />
          </span>
        </div>
      </div>
    </div>
  );
};
