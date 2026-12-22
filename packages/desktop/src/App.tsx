import {
  isAntigravityAgent,
  isAntigravityDesktopMcpTarget,
  type CreateTaskInput,
  type DispatchTaskInput,
  type DockEdge,
  type ImportExternalSessionInput,
  type Task,
} from '@knotty/shared';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CreateTaskModal } from './components/CreateTaskModal';
import { ExpandedPanel, type PanelViewMode } from './components/ExpandedPanel';
import { KnotCord } from './components/KnotCord';
import { TaskDetailWindow } from './components/TaskDetailWindow';
import { useKnottyStore } from './store/useKnottyStore';
import { getKnottyBridge } from './types/bridge';
import {
  computeEffectivePanelOpacity,
  filterTasksByMode,
  parseAppRoute,
  sortTasksForCord,
  type TaskFilterMode,
} from './utils/cord';
import { resolveLanguage, t } from './utils/i18n';
import {
  playDispatchSound,
  playSnipSound,
  playTieSound,
  playUntieSound,
} from './utils/sound';
import {
  addOpenTaskId,
  reconcileOpenTaskIds,
  removeOpenTaskId,
  shouldAutoCloseTaskWindow,
} from './utils/taskWindows';

export const App: React.FC = () => {
  const bridge = getKnottyBridge();
  const isElectron = Boolean(bridge);
  const route = useMemo(
    () => parseAppRoute(typeof window !== 'undefined' ? window.location.search : ''),
    [],
  );
  const surface = route.surface;
  const isCordOnlySurface = surface === 'cord';
  const isWorkspaceOnlySurface = surface === 'workspace';
  const isCreateOnlySurface = surface === 'create';
  const isTaskOnlySurface = surface === 'task';
  const isCombinedPreview = surface === 'combined';
  const standaloneTaskId = route.taskId;

  const {
    snapshot,
    logsByTaskId,
    connectionMode,
    mcpConfigs,
    agentCapabilities,
    tmuxAvailable,
    tmuxSessionName,
    externalSessions,
    isLoadingExternalSessions,
    lastError,
    clearError,
    updateSettings,
    createTask,
    updateTask,
    toggleTaskCompleted,
    unbindTaskSession,
    deleteTask,
    clearCompleted,
    dispatchTask,
    pauseTask,
    resumeTask,
    cancelTask,
    steerTask,
    focusTask,
    getTaskScreen,
    loadTaskLogs,
    createWorkspace,
    updateWorkspace,
    deleteWorkspace,
    createAgentProfile,
    deleteAgentProfile,
    sendAgentCommand,
    listExternalSessions,
    importExternalSession,
  } = useKnottyStore();

  const [isWorkspaceOpen, setIsWorkspaceOpen] = useState(!route.collapsed);
  const [isWorkspacePinned, setIsWorkspacePinned] = useState(false);
  const [isTaskWindowPinned, setIsTaskWindowPinned] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(route.createOpen);
  const [createFocusToken, setCreateFocusToken] = useState(0);
  const [filterMode, setFilterMode] = useState<TaskFilterMode>('all');
  const [viewMode, setViewMode] = useState<PanelViewMode>(route.viewMode ?? 'tasks');
  const [opacityPopoverOpen, setOpacityPopoverOpen] = useState(Boolean(route.opacityOpen));

  // Live registry of tasks that currently have an independent window open
  const [openTaskIds, setOpenTaskIds] = useState<string[]>(() => {
    if (!isElectron && isCombinedPreview) {
      if (route.initialTaskId) return [route.initialTaskId];
      if (route.consoleOpen) return ['demo-task-3'];
    }
    return [];
  });
  const [previewPinnedTaskIds, setPreviewPinnedTaskIds] = useState<Record<string, boolean>>({});

  const [cordHeight, setCordHeight] = useState<number>(480);
  const [recentlyTiedTaskId, setRecentlyTiedTaskId] = useState<string | null>(null);
  const [swayDirection, setSwayDirection] = useState<'none' | 'left' | 'right'>('none');
  const [toast, setToast] = useState<string | null>(null);
  const [showWallpaper, setShowWallpaper] = useState(true);

  const isDraggingRef = useRef(false);
  const lastIgnoreMouseRef = useRef<boolean | null>(null);
  const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const swayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hadObservedStandaloneTaskRef = useRef(false);

  // Apply URL preview overrides once for standalone visual inspection outside Electron
  useEffect(() => {
    if (isElectron) return;
    const patch: Record<string, unknown> = {};
    if (typeof route.cordOpacity === 'number' && !Number.isNaN(route.cordOpacity)) {
      patch.cordOpacity = route.cordOpacity;
    }
    if (typeof route.panelOpacity === 'number' && !Number.isNaN(route.panelOpacity)) {
      patch.panelOpacity = route.panelOpacity;
    }
    if (route.themeOverride) {
      patch.theme = route.themeOverride;
    }
    if (route.dockOverride) {
      patch.dockEdge = route.dockOverride;
    }
    if (Object.keys(patch).length > 0) {
      updateSettings(patch);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Subscribe to live open-task window list from Electron main process
  useEffect(() => {
    if (!bridge) return;
    void bridge
      .getOpenTaskWindows()
      .then((ids) => setOpenTaskIds(Array.isArray(ids) ? ids : []))
      .catch(() => {});
    return bridge.onOpenTaskWindowsChanged((ids) => {
      setOpenTaskIds(Array.isArray(ids) ? ids : []);
    });
  }, [bridge]);

  // Browser preview: prune open floating task windows if their task is deleted/cleared
  useEffect(() => {
    if (isElectron) return;
    setOpenTaskIds((prev) => {
      const next = reconcileOpenTaskIds(prev, snapshot.tasks);
      return next.length === prev.length ? prev : next;
    });
  }, [isElectron, snapshot.tasks]);

  // Sync initial pin state when running inside the detached Electron Task Hub window
  useEffect(() => {
    if (!bridge || !isWorkspaceOnlySurface) return;
    void bridge
      .getWorkspacePinned()
      .then((pinned) => setIsWorkspacePinned(Boolean(pinned)))
      .catch(() => {});
  }, [bridge, isWorkspaceOnlySurface]);

  // Sync initial pin state when running inside a per-task Electron window (?view=task&taskId=...)
  useEffect(() => {
    if (!bridge || !isTaskOnlySurface || !standaloneTaskId) return;
    void bridge
      .getTaskWindowPinned(standaloneTaskId)
      .then((pinned) => setIsTaskWindowPinned(Boolean(pinned)))
      .catch(() => {});
  }, [bridge, isTaskOnlySurface, standaloneTaskId]);

  const language = resolveLanguage(snapshot.settings.language);
  const languageRef = useRef(language);
  languageRef.current = language;

  // Sync HTML lang attribute, window title, and Electron main process tray/window localization
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = language;
      if (isCreateOnlySurface) {
        document.title = t(language, 'New Task — Knotty', '新建结绳任务 — Knotty');
      } else if (isWorkspaceOnlySurface) {
        document.title = t(language, 'Knotty Task Hub', 'Knotty 任务中心');
      } else if (isCordOnlySurface || isCombinedPreview) {
        document.title = t(language, 'Knotty', 'Knotty — 结绳记事');
      }
    }
    bridge?.setLanguage(language);
  }, [bridge, isCombinedPreview, isCordOnlySurface, isCreateOnlySurface, isWorkspaceOnlySurface, language]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2400);
  }, []);

  useEffect(() => {
    if (lastError) {
      showToast(t(languageRef.current, `Notice: ${lastError}`, `提示: ${lastError}`));
      clearError();
    }
  }, [lastError, clearError, showToast]);

  const triggerSway = useCallback((dir: 'left' | 'right' = 'right') => {
    setSwayDirection(dir);
    if (swayTimerRef.current) clearTimeout(swayTimerRef.current);
    swayTimerRef.current = setTimeout(() => setSwayDirection('none'), 360);
  }, []);

  // Open or focus a task's dedicated independent window
  const handleOpenTaskWindow = useCallback(
    async (taskId: string) => {
      const cleanId = taskId.trim();
      if (!cleanId) return;
      if (bridge) {
        await bridge.openTaskWindow(cleanId);
        return;
      }
      setOpenTaskIds((prev) => addOpenTaskId(prev, cleanId));
    },
    [bridge],
  );

  const handleCloseTaskWindow = useCallback(
    (taskId: string) => {
      const cleanId = taskId.trim();
      if (!cleanId) return;
      if (bridge) {
        void bridge.closeTaskWindow(cleanId);
        return;
      }
      if (isTaskOnlySurface) {
        window.close();
        return;
      }
      setOpenTaskIds((prev) => removeOpenTaskId(prev, cleanId));
    },
    [bridge, isTaskOnlySurface],
  );

  const handleCloseAllTaskWindows = useCallback(() => {
    if (bridge) {
      void bridge.closeAllTaskWindows();
      return;
    }
    setOpenTaskIds([]);
  }, [bridge]);

  // Auto-close a standalone per-task window when its task is deleted from daemon state
  const standaloneTask = useMemo(
    () =>
      isTaskOnlySurface && standaloneTaskId
        ? snapshot.tasks.find((t) => t.id === standaloneTaskId)
        : undefined,
    [isTaskOnlySurface, standaloneTaskId, snapshot.tasks],
  );

  useEffect(() => {
    if (!isTaskOnlySurface || !standaloneTaskId) return;
    if (standaloneTask) {
      hadObservedStandaloneTaskRef.current = true;
      return;
    }
    if (
      shouldAutoCloseTaskWindow(
        standaloneTaskId,
        hadObservedStandaloneTaskRef.current,
        snapshot.tasks,
      )
    ) {
      handleCloseTaskWindow(standaloneTaskId);
    }
  }, [
    isTaskOnlySurface,
    standaloneTaskId,
    standaloneTask,
    snapshot.tasks,
    handleCloseTaskWindow,
  ]);

  // Hit-tested Electron dynamic click-through ONLY on the transparent floating cord window
  const syncIgnoreMouseEvents = useCallback(
    (ignore: boolean) => {
      if (!bridge || !isCordOnlySurface) return;
      if (lastIgnoreMouseRef.current === ignore) return;
      lastIgnoreMouseRef.current = ignore;
      bridge.setIgnoreMouseEvents(ignore);
    },
    [bridge, isCordOnlySurface],
  );

  const recheckPointerHit = useCallback(() => {
    if (!bridge || !isCordOnlySurface) return;
    if (isDraggingRef.current) {
      syncIgnoreMouseEvents(false);
      return;
    }
    const pos = lastPointerPosRef.current;
    if (!pos) {
      syncIgnoreMouseEvents(true);
      return;
    }
    const el = document.elementFromPoint(pos.x, pos.y);
    const isInteractive = Boolean(el?.closest?.('[data-knotty-interactive="true"]'));
    syncIgnoreMouseEvents(!isInteractive);
  }, [bridge, isCordOnlySurface, syncIgnoreMouseEvents]);

  useEffect(() => {
    if (!bridge || !isCordOnlySurface) return;

    const handleMouseMove = (e: MouseEvent) => {
      lastPointerPosRef.current = { x: e.clientX, y: e.clientY };
      if (isDraggingRef.current) {
        syncIgnoreMouseEvents(false);
        return;
      }
      const target = e.target as Element | null;
      const isInteractive = Boolean(target?.closest?.('[data-knotty-interactive="true"]'));
      syncIgnoreMouseEvents(!isInteractive);
    };

    const handleDocLeave = () => {
      lastPointerPosRef.current = null;
      if (!isDraggingRef.current) {
        syncIgnoreMouseEvents(true);
      }
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    document.documentElement.addEventListener('mouseleave', handleDocLeave);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      document.documentElement.removeEventListener('mouseleave', handleDocLeave);
    };
  }, [bridge, isCordOnlySurface, syncIgnoreMouseEvents]);

  // Open standalone New Task composer (independent window in Electron, modal in browser)
  const handleOpenCreateTask = useCallback(() => {
    if (bridge) {
      void bridge.openCreateWindow();
      return;
    }
    setOpacityPopoverOpen(false);
    setCreateFocusToken((n) => n + 1);
    setCreateModalOpen(true);
  }, [bridge]);

  // Listen for Electron tray, shortcut, and cross-window IPC actions
  useEffect(() => {
    if (!bridge) return;
    return bridge.onMainAction((action) => {
      switch (action.type) {
        case 'toggle-panel':
          if (isCombinedPreview) {
            setIsWorkspaceOpen((prev) => !prev);
          }
          triggerSway('left');
          break;
        case 'focus-new-task':
          if (isCreateOnlySurface) {
            setCreateFocusToken((n) => n + 1);
          } else {
            setCreateModalOpen(true);
            setCreateFocusToken((n) => n + 1);
          }
          break;
        case 'select-task':
          if (action.taskId) {
            void handleOpenTaskWindow(action.taskId);
          }
          break;
        case 'set-view-mode':
          if (action.viewMode) {
            setViewMode(action.viewMode);
          }
          break;
        case 'workspace-pinned-changed':
          setIsWorkspacePinned(Boolean(action.pinned));
          break;
        case 'task-pinned-changed':
          if (isTaskOnlySurface && action.taskId === standaloneTaskId) {
            setIsTaskWindowPinned(Boolean(action.pinned));
          }
          break;
        case 'set-cord-opacity':
          updateSettings({ cordOpacity: action.value }, true);
          showToast(
            t(
              languageRef.current,
              `Cord opacity set to ${Math.round(action.value * 100)}%`,
              `绳结透明度已设为 ${Math.round(action.value * 100)}%`,
            ),
          );
          break;
        case 'set-dock-edge':
          updateSettings(
            {
              dockEdge: action.dockEdge,
              ...(typeof action.cordY === 'number' ? { cordY: action.cordY } : {}),
            },
            true,
          );
          break;
        case 'copied-mcp-config':
          showToast(
            t(
              languageRef.current,
              'Copied Knotty MCP config to clipboard',
              '已复制 Knotty MCP 配置到剪贴板',
            ),
          );
          break;
      }
    });
  }, [
    bridge,
    isCombinedPreview,
    isCreateOnlySurface,
    isTaskOnlySurface,
    standaloneTaskId,
    handleOpenTaskWindow,
    updateSettings,
    showToast,
    triggerSway,
  ]);

  // Keyboard shortcuts: Cmd/Ctrl+N & Cmd/Ctrl+Shift+K open New Task Composer; Esc unwinds overlays
  useEffect(() => {
    if (isCreateOnlySurface) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && ((e.shiftKey && key === 'k') || (!e.shiftKey && key === 'n'))) {
        e.preventDefault();
        handleOpenCreateTask();
        return;
      }

      if (e.key === 'Escape' && !createModalOpen && !isTaskOnlySurface) {
        const activeTag = (document.activeElement?.tagName ?? '').toLowerCase();
        if (activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select') {
          return;
        }
        if (opacityPopoverOpen) {
          e.preventDefault();
          setOpacityPopoverOpen(false);
        } else if (viewMode !== 'tasks') {
          e.preventDefault();
          setViewMode('tasks');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isCreateOnlySurface,
    isTaskOnlySurface,
    createModalOpen,
    opacityPopoverOpen,
    viewMode,
    handleOpenCreateTask,
  ]);

  // Toggle compact Task Hub window from cord shaft / pin click
  const handleToggleWorkspaceFromCord = useCallback(() => {
    triggerSway('left');
    if (bridge) {
      void bridge.toggleWorkspaceWindow();
      return;
    }
    setIsWorkspaceOpen((prev) => !prev);
  }, [bridge, triggerSway]);

  // Clicking ANY knot on the cord or "打开窗口" in hover bubble directly opens that task's independent window!
  const handleSelectTaskFromCord = useCallback(
    (task: Task) => {
      triggerSway('right');
      void handleOpenTaskWindow(task.id);
    },
    [handleOpenTaskWindow, triggerSway],
  );

  const handleCloseWorkspace = useCallback(() => {
    setOpacityPopoverOpen(false);
    if (bridge && isWorkspaceOnlySurface) {
      void bridge.closeWorkspaceWindow();
      return;
    }
    setIsWorkspaceOpen(false);
    triggerSway('left');
  }, [bridge, isWorkspaceOnlySurface, triggerSway]);

  const handleToggleWorkspacePin = useCallback(() => {
    const nextPinned = !isWorkspacePinned;
    if (bridge && isWorkspaceOnlySurface) {
      void bridge.setWorkspacePinned(nextPinned).then((applied) => {
        setIsWorkspacePinned(applied);
        showToast(
          applied
            ? t(languageRef.current, 'Pinned Task Hub on top', '已置顶任务中心窗口')
            : t(languageRef.current, 'Unpinned Task Hub', '已取消任务中心置顶'),
        );
      });
      return;
    }
    setIsWorkspacePinned(nextPinned);
    showToast(
      nextPinned
        ? t(languageRef.current, 'Pinned Task Hub on top', '已开启任务中心置顶')
        : t(languageRef.current, 'Unpinned Task Hub', '已取消任务中心置顶'),
    );
  }, [bridge, isWorkspaceOnlySurface, isWorkspacePinned, showToast]);

  const handleToggleStandaloneTaskPin = useCallback(() => {
    if (!standaloneTaskId) return;
    const nextPinned = !isTaskWindowPinned;
    if (bridge) {
      void bridge.setTaskWindowPinned(standaloneTaskId, nextPinned).then((applied) => {
        setIsTaskWindowPinned(applied);
        showToast(
          applied
            ? t(languageRef.current, 'Pinned task window on top', '已置顶此任务窗口')
            : t(languageRef.current, 'Unpinned task window', '已取消此任务窗口置顶'),
        );
      });
      return;
    }
    setIsTaskWindowPinned(nextPinned);
    showToast(
      nextPinned
        ? t(languageRef.current, 'Pinned task window on top', '已置顶此任务窗口')
        : t(languageRef.current, 'Unpinned task window', '已取消此任务窗口置顶'),
    );
  }, [bridge, standaloneTaskId, isTaskWindowPinned, showToast]);

  // Draggable Top Pin + Magnetic Edge Snapping (on the minimal braided cord)
  const handlePinDragStart = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.screenX;
      const startY = e.screenY;
      let moved = false;
      isDraggingRef.current = true;
      syncIgnoreMouseEvents(false);

      if (bridge && isCordOnlySurface) {
        void bridge.startDrag(startX, startY);
      }

      const onMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.screenX - startX;
        const dy = moveEvent.screenY - startY;
        if (Math.hypot(dx, dy) > 4) {
          moved = true;
          setSwayDirection(dx > 0 ? 'right' : 'left');
        }
        if (bridge && isCordOnlySurface) {
          bridge.moveDrag(moveEvent.screenX, moveEvent.screenY);
        }
      };

      const onUp = (upEvent: PointerEvent) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        isDraggingRef.current = false;
        lastPointerPosRef.current = { x: upEvent.clientX, y: upEvent.clientY };
        setSwayDirection('none');

        if (!moved) {
          handleToggleWorkspaceFromCord();
          requestAnimationFrame(() => recheckPointerHit());
          return;
        }

        if (bridge && isCordOnlySurface) {
          void bridge.endDrag().then((res) => {
            updateSettings(
              { dockEdge: res.dockEdge, cordY: res.cordY, cordX: res.cordX },
              true,
            );
            showToast(
              res.dockEdge === 'left'
                ? t(languageRef.current, 'Docked to left edge', '已吸附至屏幕左侧')
                : t(languageRef.current, 'Docked to right edge', '已吸附至屏幕右侧'),
            );
            requestAnimationFrame(() => recheckPointerHit());
          });
        } else {
          const snapped: DockEdge =
            upEvent.clientX < window.innerWidth / 2 ? 'left' : 'right';
          updateSettings({ dockEdge: snapped }, true);
          showToast(
            snapped === 'left'
              ? t(languageRef.current, 'Docked to left edge', '已吸附至左侧边缘')
              : t(languageRef.current, 'Docked to right edge', '已吸附至右侧边缘'),
          );
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [
      bridge,
      isCordOnlySurface,
      handleToggleWorkspaceFromCord,
      updateSettings,
      showToast,
      syncIgnoreMouseEvents,
      recheckPointerHit,
    ],
  );

  const handleDockEdgeChange = useCallback(
    (dockEdge: DockEdge) => {
      if (bridge) {
        void bridge.setDockEdge(dockEdge, snapshot.settings.cordY).then((res) => {
          updateSettings({ dockEdge: res.dockEdge, cordY: res.cordY }, true);
        });
      } else {
        updateSettings({ dockEdge }, true);
      }
      triggerSway(dockEdge === 'left' ? 'left' : 'right');
    },
    [bridge, snapshot.settings.cordY, updateSettings, triggerSway],
  );

  const handleToggleTask = useCallback(
    (task: Task) => {
      const willComplete = task.status !== 'completed';
      if (willComplete) {
        playTieSound(snapshot.settings.soundEnabled);
        setRecentlyTiedTaskId(task.id);
        setTimeout(() => {
          setRecentlyTiedTaskId((prev) => (prev === task.id ? null : prev));
        }, 420);
      } else {
        playUntieSound(snapshot.settings.soundEnabled);
      }
      triggerSway(willComplete ? 'right' : 'left');
      void toggleTaskCompleted(task);
    },
    [snapshot.settings.soundEnabled, toggleTaskCompleted, triggerSway],
  );

  // Creates a task with tactile feedback (caller closes composer & opens the task's independent window)
  const handleCreateTask = useCallback(
    async (input: CreateTaskInput & { autoDispatch?: boolean }): Promise<Task | null> => {
      const created = await createTask(input);
      if (created) {
        if (input.autoDispatch) {
          playDispatchSound(snapshot.settings.soundEnabled);
        } else {
          playTieSound(snapshot.settings.soundEnabled);
        }
        triggerSway('right');
      }
      return created;
    },
    [createTask, snapshot.settings.soundEnabled, triggerSway],
  );

  // Used by inline quick-dispatchers (like AgentMcpDrawer) that create + pop open the task window
  const handleCreateAndOpenTask = useCallback(
    async (input: CreateTaskInput & { autoDispatch?: boolean }): Promise<Task | null> => {
      const created = await handleCreateTask(input);
      if (created) {
        await handleOpenTaskWindow(created.id);
      }
      return created;
    },
    [handleCreateTask, handleOpenTaskWindow],
  );

  const handleDispatchTask = useCallback(
    async (taskId: string, options?: DispatchTaskInput) => {
      playDispatchSound(snapshot.settings.soundEnabled);
      triggerSway('right');
      await dispatchTask(taskId, options);
      if (!isTaskOnlySurface) {
        await handleOpenTaskWindow(taskId);
      }
    },
    [dispatchTask, handleOpenTaskWindow, isTaskOnlySurface, snapshot.settings.soundEnabled, triggerSway],
  );

  const handleUnbindTaskSession = useCallback(
    async (taskId: string) => {
      await unbindTaskSession(taskId);
      showToast(
        t(languageRef.current, 'Unbound remembered session for this task', '已解绑该任务的记忆会话'),
      );
    },
    [unbindTaskSession, showToast],
  );

  const handleClearCompleted = useCallback(async () => {
    playSnipSound(snapshot.settings.soundEnabled);
    triggerSway('left');
    await clearCompleted();
    showToast(t(languageRef.current, 'Cleared completed knots', '已剪断并清理已完成绳结'));
  }, [clearCompleted, snapshot.settings.soundEnabled, showToast, triggerSway]);

  const handleFocusTask = useCallback(
    async (task: Task) => {
      const latestRun = snapshot.runs.find((r) => r.taskId === task.id);
      const isAgyMcp =
        task.agentTarget.kind === 'mcp' &&
        (isAntigravityDesktopMcpTarget(task.agentTarget) ||
          snapshot.connectedAgents.some(
            (a) =>
              task.agentTarget.kind === 'mcp' &&
              a.id === task.agentTarget.agentId &&
              isAntigravityAgent(a),
          ) ||
          task.agentTarget.agentId.toLowerCase().includes('antigravity'));

      if (latestRun?.tmuxWindowId || isAgyMcp) {
        const res = await focusTask(task.id);
        if (res) {
          showToast(
            res.message ||
              t(languageRef.current, 'Focused corresponding agent window', '已切入对应的 Agent 窗口'),
          );
        }
        return;
      }

      const taskLogs = logsByTaskId[task.id] ?? [];
      if (!isTaskOnlySurface) {
        await handleOpenTaskWindow(task.id);
        if (taskLogs.length > 0) {
          showToast(
            t(languageRef.current, 'Opened independent task console window', '已打开该任务的独立日志窗口'),
          );
        }
        return;
      }
      if (task.status === 'completed') {
        showToast(
          t(
            languageRef.current,
            'Task is completed — no active agent window attached',
            '该任务已完成，暂无打开的 Agent 窗口',
          ),
        );
      } else {
        showToast(
          t(
            languageRef.current,
            'Task not started yet — click "Dispatch" to launch in tmux',
            '该任务尚未启动，点击「派发」即可在 tmux 子窗口运行',
          ),
        );
      }
    },
    [
      focusTask,
      handleOpenTaskWindow,
      isTaskOnlySurface,
      logsByTaskId,
      showToast,
      snapshot.connectedAgents,
      snapshot.runs,
    ],
  );

  const handleImportExternalSession = useCallback(
    async (input: ImportExternalSessionInput): Promise<Task | null> => {
      const created = await importExternalSession(input);
      if (created) {
        if (input.autoDispatch) {
          playDispatchSound(snapshot.settings.soundEnabled);
        } else {
          playTieSound(snapshot.settings.soundEnabled);
        }
        triggerSway('right');
      }
      return created;
    },
    [importExternalSession, snapshot.settings.soundEnabled, triggerSway],
  );

  const handleLocateImportedTask = useCallback(
    (taskId: string) => {
      setViewMode('tasks');
      setFilterMode('all');
      void handleOpenTaskWindow(taskId);
    },
    [handleOpenTaskWindow],
  );

  // Dynamically grow / shrink ONLY the minimal Electron cord window height as knots accumulate
  useEffect(() => {
    if (!bridge || !isCordOnlySurface) return;
    const desiredHeight = Math.ceil(Math.max(cordHeight + 40, 260));
    bridge.setWindowHeight(desiredHeight);
  }, [bridge, isCordOnlySurface, cordHeight]);

  const sortedTasks = useMemo(
    () => sortTasksForCord(snapshot.tasks, snapshot.settings.knotLayout),
    [snapshot.tasks, snapshot.settings.knotLayout],
  );

  const visibleTasks = useMemo(
    () => filterTasksByMode(sortedTasks, filterMode),
    [sortedTasks, filterMode],
  );

  const completedCount = useMemo(
    () => snapshot.tasks.filter((t) => t.status === 'completed').length,
    [snapshot.tasks],
  );

  const resolvedTheme =
    snapshot.settings.theme === 'system'
      ? typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : snapshot.settings.theme;

  const isDockLeft = snapshot.settings.dockEdge === 'left';
  const effectivePanelOpacity = computeEffectivePanelOpacity(snapshot.settings);

  // Surface 1: Standalone New Task Composer Window (?view=create)
  if (isCreateOnlySurface) {
    return (
      <div className="knotty-detached-root" data-theme={resolvedTheme}>
        <CreateTaskModal
          presentation="window"
          focusToken={createFocusToken}
          workspaces={snapshot.workspaces}
          agentProfiles={snapshot.agentProfiles}
          connectedAgents={snapshot.connectedAgents}
          agentCapabilities={agentCapabilities}
          defaultWorkingDir={snapshot.settings.defaultWorkingDir}
          executionMode={snapshot.settings.executionMode}
          tmuxAvailable={tmuxAvailable}
          panelOpacity={effectivePanelOpacity}
          language={language}
          onCreateTask={handleCreateTask}
          onOpenTaskWindow={handleOpenTaskWindow}
          onClose={async () => {
            if (bridge) {
              await bridge.closeCreateWindow();
            } else {
              window.close();
            }
          }}
          onToast={showToast}
        />
        {toast && (
          <div className="knotty-toast" role="status">
            {toast}
          </div>
        )}
      </div>
    );
  }

  // Surface 2: Per-Task Standalone Independent Window (?view=task&taskId=<id>)
  if (isTaskOnlySurface) {
    const taskId = standaloneTaskId ?? '';
    const latestRun = snapshot.runs.find((r) => r.taskId === taskId);
    const taskLogs = logsByTaskId[taskId] ?? [];

    return (
      <div className="knotty-detached-root" data-theme={resolvedTheme}>
        <TaskDetailWindow
          taskId={taskId}
          task={standaloneTask}
          latestRun={latestRun}
          agentProfiles={snapshot.agentProfiles}
          connectedAgents={snapshot.connectedAgents}
          agentCapabilities={agentCapabilities}
          workspaces={snapshot.workspaces}
          logs={taskLogs}
          panelOpacity={effectivePanelOpacity}
          isPinned={isTaskWindowPinned}
          language={language}
          presentation="window"
          onTogglePin={handleToggleStandaloneTaskPin}
          onClose={() => handleCloseTaskWindow(taskId)}
          onToggleComplete={handleToggleTask}
          onUpdateTask={updateTask}
          onUnbindSession={handleUnbindTaskSession}
          onDeleteTask={deleteTask}
          onDispatch={handleDispatchTask}
          onPause={pauseTask}
          onResume={resumeTask}
          onCancel={cancelTask}
          onSteer={steerTask}
          onFocusTask={handleFocusTask}
          onLoadTaskLogs={loadTaskLogs}
          onFetchTaskScreen={getTaskScreen}
          onToast={showToast}
        />
        {toast && (
          <div className="knotty-toast" role="status">
            {toast}
          </div>
        )}
      </div>
    );
  }

  // Surface 3: Compact Task Hub Window (?view=workspace)
  if (isWorkspaceOnlySurface) {
    return (
      <div className="knotty-detached-root" data-theme={resolvedTheme}>
        <ExpandedPanel
          visibleTasks={visibleTasks}
          allTasks={snapshot.tasks}
          allTasksCount={snapshot.tasks.length}
          completedCount={completedCount}
          settings={snapshot.settings}
          workspaces={snapshot.workspaces}
          agentProfiles={snapshot.agentProfiles}
          connectedAgents={snapshot.connectedAgents}
          runs={snapshot.runs}
          commands={snapshot.commands}
          mcpConfigs={mcpConfigs}
          agentCapabilities={agentCapabilities}
          tmuxAvailable={tmuxAvailable}
          tmuxSessionName={tmuxSessionName}
          externalSessions={externalSessions}
          isLoadingExternalSessions={isLoadingExternalSessions}
          connectionMode={connectionMode}
          filterMode={filterMode}
          viewMode={viewMode}
          opacityPopoverOpen={opacityPopoverOpen}
          openTaskIds={openTaskIds}
          isDetachedWindow
          isPinned={isWorkspacePinned}
          onTogglePin={handleToggleWorkspacePin}
          onOpenCreateTask={handleOpenCreateTask}
          onOpenTaskWindow={(id) => void handleOpenTaskWindow(id)}
          onCloseAllTaskWindows={handleCloseAllTaskWindows}
          onFilterModeChange={setFilterMode}
          onViewModeChange={setViewMode}
          onToggleOpacityPopover={() => setOpacityPopoverOpen((prev) => !prev)}
          onCloseOpacityPopover={() => setOpacityPopoverOpen(false)}
          onCollapse={handleCloseWorkspace}
          onUpdateSettings={updateSettings}
          onDockEdgeChange={handleDockEdgeChange}
          onCreateTask={handleCreateAndOpenTask}
          onToggleComplete={handleToggleTask}
          onUpdateTask={updateTask}
          onClearCompleted={handleClearCompleted}
          onPauseTask={pauseTask}
          onResumeTask={resumeTask}
          onCancelTask={cancelTask}
          onSteerTask={steerTask}
          onFocusTask={handleFocusTask}
          onCreateWorkspace={createWorkspace}
          onUpdateWorkspace={updateWorkspace}
          onDeleteWorkspace={deleteWorkspace}
          onCreateAgentProfile={createAgentProfile}
          onDeleteAgentProfile={deleteAgentProfile}
          onSendAgentCommand={sendAgentCommand}
          onRefreshExternalSessions={listExternalSessions}
          onImportExternalSession={handleImportExternalSession}
          onLocateImportedTask={handleLocateImportedTask}
          onToast={showToast}
        />

        {!isElectron && createModalOpen && (
          <CreateTaskModal
            presentation="modal"
            focusToken={createFocusToken}
            workspaces={snapshot.workspaces}
            agentProfiles={snapshot.agentProfiles}
            connectedAgents={snapshot.connectedAgents}
            agentCapabilities={agentCapabilities}
            defaultWorkingDir={snapshot.settings.defaultWorkingDir}
            executionMode={snapshot.settings.executionMode}
            tmuxAvailable={tmuxAvailable}
            panelOpacity={effectivePanelOpacity}
            language={language}
            onCreateTask={handleCreateTask}
            onOpenTaskWindow={handleOpenTaskWindow}
            onClose={() => setCreateModalOpen(false)}
            onToast={showToast}
          />
        )}

        {toast && (
          <div className="knotty-toast" role="status">
            {toast}
          </div>
        )}
      </div>
    );
  }

  // Surface 4: Minimal Floating Transparent Braided Cord Window (?view=cord)
  if (isCordOnlySurface) {
    return (
      <div
        className={`knotty-stage is-cord-only ${isDockLeft ? 'dock-left' : 'dock-right'}`}
        data-theme={resolvedTheme}
      >
        <div className={`knotty-assembly ${isDockLeft ? 'dock-left' : 'dock-right'}`}>
          <KnotCord
            tasks={sortedTasks}
            settings={snapshot.settings}
            agentProfiles={snapshot.agentProfiles}
            connectedAgents={snapshot.connectedAgents}
            runs={snapshot.runs}
            openTaskIds={openTaskIds}
            recentlyTiedTaskId={recentlyTiedTaskId}
            onOpenWorkspace={handleToggleWorkspaceFromCord}
            onOpenCreateTask={handleOpenCreateTask}
            onSelectTask={handleSelectTaskFromCord}
            onToggleTask={handleToggleTask}
            onDispatchTask={(id, opts) => void handleDispatchTask(id, opts)}
            onOpacityChange={(val) => updateSettings({ cordOpacity: val })}
            onPinDragStart={handlePinDragStart}
            onCordHeightChange={setCordHeight}
            swayDirection={swayDirection}
          />
        </div>

        {toast && (
          <div className="knotty-toast" role="status">
            {toast}
          </div>
        )}
      </div>
    );
  }

  // Combined Standalone Browser Preview (renders Floating Cord + Compact Task Hub + Cascaded Per-Task Windows + Create Modal)
  const stageContent = (
    <div
      className={`knotty-stage ${isDockLeft ? 'dock-left' : 'dock-right'} ${!isElectron && !route.hideChrome ? 'preview-offset' : ''}`}
      data-theme={resolvedTheme}
    >
      {/* Cascaded Independent Per-Task Windows in Browser Preview */}
      {openTaskIds.map((taskId, idx) => {
        const task = snapshot.tasks.find((t) => t.id === taskId);
        if (!task) return null;
        const latestRun = snapshot.runs.find((r) => r.taskId === taskId);
        const taskLogs = logsByTaskId[taskId] ?? [];
        const isPinned = Boolean(previewPinnedTaskIds[taskId]);
        const offsetX = 48 + (idx % 6) * 28;
        const offsetY = 56 + (idx % 6) * 28;
        return (
          <div
            key={taskId}
            className="knotty-preview-task-window-frame"
            style={{
              left: isDockLeft ? 'auto' : `${offsetX}px`,
              right: isDockLeft ? `${offsetX}px` : 'auto',
              top: `${offsetY}px`,
              zIndex: isPinned ? 45 + idx : 20 + idx,
            }}
          >
            <TaskDetailWindow
              taskId={taskId}
              task={task}
              latestRun={latestRun}
              agentProfiles={snapshot.agentProfiles}
              connectedAgents={snapshot.connectedAgents}
              agentCapabilities={agentCapabilities}
              workspaces={snapshot.workspaces}
              logs={taskLogs}
              panelOpacity={effectivePanelOpacity}
              isPinned={isPinned}
              language={language}
              presentation="floating"
              onTogglePin={() =>
                setPreviewPinnedTaskIds((prev) => ({
                  ...prev,
                  [taskId]: !prev[taskId],
                }))
              }
              onClose={() => handleCloseTaskWindow(taskId)}
              onToggleComplete={handleToggleTask}
              onUpdateTask={updateTask}
              onUnbindSession={handleUnbindTaskSession}
              onDeleteTask={deleteTask}
              onDispatch={handleDispatchTask}
              onPause={pauseTask}
              onResume={resumeTask}
              onCancel={cancelTask}
              onSteer={steerTask}
              onFocusTask={handleFocusTask}
              onLoadTaskLogs={loadTaskLogs}
              onFetchTaskScreen={getTaskScreen}
              onToast={showToast}
            />
          </div>
        );
      })}

      <div className={`knotty-assembly is-detached-preview ${isDockLeft ? 'dock-left' : 'dock-right'}`}>
        {isWorkspaceOpen && (
          <ExpandedPanel
            visibleTasks={visibleTasks}
            allTasks={snapshot.tasks}
            allTasksCount={snapshot.tasks.length}
            completedCount={completedCount}
            settings={snapshot.settings}
            workspaces={snapshot.workspaces}
            agentProfiles={snapshot.agentProfiles}
            connectedAgents={snapshot.connectedAgents}
            runs={snapshot.runs}
            commands={snapshot.commands}
            mcpConfigs={mcpConfigs}
            agentCapabilities={agentCapabilities}
            tmuxAvailable={tmuxAvailable}
            tmuxSessionName={tmuxSessionName}
            externalSessions={externalSessions}
            isLoadingExternalSessions={isLoadingExternalSessions}
            connectionMode={connectionMode}
            filterMode={filterMode}
            viewMode={viewMode}
            opacityPopoverOpen={opacityPopoverOpen}
            openTaskIds={openTaskIds}
            isPinned={isWorkspacePinned}
            onTogglePin={handleToggleWorkspacePin}
            onOpenCreateTask={handleOpenCreateTask}
            onOpenTaskWindow={(id) => void handleOpenTaskWindow(id)}
            onCloseAllTaskWindows={handleCloseAllTaskWindows}
            onFilterModeChange={setFilterMode}
            onViewModeChange={setViewMode}
            onToggleOpacityPopover={() => setOpacityPopoverOpen((prev) => !prev)}
            onCloseOpacityPopover={() => setOpacityPopoverOpen(false)}
            onCollapse={handleCloseWorkspace}
            onUpdateSettings={updateSettings}
            onDockEdgeChange={handleDockEdgeChange}
            onCreateTask={handleCreateAndOpenTask}
            onToggleComplete={handleToggleTask}
            onUpdateTask={updateTask}
            onClearCompleted={handleClearCompleted}
            onPauseTask={pauseTask}
            onResumeTask={resumeTask}
            onCancelTask={cancelTask}
            onSteerTask={steerTask}
            onFocusTask={handleFocusTask}
            onCreateWorkspace={createWorkspace}
            onUpdateWorkspace={updateWorkspace}
            onDeleteWorkspace={deleteWorkspace}
            onCreateAgentProfile={createAgentProfile}
            onDeleteAgentProfile={deleteAgentProfile}
            onSendAgentCommand={sendAgentCommand}
            onRefreshExternalSessions={listExternalSessions}
            onImportExternalSession={handleImportExternalSession}
            onLocateImportedTask={handleLocateImportedTask}
            onToast={showToast}
          />
        )}

        <KnotCord
          tasks={sortedTasks}
          settings={snapshot.settings}
          agentProfiles={snapshot.agentProfiles}
          connectedAgents={snapshot.connectedAgents}
          runs={snapshot.runs}
          openTaskIds={openTaskIds}
          recentlyTiedTaskId={recentlyTiedTaskId}
          onOpenWorkspace={handleToggleWorkspaceFromCord}
          onOpenCreateTask={handleOpenCreateTask}
          onSelectTask={handleSelectTaskFromCord}
          onToggleTask={handleToggleTask}
          onDispatchTask={(id, opts) => void handleDispatchTask(id, opts)}
          onOpacityChange={(val) => updateSettings({ cordOpacity: val })}
          onPinDragStart={handlePinDragStart}
          onCordHeightChange={setCordHeight}
          swayDirection={swayDirection}
        />
      </div>

      {createModalOpen && (
        <CreateTaskModal
          presentation="modal"
          focusToken={createFocusToken}
          workspaces={snapshot.workspaces}
          agentProfiles={snapshot.agentProfiles}
          connectedAgents={snapshot.connectedAgents}
          agentCapabilities={agentCapabilities}
          defaultWorkingDir={snapshot.settings.defaultWorkingDir}
          executionMode={snapshot.settings.executionMode}
          tmuxAvailable={tmuxAvailable}
          panelOpacity={effectivePanelOpacity}
          language={language}
          onCreateTask={handleCreateTask}
          onOpenTaskWindow={handleOpenTaskWindow}
          onClose={() => setCreateModalOpen(false)}
          onToast={showToast}
        />
      )}

      {toast && (
        <div className="knotty-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );

  if (isElectron) {
    return stageContent;
  }

  return (
    <div
      className={`knotty-preview-shell ${showWallpaper ? 'with-wallpaper' : ''}`}
      data-theme={resolvedTheme}
    >
      {!route.hideChrome && (
        <div className="knotty-preview-menubar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <strong>{t(language, 'Knotty Desktop Preview', 'Knotty 桌面预览')}</strong>
            <span style={{ opacity: 0.68 }}>
              {connectionMode === 'live'
                ? t(
                    language,
                    'Connected to Daemon (127.0.0.1:47891)',
                    '已连接本地 Daemon (127.0.0.1:47891)',
                  )
                : t(
                    language,
                    'Interactive Demo Mode (Daemon Offline)',
                    '本地交互演示模式 (Daemon 未运行)',
                  )}
            </span>
          </div>
          <div className="knotty-preview-controls">
            <button
              type="button"
              className="knotty-preview-pill"
              onClick={() =>
                updateSettings({ language: language === 'en' ? 'zh-CN' : 'en' }, true)
              }
            >
              {language === 'en' ? 'EN / 中文' : '中文 / EN'}
            </button>
            <button
              type="button"
              className={`knotty-preview-pill ${isWorkspaceOpen ? 'active' : ''}`}
              onClick={() => setIsWorkspaceOpen((prev) => !prev)}
            >
              {isWorkspaceOpen
                ? t(language, 'Task Hub Open', '任务中心已开')
                : t(language, 'Minimal Cord', '仅悬浮绳结')}
            </button>
            <button
              type="button"
              className={`knotty-preview-pill ${createModalOpen ? 'active' : ''}`}
              onClick={handleOpenCreateTask}
            >
              {t(language, '+ New Task (⌘N)', '+ 新建任务 (⌘N)')}
            </button>
            {openTaskIds.length > 0 && (
              <button
                type="button"
                className="knotty-preview-pill active"
                onClick={handleCloseAllTaskWindows}
              >
                {t(
                  language,
                  `Close Task Windows (${openTaskIds.length})`,
                  `关闭任务窗 (${openTaskIds.length})`,
                )}
              </button>
            )}
            <button
              type="button"
              className="knotty-preview-pill"
              onClick={() =>
                handleDockEdgeChange(snapshot.settings.dockEdge === 'right' ? 'left' : 'right')
              }
            >
              {t(language, `Dock: ${snapshot.settings.dockEdge}`, `停靠: ${snapshot.settings.dockEdge}`)}
            </button>
            <button
              type="button"
              className="knotty-preview-pill"
              onClick={() =>
                updateSettings({ theme: resolvedTheme === 'dark' ? 'light' : 'dark' })
              }
            >
              {resolvedTheme === 'dark' ? t(language, 'Dark', '深色') : t(language, 'Light', '浅色')}
            </button>
            <button
              type="button"
              className={`knotty-preview-pill ${showWallpaper ? 'active' : ''}`}
              onClick={() => setShowWallpaper((prev) => !prev)}
            >
              {t(language, 'Wallpaper', '壁纸')}
            </button>
          </div>
        </div>
      )}
      {stageContent}
    </div>
  );
};
