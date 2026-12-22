import type {
  AppLanguage,
  ExternalAgentSession,
  ImportExternalSessionInput,
  Task,
  WorkspacePreset,
} from '@knotty/shared';
import {
  ArrowLeft,
  Check,
  Clock,
  CornerDownRight,
  Folder,
  FolderOpen,
  History,
  MessageSquarePlus,
  Play,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { getKnottyBridge } from '../types/bridge';
import { formatDirBasename, formatRelativeTime } from '../utils/cord';
import { resolveLanguage, t } from '../utils/i18n';

type SessionProfileFilter = 'all' | 'antigravity' | 'codex' | 'claude';

interface SessionImportDrawerProps {
  sessions: readonly ExternalAgentSession[];
  isLoading: boolean;
  tasks: readonly Task[];
  workspaces: readonly WorkspacePreset[];
  defaultWorkingDir: string;
  language?: AppLanguage;
  onRefresh: (params?: {
    profileId?: string;
    query?: string;
    limit?: number;
  }) => Promise<unknown>;
  onImportSession: (input: ImportExternalSessionInput) => Promise<Task | null>;
  onLocateTask: (taskId: string) => void;
  onClose: () => void;
  onToast: (message: string) => void;
}

function getProfileBadgeClass(profileId: string): string {
  switch (profileId) {
    case 'antigravity':
      return 'is-indigo';
    case 'codex':
      return 'is-emerald';
    case 'claude':
      return 'is-amber';
    default:
      return 'is-purple';
  }
}

function getProfileShortLabel(profileId: string, agentName: string): string {
  switch (profileId) {
    case 'antigravity':
      return 'Antigravity';
    case 'codex':
      return 'Codex';
    case 'claude':
      return 'Claude';
    default:
      return agentName;
  }
}

export const SessionImportDrawer: React.FC<SessionImportDrawerProps> = ({
  sessions,
  isLoading,
  tasks,
  workspaces,
  defaultWorkingDir,
  language,
  onRefresh,
  onImportSession,
  onLocateTask,
  onClose,
  onToast,
}) => {
  const lang = resolveLanguage(language);
  const [profileFilter, setProfileFilter] = useState<SessionProfileFilter>('all');
  const [query, setQuery] = useState('');
  const [fallbackDir, setFallbackDir] = useState<string>(
    defaultWorkingDir || workspaces[0]?.path || '',
  );
  const [expandedPromptId, setExpandedPromptId] = useState<string | null>(null);
  const [followUpBySessionId, setFollowUpBySessionId] = useState<Record<string, string>>({});
  const [busySessionId, setBusySessionId] = useState<string | null>(null);

  const profileFilters: readonly { id: SessionProfileFilter; label: string }[] = useMemo(
    () => [
      { id: 'all', label: t(lang, 'All', '全部') },
      { id: 'antigravity', label: 'Antigravity' },
      { id: 'codex', label: 'Codex' },
      { id: 'claude', label: 'Claude' },
    ],
    [lang],
  );

  const importedTaskIdBySessionId = useMemo(() => {
    const map = new Map<string, string>();
    for (const task of tasks) {
      if (task.resumeSessionId) {
        map.set(task.resumeSessionId, task.id);
      }
    }
    return map;
  }, [tasks]);

  const fetchSessions = useCallback(
    (nextProfile: SessionProfileFilter, nextQuery: string) => {
      void onRefresh({
        profileId: nextProfile,
        query: nextQuery.trim() || undefined,
        limit: 60,
      });
    },
    [onRefresh],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchSessions(profileFilter, query);
    }, query ? 180 : 0);
    return () => clearTimeout(timer);
  }, [profileFilter, query, fetchSessions]);

  const handlePickFallbackDir = async () => {
    const bridge = getKnottyBridge();
    if (!bridge) return;
    const picked = await bridge.pickDirectory(fallbackDir || undefined);
    if (picked) {
      setFallbackDir(picked);
    }
  };

  const handleImport = async (
    session: ExternalAgentSession,
    autoDispatch: boolean,
  ) => {
    setBusySessionId(session.id);
    try {
      const followUp = (followUpBySessionId[session.id] ?? '').trim();
      const resolvedWorkingDir = session.workingDir || fallbackDir.trim() || null;
      const created = await onImportSession({
        sessionId: session.id,
        profileId: session.profileId,
        title: session.title,
        description: followUp,
        workingDir: resolvedWorkingDir,
        priority: 'normal',
        autoDispatch,
      });
      if (created) {
        const shortAgent = getProfileShortLabel(session.profileId, session.agentName);
        if (autoDispatch) {
          onToast(
            t(
              lang,
              `Imported & resumed ${shortAgent} session`,
              `已导入并续接 ${shortAgent} 对话`,
            ),
          );
          onLocateTask(created.id);
        } else {
          onToast(
            t(
              lang,
              `Imported session as "${created.title}"`,
              `已导入历史对话为任务「${created.title}」`,
            ),
          );
        }
      }
    } finally {
      setBusySessionId(null);
    }
  };

  return (
    <div className="knotty-overlay-view" data-testid="session-import-drawer">
      {/* Header */}
      <div className="knotty-overlay-tabs">
        <button
          type="button"
          className="knotty-icon-btn"
          onClick={onClose}
          title={t(lang, 'Back to Tasks', '返回任务列表')}
          style={{ width: 24, height: 24 }}
        >
          <ArrowLeft size={14} />
        </button>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 12.5,
            fontWeight: 650,
            flex: 1,
          }}
        >
          <History size={14} color="var(--k-accent-indigo)" />
          <span>{t(lang, 'Import Session History', '导入历史对话')}</span>
          <span
            style={{
              fontSize: 10,
              fontWeight: 500,
              color: 'var(--k-text-muted)',
            }}
          >
            ({sessions.length})
          </span>
        </div>
        <button
          type="button"
          className="knotty-icon-btn"
          onClick={() => fetchSessions(profileFilter, query)}
          title={t(
            lang,
            'Rescan local Antigravity / Codex / Claude session history',
            '重新扫描本地 Antigravity / Codex / Claude 历史对话',
          )}
          style={{ width: 24, height: 24 }}
          disabled={isLoading}
        >
          <RefreshCw
            size={13}
            style={isLoading ? { animation: 'spin 1.1s linear infinite' } : undefined}
          />
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div
        style={{
          padding: '8px 12px 6px',
          borderBottom: '1px solid var(--k-divider)',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            flexWrap: 'wrap',
          }}
        >
          {profileFilters.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`knotty-filter-pill ${profileFilter === item.id ? 'active' : ''}`}
              onClick={() => setProfileFilter(item.id)}
            >
              {item.label}
            </button>
          ))}

          {/* Fallback Working Directory Selector for sessions lacking cwd (e.g. Antigravity) */}
          <div
            style={{
              marginLeft: 'auto',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <Folder size={10.5} color="var(--k-text-muted)" />
            <select
              className="knotty-opt-select"
              style={{
                maxWidth: 132,
                fontSize: 10,
                padding: '1px 4px',
                borderRadius: 5,
                border: '1px solid var(--k-divider)',
                background: 'var(--k-surface-recessed)',
              }}
              value={fallbackDir}
              onChange={(e) => setFallbackDir(e.target.value)}
              title={t(
                lang,
                'Fallback working directory for sessions without a recorded cwd (e.g. Antigravity)',
                '当历史会话未记录目录（如 Antigravity）时使用的默认工作目录',
              )}
            >
              <option value="">{t(lang, 'Default Dir', '默认目录')}</option>
              {defaultWorkingDir &&
                !workspaces.some((w) => w.path === defaultWorkingDir) && (
                  <option value={defaultWorkingDir}>
                    {formatDirBasename(defaultWorkingDir)}
                  </option>
                )}
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.path}>
                  {ws.name}
                </option>
              ))}
              {fallbackDir &&
                fallbackDir !== defaultWorkingDir &&
                !workspaces.some((w) => w.path === fallbackDir) && (
                  <option value={fallbackDir}>{formatDirBasename(fallbackDir)}</option>
                )}
            </select>
            {getKnottyBridge() && (
              <button
                type="button"
                className="knotty-mini-btn"
                style={{ padding: '0 5px', height: 20 }}
                onClick={() => void handlePickFallbackDir()}
                title={t(lang, 'Choose fallback directory', '选择默认目录')}
              >
                <FolderOpen size={10} />
              </button>
            )}
          </div>
        </div>

        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
          <Search
            size={12}
            color="var(--k-text-muted)"
            style={{ position: 'absolute', left: 8, pointerEvents: 'none' }}
          />
          <input
            type="text"
            className="knotty-field-input"
            style={{ paddingLeft: 26, height: 26, fontSize: 11.5 }}
            placeholder={t(
              lang,
              'Search session title, folder, or ID...',
              '搜索对话标题、目录或 ID...',
            )}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {/* Discovered Sessions List */}
      <div className="knotty-overlay-scroll">
        {isLoading && sessions.length === 0 ? (
          <div className="knotty-subcard" style={{ textAlign: 'center', padding: 20 }}>
            <RefreshCw
              size={18}
              color="var(--k-accent-indigo)"
              style={{ animation: 'spin 1.1s linear infinite', marginBottom: 6 }}
            />
            <div style={{ fontSize: 12, fontWeight: 600 }}>
              {t(lang, 'Scanning local agent session history...', '正在扫描本地 Agent 历史对话...')}
            </div>
          </div>
        ) : sessions.length === 0 ? (
          <div className="knotty-subcard" style={{ textAlign: 'center', padding: 20 }}>
            <History size={20} color="var(--k-text-muted)" style={{ marginBottom: 6 }} />
            <div style={{ fontSize: 12, fontWeight: 600 }}>
              {t(lang, 'No matching sessions found', '未找到匹配的历史对话')}
            </div>
            <div style={{ fontSize: 11, color: 'var(--k-text-secondary)', marginTop: 4 }}>
              {t(
                lang,
                'Automatically discovers local Antigravity (agy), OpenAI Codex, and Claude Code sessions.',
                '支持自动发现本机 Antigravity (agy)、OpenAI Codex 与 Claude Code 的历史会话。',
              )}
            </div>
          </div>
        ) : (
          sessions.map((session) => {
            const importedTaskId =
              importedTaskIdBySessionId.get(session.id) ?? session.alreadyImportedTaskId;
            const isBusy = busySessionId === session.id;
            const promptOpen = expandedPromptId === session.id;
            const followUpValue = followUpBySessionId[session.id] ?? '';
            const shortId = session.id.slice(0, 8);
            const displayDir = session.workingDir || fallbackDir || null;

            return (
              <div
                key={`${session.profileId}:${session.id}`}
                className="knotty-subcard knotty-session-card"
                data-session-id={session.id}
              >
                {/* Top metadata strip */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 5,
                    flexWrap: 'wrap',
                  }}
                >
                  <span
                    className={`knotty-opt-badge ${getProfileBadgeClass(session.profileId)}`}
                  >
                    {getProfileShortLabel(session.profileId, session.agentName)}
                  </span>

                  {session.status === 'active' && (
                    <span className="knotty-session-active-pill">
                      <span className="knotty-session-active-dot" />
                      Active
                    </span>
                  )}

                  {importedTaskId && (
                    <span className="knotty-opt-badge is-emerald">
                      <Check size={8.5} />
                      {t(lang, 'Imported', '已导入')}
                    </span>
                  )}

                  <span
                    style={{
                      marginLeft: 'auto',
                      fontSize: 10,
                      color: 'var(--k-text-muted)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    {session.sizeText && <span>{session.sizeText}</span>}
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        opacity: 0.8,
                      }}
                      title={session.id}
                    >
                      {shortId}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                      <Clock size={9} />
                      {formatRelativeTime(session.updatedAt, Date.now(), lang)}
                    </span>
                  </span>
                </div>

                {/* Title */}
                <div
                  style={{
                    marginTop: 4,
                    fontSize: 12.5,
                    fontWeight: 600,
                    color: 'var(--k-text-primary)',
                    lineHeight: 1.35,
                    wordBreak: 'break-word',
                  }}
                >
                  {session.title}
                </div>

                {/* Preview */}
                {session.preview && (
                  <div
                    style={{
                      marginTop: 2,
                      fontSize: 11,
                      color: 'var(--k-text-secondary)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={session.preview}
                  >
                    {session.preview}
                  </div>
                )}

                {/* Directory & Actions */}
                <div
                  style={{
                    marginTop: 7,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    flexWrap: 'wrap',
                  }}
                >
                  <span
                    className="knotty-dir-chip"
                    style={{ cursor: 'default', maxWidth: 160 }}
                    title={
                      session.workingDir
                        ? t(
                            lang,
                            `Session directory: ${session.workingDir}`,
                            `会话工作目录: ${session.workingDir}`,
                          )
                        : displayDir
                          ? t(
                              lang,
                              `Will use fallback directory: ${displayDir}`,
                              `将使用默认目录: ${displayDir}`,
                            )
                          : t(
                              lang,
                              'No directory recorded (can be changed after import)',
                              '未记录目录（导入后可在任务行切换）',
                            )
                    }
                  >
                    <Folder size={9.5} />
                    <span>
                      {session.workingDir
                        ? formatDirBasename(session.workingDir)
                        : displayDir
                          ? `${formatDirBasename(displayDir)} ${t(lang, '(default)', '(默认)')}`
                          : t(lang, 'No folder', '未指定目录')}
                    </span>
                  </span>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <button
                      type="button"
                      className={`knotty-mini-btn ${promptOpen ? 'primary' : ''}`}
                      onClick={() =>
                        setExpandedPromptId((prev) =>
                          prev === session.id ? null : session.id,
                        )
                      }
                      title={t(
                        lang,
                        'Attach an optional follow-up prompt when resuming (leave blank to open quietly)',
                        '附带一条续接后的后续指令（留空则仅打开历史对话，不重复发送消息）',
                      )}
                    >
                      <MessageSquarePlus size={10} />
                      {t(lang, 'Prompt', '指令')}
                    </button>

                    {importedTaskId ? (
                      <button
                        type="button"
                        className="knotty-mini-btn primary"
                        onClick={() => onLocateTask(importedTaskId)}
                      >
                        <CornerDownRight size={10} />
                        {t(lang, 'Locate', '定位')}
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="knotty-mini-btn"
                          disabled={isBusy}
                          onClick={() => void handleImport(session, false)}
                          title={t(
                            lang,
                            'Create a knot linked to this session (dispatch later)',
                            '创建关联该历史会话的任务绳结（稍后手动派发）',
                          )}
                        >
                          <Plus size={10} />
                          {t(lang, 'Import', '导入')}
                        </button>
                        <button
                          type="button"
                          className="knotty-mini-btn primary"
                          disabled={isBusy}
                          onClick={() => void handleImport(session, true)}
                          title={t(
                            lang,
                            'Import task and immediately resume this session in tmux',
                            '导入任务并立即在 tmux 中续接该历史对话',
                          )}
                        >
                          <Play size={10} />
                          {t(lang, 'Import & Resume', '导入并继续')}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Optional Follow-up Instruction Input */}
                {promptOpen && (
                  <div style={{ marginTop: 6 }}>
                    <input
                      type="text"
                      className="knotty-field-input"
                      style={{ height: 24, fontSize: 11 }}
                      placeholder={t(
                        lang,
                        'Optional follow-up prompt (leave blank to resume quietly)...',
                        '附带后续指令 (可选，留空则直接打开历史对话)...',
                      )}
                      value={followUpValue}
                      onChange={(e) =>
                        setFollowUpBySessionId((prev) => ({
                          ...prev,
                          [session.id]: e.target.value,
                        }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !isBusy && !importedTaskId) {
                          void handleImport(session, true);
                        }
                      }}
                    />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
