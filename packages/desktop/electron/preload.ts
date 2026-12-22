import { contextBridge, ipcRenderer } from 'electron';

export type DockEdge = 'left' | 'right';
export type PanelWidthMode = 'wide' | 'compact';
export type AppLanguage = 'en' | 'zh-CN';
export type WorkspaceSubView = 'tasks' | 'import' | 'mcp' | 'settings';

export interface OpenWorkspaceWindowOptions {
  taskId?: string;
  viewMode?: WorkspaceSubView;
}

export type MainActionEvent =
  | { type: 'toggle-panel' }
  | { type: 'focus-new-task' }
  | { type: 'select-task'; taskId: string }
  | { type: 'set-view-mode'; viewMode: WorkspaceSubView }
  | { type: 'workspace-pinned-changed'; pinned: boolean }
  | { type: 'task-pinned-changed'; taskId: string; pinned: boolean }
  | { type: 'set-cord-opacity'; value: number }
  | { type: 'set-dock-edge'; dockEdge: DockEdge; cordY?: number }
  | { type: 'copied-mcp-config' };

export interface DragEndResult {
  dockEdge: DockEdge;
  cordY: number;
  cordX: number | null;
}

export interface KnottyEnvInfo {
  isElectron: boolean;
  platform: string;
  daemonUrl: string;
  wsUrl: string;
  repoRoot: string;
}

export interface KnottyBridgeApi {
  readonly isElectron: true;
  setIgnoreMouseEvents: (ignore: boolean) => void;
  startDrag: (screenX: number, screenY: number) => Promise<void>;
  moveDrag: (screenX: number, screenY: number) => void;
  endDrag: () => Promise<DragEndResult>;
  setDockEdge: (dockEdge: DockEdge, cordY?: number) => Promise<DragEndResult>;
  setWindowHeight: (desiredHeight: number) => void;
  setPanelWidthMode: (mode: PanelWidthMode) => void;
  setLanguage: (language: AppLanguage) => void;
  openWorkspaceWindow: (options?: OpenWorkspaceWindowOptions) => Promise<void>;
  toggleWorkspaceWindow: () => Promise<boolean>;
  closeWorkspaceWindow: () => Promise<void>;
  setWorkspacePinned: (pinned: boolean) => Promise<boolean>;
  getWorkspacePinned: () => Promise<boolean>;
  openCreateWindow: () => Promise<void>;
  closeCreateWindow: () => Promise<void>;
  openTaskWindow: (taskId: string) => Promise<void>;
  closeTaskWindow: (taskId: string) => Promise<void>;
  setTaskWindowPinned: (taskId: string, pinned: boolean) => Promise<boolean>;
  getTaskWindowPinned: (taskId: string) => Promise<boolean>;
  getOpenTaskWindows: () => Promise<string[]>;
  closeAllTaskWindows: () => Promise<void>;
  onOpenTaskWindowsChanged: (listener: (taskIds: string[]) => void) => () => void;
  notifyTaskCreated: (taskId: string) => Promise<void>;
  pickDirectory: (defaultPath?: string) => Promise<string | null>;
  copyText: (text: string) => Promise<boolean>;
  setGlobalShortcut: (accelerator: string) => Promise<boolean>;
  getEnv: () => Promise<KnottyEnvInfo>;
  onMainAction: (listener: (event: MainActionEvent) => void) => () => void;
}

const api: KnottyBridgeApi = {
  isElectron: true,
  setIgnoreMouseEvents(ignore: boolean) {
    ipcRenderer.send('knotty:set-ignore-mouse-events', Boolean(ignore));
  },
  startDrag(screenX: number, screenY: number) {
    return ipcRenderer.invoke('knotty:drag-start', { screenX, screenY });
  },
  moveDrag(screenX: number, screenY: number) {
    ipcRenderer.send('knotty:drag-move', { screenX, screenY });
  },
  endDrag() {
    return ipcRenderer.invoke('knotty:drag-end');
  },
  setDockEdge(dockEdge: DockEdge, cordY?: number) {
    return ipcRenderer.invoke('knotty:set-dock-edge', { dockEdge, cordY });
  },
  setWindowHeight(desiredHeight: number) {
    ipcRenderer.send('knotty:set-window-height', desiredHeight);
  },
  setPanelWidthMode(mode: PanelWidthMode) {
    ipcRenderer.send('knotty:set-panel-width-mode', mode);
  },
  setLanguage(language: AppLanguage) {
    ipcRenderer.send('knotty:set-language', language);
  },
  openWorkspaceWindow(options?: OpenWorkspaceWindowOptions) {
    return ipcRenderer.invoke('knotty:open-workspace-window', options);
  },
  toggleWorkspaceWindow() {
    return ipcRenderer.invoke('knotty:toggle-workspace-window');
  },
  closeWorkspaceWindow() {
    return ipcRenderer.invoke('knotty:close-workspace-window');
  },
  setWorkspacePinned(pinned: boolean) {
    return ipcRenderer.invoke('knotty:set-workspace-pinned', Boolean(pinned));
  },
  getWorkspacePinned() {
    return ipcRenderer.invoke('knotty:get-workspace-pinned');
  },
  openCreateWindow() {
    return ipcRenderer.invoke('window:open-create');
  },
  closeCreateWindow() {
    return ipcRenderer.invoke('knotty:close-create-window');
  },
  openTaskWindow(taskId: string) {
    return ipcRenderer.invoke('window:open-task', taskId);
  },
  closeTaskWindow(taskId: string) {
    return ipcRenderer.invoke('window:close-task', taskId);
  },
  setTaskWindowPinned(taskId: string, pinned: boolean) {
    return ipcRenderer.invoke('window:set-task-pin', taskId, Boolean(pinned));
  },
  getTaskWindowPinned(taskId: string) {
    return ipcRenderer.invoke('window:get-task-pin', taskId);
  },
  getOpenTaskWindows() {
    return ipcRenderer.invoke('window:get-open-tasks');
  },
  closeAllTaskWindows() {
    return ipcRenderer.invoke('window:close-all-tasks');
  },
  onOpenTaskWindowsChanged(listener: (taskIds: string[]) => void) {
    const wrapped = (_event: Electron.IpcRendererEvent, taskIds: string[]) => {
      listener(Array.isArray(taskIds) ? taskIds : []);
    };
    ipcRenderer.on('window:open-tasks-changed', wrapped);
    return () => {
      ipcRenderer.removeListener('window:open-tasks-changed', wrapped);
    };
  },
  notifyTaskCreated(taskId: string) {
    return ipcRenderer.invoke('knotty:notify-task-created', taskId);
  },
  pickDirectory(defaultPath?: string) {
    return ipcRenderer.invoke('knotty:pick-directory', defaultPath);
  },
  copyText(text: string) {
    return ipcRenderer.invoke('knotty:copy-text', text);
  },
  setGlobalShortcut(accelerator: string) {
    return ipcRenderer.invoke('knotty:set-global-shortcut', accelerator);
  },
  getEnv() {
    return ipcRenderer.invoke('knotty:get-env');
  },
  onMainAction(listener: (event: MainActionEvent) => void) {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: MainActionEvent) => {
      listener(payload);
    };
    ipcRenderer.on('knotty:main-action', wrapped);
    return () => {
      ipcRenderer.removeListener('knotty:main-action', wrapped);
    };
  },
};

contextBridge.exposeInMainWorld('knottyBridge', api);
