import type { AppLanguage, DockEdge, PanelWidthMode } from '@knotty/shared';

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

export function getKnottyBridge(): KnottyBridgeApi | null {
  if (typeof window !== 'undefined' && window.knottyBridge?.isElectron) {
    return window.knottyBridge;
  }
  return null;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  const bridge = getKnottyBridge();
  if (bridge) {
    return bridge.copyText(text);
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
