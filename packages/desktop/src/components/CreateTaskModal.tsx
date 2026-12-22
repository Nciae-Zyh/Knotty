import {
  ANTIGRAVITY_DESKTOP_MCP_TARGET_ID,
  isAntigravityAgent,
  isAntigravityDesktopMcpTarget,
  parseWorkspaceDefaultAgent,
  type AgentCapabilitySpec,
  type AgentLaunchOptions,
  type AgentProfile,
  type AgentTarget,
  type AppLanguage,
  type ConnectedAgent,
  type CreateTaskInput,
  type ExecutionMode,
  type Task,
  type TaskPriority,
  type WorkspacePreset,
} from '@knotty/shared';
import {
  AlignLeft,
  Bot,
  Brain,
  Check,
  ChevronDown,
  Cpu,
  Flame,
  Folder,
  FolderOpen,
  GitBranch,
  Globe,
  Plus,
  Send,
  Shield,
  Sparkles,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getKnottyBridge } from '../types/bridge';
import {
  formatDirBasename,
  getAvailableEfforts,
  isFixedEffortModel,
  resolveAgentTargetLabel,
  resolveDefaultAgentTarget,
  sanitizeEffortForModel,
  splitLegacyEffortSuffix,
} from '../utils/cord';
import {
  getAntigravityDesktopLabel,
  getExtraFlagShortLabel,
  resolveLanguage,
  t,
} from '../utils/i18n';
import { KnotEmblem } from './KnotEmblem';

const SAVED_AGENT_OPTIONS_KEY = 'knotty:lastAgentOptionsByTarget:v1';

interface CreateTaskModalProps {
  presentation: 'modal' | 'window';
  focusToken?: number;
  workspaces: readonly WorkspacePreset[];
  agentProfiles: readonly AgentProfile[];
  connectedAgents: readonly ConnectedAgent[];
  agentCapabilities: Record<string, AgentCapabilitySpec>;
  defaultWorkingDir: string;
  executionMode: ExecutionMode;
  tmuxAvailable: boolean;
  panelOpacity?: number;
  language?: AppLanguage;
  onCreateTask: (input: CreateTaskInput & { autoDispatch?: boolean }) => Promise<Task | null>;
  /** Opens the newly created task in its own independent window right after composer closes */
  onOpenTaskWindow?: (taskId: string) => void | Promise<void>;
  onClose: () => void | Promise<void>;
  onToast?: (message: string) => void;
}

function getTargetPersistenceKey(target: AgentTarget): string | null {
  if (target.kind === 'cli') return `cli:${target.profileId}`;
  if (target.kind === 'mcp') return `mcp:${target.agentId}`;
  return null;
}

function loadSavedOptionsMap(): Record<string, AgentLaunchOptions> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(SAVED_AGENT_OPTIONS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, AgentLaunchOptions>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function persistSavedOptionsMap(map: Record<string, AgentLaunchOptions>): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(SAVED_AGENT_OPTIONS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function resolveCapabilityKey(
  target: AgentTarget,
  connectedAgents: readonly ConnectedAgent[],
): string | null {
  if (target.kind === 'none') return null;
  if (target.kind === 'cli') return target.profileId;
  if (isAntigravityDesktopMcpTarget(target)) return ANTIGRAVITY_DESKTOP_MCP_TARGET_ID;
  const bound = connectedAgents.find((a) => a.id === target.agentId);
  if ((bound && isAntigravityAgent(bound)) || target.agentId.toLowerCase().includes('antigravity')) {
    return ANTIGRAVITY_DESKTOP_MCP_TARGET_ID;
  }
  return target.agentId;
}

function normalizeOptionsOrNull(opts: AgentLaunchOptions): AgentLaunchOptions | null {
  const model = opts.model?.trim() || undefined;
  const effort = opts.effort?.trim() || undefined;
  const permissionMode = opts.permissionMode?.trim() || undefined;
  const workflow = opts.workflow?.trim() || undefined;
  const extraFlags = Array.isArray(opts.extraFlags)
    ? [...new Set(opts.extraFlags.map((f) => f.trim()).filter(Boolean))]
    : [];
  if (!model && !effort && !permissionMode && !workflow && extraFlags.length === 0) {
    return null;
  }
  return {
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    ...(permissionMode ? { permissionMode } : {}),
    ...(workflow ? { workflow } : {}),
    ...(extraFlags.length > 0 ? { extraFlags } : {}),
  };
}

export const CreateTaskModal: React.FC<CreateTaskModalProps> = ({
  presentation,
  focusToken = 0,
  workspaces,
  agentProfiles,
  connectedAgents,
  agentCapabilities,
  defaultWorkingDir,
  executionMode,
  tmuxAvailable,
  panelOpacity = 0.94,
  language,
  onCreateTask,
  onOpenTaskWindow,
  onClose,
  onToast,
}) => {
  const lang = resolveLanguage(language);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('normal');
  const [workingDir, setWorkingDir] = useState<string>(defaultWorkingDir || '');
  const [agentTarget, setAgentTarget] = useState<AgentTarget>({ kind: 'none' });
  const [currentOptions, setCurrentOptions] = useState<AgentLaunchOptions>({});
  const lastOptionsByTargetRef = useRef<Record<string, AgentLaunchOptions>>(loadSavedOptionsMap());
  const [openMenu, setOpenMenu] = useState<'none' | 'dir' | 'agent'>('none');
  const [customPathInput, setCustomPathInput] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const modalRef = useRef<HTMLDivElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);

  // Auto-focus title input on open or whenever reused Electron createWindow is re-shown
  useEffect(() => {
    const timer = setTimeout(() => {
      titleInputRef.current?.focus();
    }, 35);
    return () => clearTimeout(timer);
  }, [focusToken]);

  // Escape closes open dropdown first, then closes the composer cleanly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        if (openMenu !== 'none') {
          setOpenMenu('none');
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [openMenu, onClose]);

  const activeSpec = useMemo(() => {
    const key = resolveCapabilityKey(agentTarget, connectedAgents);
    return key ? (agentCapabilities[key] ?? null) : null;
  }, [agentTarget, connectedAgents, agentCapabilities]);

  const availableEfforts = useMemo(
    () => getAvailableEfforts(currentOptions.model, activeSpec),
    [activeSpec, currentOptions.model],
  );

  const isFixedEffort = useMemo(
    () =>
      Boolean(
        activeSpec &&
          activeSpec.efforts.length > 0 &&
          isFixedEffortModel(currentOptions.model, activeSpec),
      ),
    [activeSpec, currentOptions.model],
  );

  useEffect(() => {
    const key = getTargetPersistenceKey(agentTarget);
    const saved = key ? { ...(lastOptionsByTargetRef.current[key] ?? {}) } : {};
    if (activeSpec) {
      if (saved.model && !activeSpec.models.some((m) => m.value === saved.model)) {
        const split = splitLegacyEffortSuffix(saved.model);
        if (split && activeSpec.models.some((m) => m.value === split.base)) {
          saved.model = split.base;
          if (!saved.effort) {
            saved.effort = split.effort;
          }
        }
      }
      if (activeSpec.efforts.length === 0) {
        saved.effort = null;
      } else if (saved.effort) {
        saved.effort = sanitizeEffortForModel(saved.effort, saved.model, activeSpec);
      }
      if (
        saved.permissionMode &&
        !activeSpec.modes.some((m) => m.value === saved.permissionMode)
      ) {
        saved.permissionMode = null;
      }
      if (
        saved.workflow &&
        !activeSpec.workflows.some((w) => w.value === saved.workflow)
      ) {
        saved.workflow = null;
      }
      if (Array.isArray(saved.extraFlags)) {
        const allowed = new Set(activeSpec.toggles.map((t) => t.value));
        const valid = saved.extraFlags.filter((f) => allowed.has(f));
        saved.extraFlags = valid.length > 0 ? valid : undefined;
      }
    }
    setCurrentOptions(saved);
  }, [agentTarget, activeSpec]);

  const updateOptions = useCallback(
    (updater: (prev: AgentLaunchOptions) => AgentLaunchOptions) => {
      setCurrentOptions((prev) => {
        const next = updater(prev);
        const key = getTargetPersistenceKey(agentTarget);
        if (key) {
          lastOptionsByTargetRef.current[key] = next;
          persistSavedOptionsMap(lastOptionsByTargetRef.current);
        }
        return next;
      });
    },
    [agentTarget],
  );

  const handleModelChange = (nextModel: string) => {
    const modelVal = nextModel || null;
    updateOptions((prev) => {
      const nextEffort = activeSpec
        ? sanitizeEffortForModel(prev.effort, modelVal, activeSpec)
        : (prev.effort ?? null);
      return { ...prev, model: modelVal, effort: nextEffort };
    });
  };

  const handleToggleFlag = (flag: string) => {
    updateOptions((prev) => {
      const flags = prev.extraFlags ?? [];
      const nextFlags = flags.includes(flag)
        ? flags.filter((f) => f !== flag)
        : [...flags, flag];
      return { ...prev, extraFlags: nextFlags.length > 0 ? nextFlags : undefined };
    });
  };

  const handleResetOptions = () => {
    const key = getTargetPersistenceKey(agentTarget);
    if (key) {
      delete lastOptionsByTargetRef.current[key];
      persistSavedOptionsMap(lastOptionsByTargetRef.current);
    }
    setCurrentOptions({});
  };

  useEffect(() => {
    if (!workingDir && defaultWorkingDir) {
      setWorkingDir(defaultWorkingDir);
    }
  }, [defaultWorkingDir, workingDir]);

  useEffect(() => {
    if (openMenu === 'none') return;
    const handleOutside = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setOpenMenu('none');
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [openMenu]);

  const activeMcpAgents = connectedAgents.filter((a) => a.status !== 'disconnected');
  const hasOnlineAntigravity = activeMcpAgents.some((a) => isAntigravityAgent(a));
  const agyDesktopFullLabel = getAntigravityDesktopLabel(lang, true);

  const resolveAgentButtonLabel = (): string => {
    return (
      resolveAgentTargetLabel({ agentTarget }, agentProfiles, connectedAgents, lang) ??
      t(lang, 'Notes Only', '仅记事')
    );
  };

  const handleBrowseFolder = async () => {
    const bridge = getKnottyBridge();
    if (bridge) {
      const picked = await bridge.pickDirectory(workingDir || undefined);
      if (picked) {
        setWorkingDir(picked);
        setOpenMenu('none');
      }
      return;
    }
    setCustomPathInput(workingDir || '/Users/demo/workspace/acme-api');
  };

  const handleSubmit = async (autoDispatch: boolean) => {
    const cleanTitle = title.trim();
    if (!cleanTitle || submitting) return;

    let targetToUse = agentTarget;
    if (autoDispatch && targetToUse.kind === 'none') {
      const resolved = resolveDefaultAgentTarget(
        { agentTarget, workingDir: workingDir.trim() || null },
        workspaces,
        agentProfiles,
        connectedAgents,
      );
      if (resolved) {
        targetToUse = resolved;
      }
    }

    const isOfflineAgyDesktop =
      autoDispatch && isAntigravityDesktopMcpTarget(targetToUse) && !hasOnlineAntigravity;
    const willRunInTmux =
      autoDispatch &&
      !isOfflineAgyDesktop &&
      targetToUse.kind === 'cli' &&
      executionMode === 'tmux' &&
      tmuxAvailable;

    setSubmitting(true);
    try {
      const normalizedOpts = activeSpec ? normalizeOptionsOrNull(currentOptions) : null;
      const created = await onCreateTask({
        title: cleanTitle,
        description: description.trim(),
        priority,
        workingDir: workingDir.trim() ? workingDir.trim() : null,
        agentTarget: targetToUse,
        agentOptions: normalizedOpts,
        autoDispatch: autoDispatch && !isOfflineAgyDesktop,
      });

      if (!created) return;

      if (isOfflineAgyDesktop) {
        try {
          await navigator.clipboard?.writeText('/knotty');
        } catch {
          // ignore clipboard permission failure in headless preview
        }
        onToast?.(
          t(
            lang,
            'Knot tied! Antigravity Desktop is offline — copied /knotty to clipboard. Paste it into Antigravity, then click Dispatch.',
            '任务已打结！Antigravity 桌面端未上线，已复制 /knotty，请粘贴到桌面端对话上线后点击派发',
          ),
        );
      } else if (willRunInTmux) {
        onToast?.(
          t(
            lang,
            'Dispatched in tmux · Opened task window',
            '已在 tmux 子窗口派发 · 已打开独立任务窗口',
          ),
        );
      } else if (autoDispatch) {
        onToast?.(
          t(
            lang,
            'Tied & dispatched · Opened task window',
            '已打结并派发 · 已打开独立任务窗口',
          ),
        );
      } else {
        onToast?.(
          t(lang, 'New knot tied · Opened task window', '已打结新建任务 · 已打开独立任务窗口'),
        );
      }

      setTitle('');
      setDescription('');
      setPriority('normal');
      setOpenMenu('none');
      await Promise.resolve(onClose());
      await Promise.resolve(onOpenTaskWindow?.(created.id));
    } finally {
      setSubmitting(false);
    }
  };

  const dirLabel = formatDirBasename(workingDir) || t(lang, 'Select folder', '选择工作目录');
  const hasAgent = agentTarget.kind !== 'none';
  const resolvedFallbackLabel = useMemo(() => {
    if (hasAgent) {
      return resolveAgentTargetLabel({ agentTarget }, agentProfiles, connectedAgents, lang);
    }
    const fallback = resolveDefaultAgentTarget(
      { agentTarget, workingDir: workingDir.trim() || null },
      workspaces,
      agentProfiles,
      connectedAgents,
    );
    return fallback
      ? resolveAgentTargetLabel({ agentTarget: fallback }, agentProfiles, connectedAgents, lang)
      : null;
  }, [agentTarget, agentProfiles, connectedAgents, hasAgent, lang, workingDir, workspaces]);

  const composerCard = (
    <div
      ref={modalRef}
      className={`knotty-create-modal ${presentation === 'window' ? 'is-window' : 'is-modal'}`}
      style={{
        backgroundColor: `rgba(var(--k-surface-rgb), ${Math.max(panelOpacity, 0.92)})`,
      }}
      data-knotty-interactive="true"
      data-testid="create-task-modal"
      role="dialog"
      aria-modal={presentation === 'modal'}
      aria-label={t(lang, 'New Task', '新建结绳任务')}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Composer Header (draggable when in standalone Electron window) */}
      <header
        className={`knotty-create-modal-header ${presentation === 'window' ? 'knotty-drag-region' : ''}`}
      >
        <div className="knotty-create-modal-brand">
          <div className="knotty-emblem-box" style={{ width: 28, height: 28, borderRadius: 8 }}>
            <KnotEmblem size={18} />
          </div>
          <div>
            <div className="knotty-create-modal-title">{t(lang, 'New Task', '新建结绳任务')}</div>
            <div className="knotty-create-modal-subtitle">
              {t(
                lang,
                'Standalone composer · Tie a knot or dispatch directly to an agent',
                '独立任务编辑器 · 支持直接打结或立即派发 Agent',
              )}
            </div>
          </div>
        </div>
        <div className="knotty-create-modal-header-right">
          {executionMode === 'tmux' && tmuxAvailable && (
            <span className="knotty-tmux-mini-pill">● tmux</span>
          )}
          <span className="knotty-kbd-hint">Esc</span>
          <button
            type="button"
            className="knotty-icon-btn knotty-no-drag"
            onClick={onClose}
            title={t(lang, 'Close New Task window (Esc)', '关闭新建任务窗 (Esc)')}
            aria-label={t(lang, 'Close', '关闭')}
            data-testid="create-modal-close-btn"
          >
            <X size={15} />
          </button>
        </div>
      </header>

      {/* Main Form Body */}
      <div className="knotty-create-modal-body">
        {/* Title Field */}
        <div className="knotty-create-field">
          <label className="knotty-create-label" htmlFor="knotty-create-title">
            {t(lang, 'Task Title', '任务标题')}
          </label>
          <div className="knotty-input-shell knotty-create-title-shell">
            <Plus size={15} className="knotty-input-plus" />
            <input
              id="knotty-create-title"
              ref={titleInputRef}
              type="text"
              className="knotty-task-input knotty-create-title-input"
              value={title}
              placeholder={t(
                lang,
                'Enter task title (Enter to tie · ⌘↵ to tie & dispatch)',
                '输入任务标题（Enter 仅打结 · ⌘↵ 打结并派发）',
              )}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSubmit(e.metaKey || e.ctrlKey);
                }
              }}
              data-testid="create-task-title-input"
            />
          </div>
        </div>

        {/* Spacious Multi-line Description / AI Prompt Editor */}
        <div className="knotty-create-field knotty-create-desc-field">
          <div className="knotty-create-label-row">
            <label className="knotty-create-label" htmlFor="knotty-create-desc">
              <AlignLeft size={11} style={{ color: 'var(--k-accent-indigo)' }} />
              <span>{t(lang, 'Description / AI Prompt', '任务描述 / 给 AI 的详细指令')}</span>
            </label>
            <span className="knotty-create-label-hint">
              {t(lang, 'Optional · Sent with title on dispatch', '可选 · 派发时将与标题一并发送')}
            </span>
          </div>
          <div className="knotty-desc-editor knotty-create-desc-editor">
            <textarea
              id="knotty-create-desc"
              className="knotty-desc-textarea knotty-create-desc-textarea"
              rows={4}
              value={description}
              placeholder={t(
                lang,
                'Add context, target files, constraints, or acceptance criteria (multi-line, ⌘↵ to dispatch)...',
                '填写背景上下文、目标文件路径、技术约束或验收标准（支持多行，⌘↵ 直接派发）...',
              )}
              onChange={(e) => setDescription(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSubmit(true);
                }
              }}
              data-testid="create-task-desc-input"
            />
          </div>
        </div>

        {/* Working Directory, High-Priority Red-Thread & Agent Target Toolbar */}
        <div className="knotty-create-config-section" ref={toolbarRef}>
          <div className="knotty-create-toolbar" style={{ marginTop: 0 }}>
            {/* Working Directory Selector */}
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className="knotty-chip-btn"
                onClick={() => {
                  setCustomPathInput(workingDir);
                  setOpenMenu((prev) => (prev === 'dir' ? 'none' : 'dir'));
                }}
                title={workingDir || t(lang, 'Select working directory', '选择任务工作目录')}
                data-testid="create-workdir-btn"
              >
                <Folder size={11.5} />
                <span className="knotty-chip-label">{dirLabel}</span>
                <ChevronDown size={10} />
              </button>

              {openMenu === 'dir' && (
                <div className="knotty-dropdown knotty-create-dropdown" role="menu">
                  <div className="knotty-dropdown-title">
                    {t(lang, 'Workspaces', '工作目录预设 (Workspaces)')}
                  </div>
                  {workspaces.map((ws) => {
                    const selected = workingDir === ws.path;
                    return (
                      <button
                        key={ws.id}
                        type="button"
                        className={`knotty-dropdown-item ${selected ? 'selected' : ''}`}
                        onClick={() => {
                          setWorkingDir(ws.path);
                          const parsed = parseWorkspaceDefaultAgent(ws.defaultAgentProfileId);
                          if (parsed.kind !== 'none') {
                            setAgentTarget(parsed);
                          }
                          setOpenMenu('none');
                        }}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                          <span
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: '50%',
                              background: ws.color,
                              flexShrink: 0,
                            }}
                          />
                          <span
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {ws.name}
                          </span>
                        </span>
                        {selected && <Check size={12} />}
                      </button>
                    );
                  })}

                  <div
                    style={{
                      borderTop: '1px solid var(--k-divider)',
                      marginTop: 6,
                      paddingTop: 6,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    }}
                  >
                    <button
                      type="button"
                      className="knotty-dropdown-item"
                      onClick={() => void handleBrowseFolder()}
                      style={{ fontWeight: 600, color: 'var(--k-accent-indigo)' }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <FolderOpen size={12.5} />
                        {t(lang, 'Browse Folder...', '浏览本地目录...')}
                      </span>
                    </button>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <input
                        type="text"
                        className="knotty-field-input"
                        value={customPathInput}
                        placeholder="/path/to/project"
                        onChange={(e) => setCustomPathInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            setWorkingDir(customPathInput.trim());
                            setOpenMenu('none');
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="knotty-mini-btn primary"
                        style={{ height: 26, flexShrink: 0 }}
                        onClick={() => {
                          setWorkingDir(customPathInput.trim());
                          setOpenMenu('none');
                        }}
                      >
                        {t(lang, 'Apply', '确定')}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Priority Red-Thread Toggle */}
            <button
              type="button"
              className={`knotty-chip-btn ${priority === 'high' ? 'priority-active' : ''}`}
              onClick={() => setPriority((p) => (p === 'high' ? 'normal' : 'high'))}
              title={t(lang, 'Toggle high-priority red thread', '切换红绳高优先级')}
              data-testid="create-priority-btn"
            >
              <Flame size={11.5} />
              <span>
                {priority === 'high'
                  ? t(lang, 'High Priority', '红绳高优')
                  : t(lang, 'Red Thread', '红绳')}
              </span>
            </button>

            {/* Agent Target Picker */}
            <div style={{ position: 'relative' }}>
              <button
                type="button"
                className={`knotty-chip-btn ${hasAgent ? 'agent-active' : ''}`}
                onClick={() => setOpenMenu((prev) => (prev === 'agent' ? 'none' : 'agent'))}
                title={t(
                  lang,
                  'Select a local CLI or external MCP agent',
                  '选择执行的本地 CLI 或外部 MCP Agent',
                )}
                data-testid="create-agent-btn"
              >
                {agentTarget.kind === 'mcp' ? <Bot size={11.5} /> : <Terminal size={11.5} />}
                <span className="knotty-chip-label">{resolveAgentButtonLabel()}</span>
                <ChevronDown size={10} />
              </button>

              {openMenu === 'agent' && (
                <div className="knotty-dropdown knotty-create-dropdown" role="menu">
                  <button
                    type="button"
                    className={`knotty-dropdown-item ${agentTarget.kind === 'none' ? 'selected' : ''}`}
                    onClick={() => {
                      setAgentTarget({ kind: 'none' });
                      setOpenMenu('none');
                    }}
                  >
                    <span>{t(lang, 'Notes Only (No Agent)', '仅记事 (No Agent)')}</span>
                    {agentTarget.kind === 'none' && <Check size={12} />}
                  </button>

                  <div className="knotty-dropdown-title" style={{ marginTop: 4 }}>
                    {t(lang, 'Desktop MCP', '桌面端 MCP')}
                  </div>
                  <button
                    type="button"
                    className={`knotty-dropdown-item ${
                      isAntigravityDesktopMcpTarget(agentTarget) ? 'selected' : ''
                    }`}
                    onClick={() => {
                      setAgentTarget({
                        kind: 'mcp',
                        agentId: ANTIGRAVITY_DESKTOP_MCP_TARGET_ID,
                      });
                      setOpenMenu('none');
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: hasOnlineAntigravity ? '#22a45d' : '#d98a2b',
                        }}
                      />
                      <span>{agyDesktopFullLabel}</span>
                    </span>
                    <span style={{ fontSize: 10, color: 'var(--k-text-muted)' }}>
                      {hasOnlineAntigravity
                        ? t(lang, 'Online', '在线')
                        : t(lang, 'Offline (/knotty)', '待连接 (/knotty)')}
                    </span>
                  </button>
                  {activeMcpAgents.map((agent) => {
                    const selected =
                      agentTarget.kind === 'mcp' && agentTarget.agentId === agent.id;
                    return (
                      <button
                        key={agent.id}
                        type="button"
                        className={`knotty-dropdown-item ${selected ? 'selected' : ''}`}
                        onClick={() => {
                          setAgentTarget({ kind: 'mcp', agentId: agent.id });
                          setOpenMenu('none');
                        }}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span
                            style={{
                              width: 6,
                              height: 6,
                              borderRadius: '50%',
                              background: agent.status === 'busy' ? '#4f6bf0' : '#22a45d',
                            }}
                          />
                          <span>{agent.name}</span>
                        </span>
                        <span style={{ fontSize: 10, color: 'var(--k-text-muted)' }}>
                          {agent.clientType}
                        </span>
                      </button>
                    );
                  })}

                  <div className="knotty-dropdown-title" style={{ marginTop: 4 }}>
                    {t(lang, 'Local CLI Agents', '本地 CLI Agents')}
                  </div>
                  {agentProfiles.map((profile) => {
                    const selected =
                      agentTarget.kind === 'cli' && agentTarget.profileId === profile.id;
                    return (
                      <button
                        key={profile.id}
                        type="button"
                        className={`knotty-dropdown-item ${selected ? 'selected' : ''}`}
                        onClick={() => {
                          setAgentTarget({ kind: 'cli', profileId: profile.id });
                          setOpenMenu('none');
                        }}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span
                            style={{
                              width: 6,
                              height: 6,
                              borderRadius: '50%',
                              background: profile.detected ? '#22a45d' : '#9aa3b2',
                            }}
                            title={
                              profile.detected
                                ? t(lang, 'Detected on PATH', '已在 PATH 检测到')
                                : t(lang, 'Not found on PATH', '未在 PATH 检测到')
                            }
                          />
                          <span>{profile.name}</span>
                        </span>
                        <span style={{ fontSize: 10, color: 'var(--k-text-muted)' }}>
                          {profile.command}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Per-Task Agent Launch Options Bar */}
          {activeSpec && (
            <div className="knotty-agent-options-bar is-wide" data-testid="agent-options-bar">
              {activeSpec.models.length > 0 && (
                <label
                  className={`knotty-opt-select-wrap ${currentOptions.model ? 'is-active' : ''}`}
                  title={t(lang, 'Select model', '选择任务模型')}
                >
                  <Cpu size={10} />
                  <select
                    className="knotty-opt-select"
                    value={currentOptions.model ?? ''}
                    onChange={(e) => handleModelChange(e.target.value)}
                    aria-label={t(lang, 'Model', '模型')}
                  >
                    <option value="">
                      {t(lang, 'Default', '默认')} (
                      {activeSpec.models.find((m) => m.value === activeSpec.defaultModel)?.label ??
                        activeSpec.defaultModel ??
                        t(lang, 'Auto', '自动')}
                      )
                    </option>
                    {activeSpec.models.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {availableEfforts.length > 0 ? (
                <label
                  className={`knotty-opt-select-wrap is-effort ${currentOptions.effort ? 'is-active' : ''}`}
                  title={t(lang, 'Select reasoning effort', '选择推理思考等级')}
                >
                  <Brain size={10} />
                  <select
                    className="knotty-opt-select"
                    value={currentOptions.effort ?? ''}
                    onChange={(e) =>
                      updateOptions((prev) => ({ ...prev, effort: e.target.value || null }))
                    }
                    aria-label={t(lang, 'Reasoning Effort', '思考等级')}
                  >
                    <option value="">
                      {t(lang, 'Effort: Default', '思考: 默认')} (
                      {availableEfforts.find((e) => e.value === activeSpec.defaultEffort)?.label ??
                        t(lang, 'Model Default', '模型默认')}
                      )
                    </option>
                    {availableEfforts.map((eff) => (
                      <option key={eff.value} value={eff.value}>
                        {eff.label}
                        {eff.badge ? ` [${eff.badge}]` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              ) : isFixedEffort ? (
                <span
                  className="knotty-opt-select-wrap is-fixed"
                  title={t(
                    lang,
                    'This model uses a fixed reasoning effort level',
                    '当前模型使用固定思考等级，无需手动调整',
                  )}
                  aria-disabled="true"
                >
                  <Brain size={10} />
                  <span>{t(lang, 'Effort: Fixed', '思考: 固定')}</span>
                </span>
              ) : null}

              {activeSpec.modes.length > 0 && (
                <label
                  className={`knotty-opt-select-wrap ${
                    currentOptions.permissionMode === 'turbo' ? 'is-turbo' : 'is-mode'
                  } ${currentOptions.permissionMode ? 'is-active' : ''}`}
                  title={t(lang, 'Select permission & execution mode', '选择权限与执行模式')}
                >
                  <Zap size={10} />
                  <select
                    className="knotty-opt-select"
                    value={currentOptions.permissionMode ?? ''}
                    onChange={(e) =>
                      updateOptions((prev) => ({
                        ...prev,
                        permissionMode: e.target.value || null,
                      }))
                    }
                    aria-label={t(lang, 'Execution Mode', '执行模式')}
                  >
                    <option value="">
                      {t(lang, 'Mode: Default', '模式: 默认')}
                      {activeSpec.defaultMode
                        ? ` (${
                            activeSpec.modes.find((m) => m.value === activeSpec.defaultMode)
                              ?.label ?? activeSpec.defaultMode
                          })`
                        : ''}
                    </option>
                    {activeSpec.modes.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                        {m.badge ? ` [${m.badge}]` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {activeSpec.workflows.length > 0 && (
                <label
                  className={`knotty-opt-select-wrap is-workflow ${currentOptions.workflow ? 'is-active' : ''}`}
                  title={t(lang, 'Select slash workflow prefix', '选择工作流前缀')}
                >
                  <Sparkles size={10} />
                  <select
                    className="knotty-opt-select"
                    value={currentOptions.workflow ?? ''}
                    onChange={(e) =>
                      updateOptions((prev) => ({ ...prev, workflow: e.target.value || null }))
                    }
                    aria-label={t(lang, 'Workflow', '功能工作流')}
                  >
                    <option value="">{t(lang, 'Standard', '普通')}</option>
                    {activeSpec.workflows.map((wf) => (
                      <option key={wf.value} value={wf.value}>
                        {wf.label}
                        {wf.description ? ` · ${wf.description}` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {activeSpec.toggles.map((toggle) => {
                const active = Boolean(currentOptions.extraFlags?.includes(toggle.value));
                return (
                  <button
                    key={toggle.value}
                    type="button"
                    className={`knotty-opt-toggle ${active ? 'active' : ''}`}
                    onClick={() => handleToggleFlag(toggle.value)}
                    title={toggle.description ?? toggle.label}
                  >
                    {toggle.value === '--search' ? (
                      <Globe size={9.5} />
                    ) : toggle.value === '--sandbox' ? (
                      <Shield size={9.5} />
                    ) : (
                      <GitBranch size={9.5} />
                    )}
                    <span>{getExtraFlagShortLabel(toggle.value, lang, toggle.label)}</span>
                  </button>
                );
              })}

              {normalizeOptionsOrNull(currentOptions) && (
                <button
                  type="button"
                  className="knotty-opt-reset"
                  onClick={handleResetOptions}
                  title={t(lang, 'Reset options to defaults', '重置参数为默认')}
                  aria-label={t(lang, 'Reset options', '重置参数')}
                >
                  <X size={10} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Footer Actions: Tie Only & Tie & Dispatch (⌘↵) */}
      <footer className="knotty-create-modal-footer">
        <span className="knotty-create-footer-hint" title={workingDir || ''}>
          {resolvedFallbackLabel
            ? t(
                lang,
                `Target: ${resolvedFallbackLabel}${workingDir ? ` · ${dirLabel}` : ''}`,
                `派发目标：${resolvedFallbackLabel}${workingDir ? ` · ${dirLabel}` : ''}`,
              )
            : workingDir
              ? t(lang, `Directory: ${dirLabel}`, `目录：${dirLabel}`)
              : t(lang, 'Tie a knot now; dispatch anytime later', '仅打结记录，可稍后随时派发')}
        </span>

        <div className="knotty-create-footer-actions">
          <button
            type="button"
            className="knotty-create-secondary-btn"
            disabled={!title.trim() || submitting}
            onClick={() => void handleSubmit(false)}
            title={t(lang, 'Create pending knot (Enter)', '创建待办任务并打活结 (Enter)')}
            data-testid="create-submit-tie-btn"
          >
            <Plus size={12} />
            <span>{t(lang, 'Tie Only', '仅打结')}</span>
          </button>

          <button
            type="button"
            className="knotty-create-primary-btn"
            disabled={!title.trim() || submitting}
            onClick={() => void handleSubmit(true)}
            title={t(
              lang,
              'Create task and dispatch immediately to agent (⌘↵)',
              '创建任务并立即派发给 Agent 执行 (⌘↵)',
            )}
            data-testid="create-submit-dispatch-btn"
          >
            <Send size={11.5} />
            <span>{t(lang, 'Tie & Dispatch', '打结并派发')}</span>
            <span className="knotty-btn-kbd">⌘↵</span>
          </button>
        </div>
      </footer>
    </div>
  );

  if (presentation === 'window') {
    return <div className="knotty-create-window-shell">{composerCard}</div>;
  }

  return (
    <div
      className="knotty-modal-backdrop"
      data-knotty-interactive="true"
      onClick={onClose}
    >
      {composerCard}
    </div>
  );
};
