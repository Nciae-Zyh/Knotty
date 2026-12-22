import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  Tray,
} from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

type DockEdge = 'left' | 'right';
type PanelWidthMode = 'wide' | 'compact';
type AppLanguage = 'en' | 'zh-CN';
type SurfaceView = 'cord' | 'workspace' | 'create' | 'task';
type WorkspaceSubView = 'tasks' | 'import' | 'mcp' | 'settings';

interface OpenWorkspaceOptions {
  taskId?: string;
  viewMode?: WorkspaceSubView;
}

interface MainActionEvent {
  type:
    | 'toggle-panel'
    | 'focus-new-task'
    | 'select-task'
    | 'set-view-mode'
    | 'workspace-pinned-changed'
    | 'task-pinned-changed'
    | 'set-cord-opacity'
    | 'set-dock-edge'
    | 'copied-mcp-config';
  value?: number;
  taskId?: string;
  viewMode?: WorkspaceSubView;
  pinned?: boolean;
  dockEdge?: DockEdge;
  cordY?: number;
}

const DEFAULT_DAEMON_HOST = process.env.KNOTTY_HOST || '127.0.0.1';
const DEFAULT_DAEMON_PORT = Number(process.env.KNOTTY_PORT || 47891);
const DAEMON_URL = `http://${DEFAULT_DAEMON_HOST}:${DEFAULT_DAEMON_PORT}`;
const DAEMON_WS_URL = `ws://${DEFAULT_DAEMON_HOST}:${DEFAULT_DAEMON_PORT}/ws`;
const DEFAULT_SHORTCUT = 'CommandOrControl+Shift+K';

// Minimal transparent cord window (92px cord + 244px hover micro-tooltip clearance; empty canvas is click-through)
const CORD_WINDOW_WIDTH = 348;
const CORD_WINDOW_DEFAULT_HEIGHT = 480;
const CORD_WINDOW_MIN_HEIGHT = 260;

// Compact movable & resizable Task Hub window (?view=workspace)
const WORKSPACE_DEFAULT_WIDTH = 460;
const WORKSPACE_DEFAULT_HEIGHT = 600;
const WORKSPACE_MIN_WIDTH = 380;
const WORKSPACE_MIN_HEIGHT = 420;

// Standalone new task composer window (?view=create)
const CREATE_WINDOW_WIDTH = 580;
const CREATE_WINDOW_HEIGHT = 620;
const CREATE_WINDOW_MIN_WIDTH = 480;
const CREATE_WINDOW_MIN_HEIGHT = 460;

// Independent per-task OS windows (?view=task&taskId=...)
const TASK_WINDOW_WIDTH = 680;
const TASK_WINDOW_HEIGHT = 580;
const TASK_WINDOW_MIN_WIDTH = 500;
const TASK_WINDOW_MIN_HEIGHT = 420;
const TASK_CASCADE_STEP_X = 28;
const TASK_CASCADE_STEP_Y = 28;

let cordWindow: BrowserWindow | null = null;
let workspaceWindow: BrowserWindow | null = null;
let createWindow: BrowserWindow | null = null;
const taskWindows = new Map<string, BrowserWindow>();
const taskWindowPinned = new Map<string, boolean>();
let workspaceLoaded = false;
let createLoaded = false;
let pendingWorkspaceAction: OpenWorkspaceOptions | null = null;
let lastWorkspaceBounds: Electron.Rectangle | null = null;
let workspacePinned = false;
let isQuitting = false;

let tray: Tray | null = null;
let daemonProcess: ChildProcess | null = null;
let activeShortcut = DEFAULT_SHORTCUT;
let currentDockEdge: DockEdge = 'right';
let currentLanguage: AppLanguage = 'en';
let currentCordY = 24;
let currentDesiredCordHeight = CORD_WINDOW_DEFAULT_HEIGHT;

function tr(en: string, zh: string): string {
  return currentLanguage === 'zh-CN' ? zh : en;
}

function applyLanguage(nextLang: AppLanguage): void {
  const normalized: AppLanguage = nextLang === 'zh-CN' ? 'zh-CN' : 'en';
  if (currentLanguage === normalized) return;
  currentLanguage = normalized;
  if (tray) {
    tray.setToolTip(tr('Knotty', 'Knotty — 结绳记事'));
  }
  refreshTrayMenu();
  if (workspaceWindow && !workspaceWindow.isDestroyed()) {
    workspaceWindow.setTitle(tr('Knotty Task Hub', 'Knotty 任务中心'));
  }
  if (createWindow && !createWindow.isDestroyed()) {
    createWindow.setTitle(tr('New Task — Knotty', '新建结绳任务 — Knotty'));
  }
}

interface DragSession {
  startScreenX: number;
  startScreenY: number;
  startWinX: number;
  startWinY: number;
}
let dragSession: DragSession | null = null;

function resolveRepoRoot(): string {
  // dist-electron/main.js -> packages/desktop/dist-electron -> repo root is 3 levels up
  const candidate = path.resolve(__dirname, '..', '..', '..');
  if (fs.existsSync(path.join(candidate, 'packages'))) {
    return candidate;
  }
  return path.resolve(__dirname, '..');
}

function resolveDaemonCliPath(): string | null {
  const repoRoot = resolveRepoRoot();
  const candidates = [
    path.join(repoRoot, 'packages', 'daemon', 'dist', 'cli.js'),
    path.resolve(__dirname, '..', '..', 'daemon', 'dist', 'cli.js'),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      return file;
    }
  }
  return null;
}

function resolveMcpCliPath(): string {
  const repoRoot = resolveRepoRoot();
  return path.join(repoRoot, 'packages', 'mcp-server', 'dist', 'cli.js');
}

function httpGetJson<T = unknown>(url: string, timeoutMs = 900): Promise<T | null> {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        resolve(null);
        return;
      }
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as T);
        } catch {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });
}

async function isDaemonHealthy(): Promise<boolean> {
  const health = await httpGetJson<{ ok?: boolean }>(`${DAEMON_URL}/api/health`, 800);
  return Boolean(health && health.ok);
}

async function ensureLocalDaemon(): Promise<void> {
  if (process.env.KNOTTY_NO_AUTO_DAEMON === '1') {
    return;
  }
  if (await isDaemonHealthy()) {
    return;
  }

  const cliPath = resolveDaemonCliPath();
  if (!cliPath) {
    return;
  }

  const child = spawn(process.execPath, [cliPath], {
    stdio: 'ignore',
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      KNOTTY_HOST: DEFAULT_DAEMON_HOST,
      KNOTTY_PORT: String(DEFAULT_DAEMON_PORT),
    },
  });
  daemonProcess = child;
  child.on('exit', () => {
    if (daemonProcess === child) {
      daemonProcess = null;
    }
  });

  // Wait briefly for daemon HTTP readiness
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (await isDaemonHealthy()) {
      return;
    }
    await new Promise((r) => setTimeout(r, 160));
  }
}

function stopManagedDaemon(): void {
  if (!daemonProcess) return;
  const proc = daemonProcess;
  daemonProcess = null;
  try {
    proc.kill('SIGTERM');
  } catch {
    // ignore
  }
}

async function loadSurfaceUrl(
  win: BrowserWindow,
  view: SurfaceView,
  extraQuery?: Record<string, string>,
): Promise<void> {
  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  const query: Record<string, string> = { view, ...(extraQuery ?? {}) };
  if (devServerUrl) {
    const url = new URL(devServerUrl);
    for (const [k, v] of Object.entries(query)) {
      url.searchParams.set(k, v);
    }
    await win.loadURL(url.toString());
  } else {
    const indexHtml = path.resolve(__dirname, '..', 'dist', 'index.html');
    await win.loadFile(indexHtml, { query });
  }
}

function getCordDimensionsForDisplay(
  display: Electron.Display,
  desiredHeight: number = currentDesiredCordHeight,
): {
  width: number;
  height: number;
} {
  const maxHeight = Math.max(CORD_WINDOW_MIN_HEIGHT, display.workArea.height - 24);
  const clampedHeight = Math.max(
    CORD_WINDOW_MIN_HEIGHT,
    Math.min(Math.round(desiredHeight), maxHeight),
  );
  return {
    width: Math.min(CORD_WINDOW_WIDTH, display.workArea.width),
    height: clampedHeight,
  };
}

function computeAnchoredCordBounds(
  dockEdge: DockEdge,
  cordY: number,
  display: Electron.Display = screen.getPrimaryDisplay(),
  desiredHeight: number = currentDesiredCordHeight,
): { x: number; y: number; width: number; height: number; clampedCordY: number } {
  const { workArea } = display;
  const { width, height } = getCordDimensionsForDisplay(display, desiredHeight);
  const maxOffsetY = Math.max(0, workArea.height - height);
  const clampedCordY = Math.max(0, Math.min(Math.round(cordY), maxOffsetY));
  const x =
    dockEdge === 'right'
      ? Math.round(workArea.x + workArea.width - width)
      : Math.round(workArea.x);
  const y = Math.round(workArea.y + clampedCordY);
  return { x, y, width, height, clampedCordY };
}

function getActiveDisplay(): Electron.Display {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && !focused.isDestroyed() && focused.isVisible()) {
    return screen.getDisplayMatching(focused.getBounds());
  }
  if (workspaceWindow && !workspaceWindow.isDestroyed() && workspaceWindow.isVisible()) {
    return screen.getDisplayMatching(workspaceWindow.getBounds());
  }
  if (cordWindow && !cordWindow.isDestroyed()) {
    return screen.getDisplayMatching(cordWindow.getBounds());
  }
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
}

function clampBoundsToWorkArea(
  bounds: Electron.Rectangle,
  display: Electron.Display,
  minWidth: number,
  minHeight: number,
): Electron.Rectangle {
  const { workArea } = display;
  const width = Math.max(minWidth, Math.min(Math.round(bounds.width), workArea.width - 24));
  const height = Math.max(minHeight, Math.min(Math.round(bounds.height), workArea.height - 24));
  const maxX = workArea.x + workArea.width - width;
  const maxY = workArea.y + workArea.height - height;
  const x = Math.max(workArea.x, Math.min(Math.round(bounds.x), maxX));
  const y = Math.max(workArea.y, Math.min(Math.round(bounds.y), maxY));
  return { x, y, width, height };
}

function computeInitialWorkspaceBounds(): Electron.Rectangle {
  const display =
    cordWindow && !cordWindow.isDestroyed()
      ? screen.getDisplayMatching(cordWindow.getBounds())
      : screen.getPrimaryDisplay();

  if (lastWorkspaceBounds) {
    return clampBoundsToWorkArea(
      lastWorkspaceBounds,
      display,
      WORKSPACE_MIN_WIDTH,
      WORKSPACE_MIN_HEIGHT,
    );
  }

  const { workArea } = display;
  const width = Math.max(
    WORKSPACE_MIN_WIDTH,
    Math.min(WORKSPACE_DEFAULT_WIDTH, workArea.width - 120),
  );
  const height = Math.max(
    WORKSPACE_MIN_HEIGHT,
    Math.min(WORKSPACE_DEFAULT_HEIGHT, workArea.height - 48),
  );
  // Tuck cleanly beside the floating braided cord without covering it
  const x =
    currentDockEdge === 'right'
      ? Math.max(workArea.x + 16, Math.round(workArea.x + workArea.width - width - 108))
      : Math.min(workArea.x + workArea.width - width - 16, Math.round(workArea.x + 108));
  const y = Math.round(workArea.y + Math.max(24, (workArea.height - height) * 0.28));
  return { x, y, width, height };
}

function computeCascadedTaskBounds(): Electron.Rectangle {
  const display = getActiveDisplay();
  const { workArea } = display;
  const width = Math.max(
    TASK_WINDOW_MIN_WIDTH,
    Math.min(TASK_WINDOW_WIDTH, workArea.width - 40),
  );
  const height = Math.max(
    TASK_WINDOW_MIN_HEIGHT,
    Math.min(TASK_WINDOW_HEIGHT, workArea.height - 48),
  );

  const cordClearance = 108;
  const usableLeft = workArea.x + (currentDockEdge === 'left' ? cordClearance : 24);
  const usableRight = workArea.x + workArea.width - (currentDockEdge === 'right' ? cordClearance : 24);
  const usableWidth = Math.max(width, usableRight - usableLeft);

  const maxX = workArea.x + workArea.width - width - 16;
  const maxY = workArea.y + workArea.height - height - 16;
  const baseX = Math.max(
    workArea.x + 16,
    Math.min(Math.round(usableLeft + (usableWidth - width) * 0.42), maxX),
  );
  const baseY = Math.max(
    workArea.y + 24,
    Math.min(Math.round(workArea.y + (workArea.height - height) * 0.24), maxY),
  );

  const existingBounds: Electron.Rectangle[] = [];
  for (const win of taskWindows.values()) {
    if (!win.isDestroyed()) {
      existingBounds.push(win.getBounds());
    }
  }

  const isOccupied = (x: number, y: number): boolean =>
    existingBounds.some((b) => Math.abs(b.x - x) < 12 && Math.abs(b.y - y) < 12);

  for (let step = 0; step < 16; step++) {
    const wrapped = step % 8;
    const cycle = Math.floor(step / 8);
    const candidateX = baseX + wrapped * TASK_CASCADE_STEP_X + cycle * 42;
    const candidateY = baseY + wrapped * TASK_CASCADE_STEP_Y;
    const clamped = clampBoundsToWorkArea(
      { x: candidateX, y: candidateY, width, height },
      display,
      TASK_WINDOW_MIN_WIDTH,
      TASK_WINDOW_MIN_HEIGHT,
    );
    if (!isOccupied(clamped.x, clamped.y)) {
      return clamped;
    }
  }

  const fallbackStep = existingBounds.length % 8;
  return clampBoundsToWorkArea(
    {
      x: baseX + fallbackStep * TASK_CASCADE_STEP_X,
      y: baseY + fallbackStep * TASK_CASCADE_STEP_Y,
      width,
      height,
    },
    display,
    TASK_WINDOW_MIN_WIDTH,
    TASK_WINDOW_MIN_HEIGHT,
  );
}

function computeCenteredCreateBounds(): Electron.Rectangle {
  const display = getActiveDisplay();
  const { workArea } = display;
  const width = Math.max(CREATE_WINDOW_MIN_WIDTH, Math.min(CREATE_WINDOW_WIDTH, workArea.width - 40));
  const height = Math.max(
    CREATE_WINDOW_MIN_HEIGHT,
    Math.min(CREATE_WINDOW_HEIGHT, workArea.height - 48),
  );
  const x = Math.round(workArea.x + (workArea.width - width) / 2);
  const y = Math.round(workArea.y + Math.max(28, (workArea.height - height) * 0.36));
  return { x, y, width, height };
}

function animateCordWindowTo(targetX: number, targetY: number): void {
  if (!cordWindow || cordWindow.isDestroyed()) return;
  const [startX, startY] = cordWindow.getPosition();
  const dx = targetX - startX;
  const dy = targetY - startY;
  if (Math.abs(dx) < 2 && Math.abs(dy) < 2) {
    cordWindow.setPosition(targetX, targetY);
    return;
  }

  const steps = 10;
  let step = 0;
  const timer = setInterval(() => {
    if (!cordWindow || cordWindow.isDestroyed()) {
      clearInterval(timer);
      return;
    }
    step += 1;
    const t = step / steps;
    // Cubic ease-out magnetic snap
    const eased = 1 - Math.pow(1 - t, 3);
    cordWindow.setPosition(
      Math.round(startX + dx * eased),
      Math.round(startY + dy * eased),
    );
    if (step >= steps) {
      clearInterval(timer);
    }
  }, 12);
}

function sendActionToWindow(win: BrowserWindow | null, action: MainActionEvent): void {
  if (win && !win.isDestroyed()) {
    win.webContents.send('knotty:main-action', action);
  }
}

function sendMainAction(action: MainActionEvent): void {
  sendActionToWindow(cordWindow, action);
  sendActionToWindow(workspaceWindow, action);
  for (const win of taskWindows.values()) {
    sendActionToWindow(win, action);
  }
}

function getOpenTaskIds(): string[] {
  const ids: string[] = [];
  for (const [taskId, win] of taskWindows.entries()) {
    if (win.isDestroyed()) {
      taskWindows.delete(taskId);
      taskWindowPinned.delete(taskId);
    } else {
      ids.push(taskId);
    }
  }
  return ids;
}

function sendOpenTasksToWindow(win: BrowserWindow | null, openIds: string[]): void {
  if (win && !win.isDestroyed()) {
    win.webContents.send('window:open-tasks-changed', openIds);
  }
}

function broadcastOpenTasksChanged(): void {
  const openIds = getOpenTaskIds();
  sendOpenTasksToWindow(cordWindow, openIds);
  sendOpenTasksToWindow(workspaceWindow, openIds);
  sendOpenTasksToWindow(createWindow, openIds);
  for (const win of taskWindows.values()) {
    sendOpenTasksToWindow(win, openIds);
  }
  refreshTrayMenu();
}

async function openTaskWindow(taskId: string): Promise<void> {
  const cleanId = String(taskId ?? '').trim();
  if (!cleanId) return;

  const existing = taskWindows.get(cleanId);
  if (existing) {
    if (!existing.isDestroyed()) {
      if (existing.isMinimized()) {
        existing.restore();
      }
      existing.show();
      existing.focus();
      return;
    }
    taskWindows.delete(cleanId);
    taskWindowPinned.delete(cleanId);
  }

  const bounds = computeCascadedTaskBounds();
  const pinned = Boolean(taskWindowPinned.get(cleanId));

  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: TASK_WINDOW_MIN_WIDTH,
    minHeight: TASK_WINDOW_MIN_HEIGHT,
    transparent: true,
    frame: false,
    hasShadow: true,
    resizable: true,
    maximizable: true,
    minimizable: true,
    fullscreenable: false,
    alwaysOnTop: pinned,
    skipTaskbar: false,
    show: false,
    backgroundColor: '#00000000',
    title: tr('Knotty Task', 'Knotty 任务'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (pinned) {
    win.setAlwaysOnTop(true, 'floating');
  }

  taskWindows.set(cleanId, win);
  broadcastOpenTasksChanged();

  win.on('closed', () => {
    if (taskWindows.get(cleanId) === win) {
      taskWindows.delete(cleanId);
      taskWindowPinned.delete(cleanId);
      broadcastOpenTasksChanged();
    }
  });

  win.webContents.once('did-finish-load', () => {
    sendActionToWindow(win, {
      type: 'task-pinned-changed',
      taskId: cleanId,
      pinned: Boolean(taskWindowPinned.get(cleanId)),
    });
    sendOpenTasksToWindow(win, getOpenTaskIds());
  });

  await loadSurfaceUrl(win, 'task', { taskId: cleanId });
  if (!win.isDestroyed()) {
    win.show();
    win.focus();
  }
}

function closeTaskWindow(taskId: string): void {
  const cleanId = String(taskId ?? '').trim();
  if (!cleanId) return;
  const win = taskWindows.get(cleanId);
  if (win && !win.isDestroyed()) {
    win.close();
    return;
  }
  if (taskWindows.delete(cleanId)) {
    taskWindowPinned.delete(cleanId);
    broadcastOpenTasksChanged();
  }
}

function closeAllTaskWindows(): void {
  const entries = Array.from(taskWindows.entries());
  let hadStale = false;
  for (const [taskId, win] of entries) {
    if (!win.isDestroyed()) {
      win.close();
    } else {
      taskWindows.delete(taskId);
      taskWindowPinned.delete(taskId);
      hadStale = true;
    }
  }
  if (hadStale) {
    broadcastOpenTasksChanged();
  }
}

function setTaskWindowPinned(taskId: string, pinned: boolean): boolean {
  const cleanId = String(taskId ?? '').trim();
  const next = Boolean(pinned);
  if (!cleanId) return false;
  taskWindowPinned.set(cleanId, next);
  const win = taskWindows.get(cleanId);
  if (win && !win.isDestroyed()) {
    win.setAlwaysOnTop(next, next ? 'floating' : 'normal');
    sendActionToWindow(win, {
      type: 'task-pinned-changed',
      taskId: cleanId,
      pinned: next,
    });
  }
  return next;
}

function applyWorkspaceOptionsToWindow(options?: OpenWorkspaceOptions): void {
  if (!options) return;
  if (options.viewMode) {
    sendActionToWindow(workspaceWindow, { type: 'set-view-mode', viewMode: options.viewMode });
  }
  if (options.taskId) {
    sendActionToWindow(workspaceWindow, { type: 'select-task', taskId: options.taskId });
  }
}

async function openWorkspaceWindow(options?: OpenWorkspaceOptions): Promise<void> {
  if (workspaceWindow && !workspaceWindow.isDestroyed()) {
    if (workspaceWindow.isMinimized()) {
      workspaceWindow.restore();
    }
    workspaceWindow.show();
    workspaceWindow.focus();
    if (workspaceLoaded) {
      applyWorkspaceOptionsToWindow(options);
    } else if (options) {
      pendingWorkspaceAction = { ...(pendingWorkspaceAction ?? {}), ...options };
    }
    return;
  }

  workspaceLoaded = false;
  pendingWorkspaceAction = options ?? null;
  const initialBounds = computeInitialWorkspaceBounds();

  workspaceWindow = new BrowserWindow({
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    minWidth: WORKSPACE_MIN_WIDTH,
    minHeight: WORKSPACE_MIN_HEIGHT,
    transparent: true,
    frame: false,
    hasShadow: true,
    resizable: true,
    maximizable: true,
    minimizable: true,
    fullscreenable: false,
    alwaysOnTop: workspacePinned,
    skipTaskbar: false,
    show: false,
    backgroundColor: '#00000000',
    title: tr('Knotty Task Hub', 'Knotty 任务中心'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (workspacePinned) {
    workspaceWindow.setAlwaysOnTop(true, 'floating');
  }

  const recordBounds = () => {
    if (workspaceWindow && !workspaceWindow.isDestroyed() && workspaceWindow.isVisible()) {
      lastWorkspaceBounds = workspaceWindow.getBounds();
    }
  };
  workspaceWindow.on('moved', recordBounds);
  workspaceWindow.on('resized', recordBounds);

  workspaceWindow.on('close', (event) => {
    if (!isQuitting && workspaceWindow && !workspaceWindow.isDestroyed()) {
      event.preventDefault();
      recordBounds();
      workspaceWindow.hide();
    }
  });

  workspaceWindow.on('closed', () => {
    workspaceWindow = null;
    workspaceLoaded = false;
  });

  workspaceWindow.webContents.once('did-finish-load', () => {
    workspaceLoaded = true;
    sendActionToWindow(workspaceWindow, {
      type: 'workspace-pinned-changed',
      pinned: workspacePinned,
    });
    sendOpenTasksToWindow(workspaceWindow, getOpenTaskIds());
    if (pendingWorkspaceAction) {
      const queued = pendingWorkspaceAction;
      pendingWorkspaceAction = null;
      applyWorkspaceOptionsToWindow(queued);
    }
  });

  const extraQuery: Record<string, string> = {};
  if (options?.taskId) {
    extraQuery.taskId = options.taskId;
  }
  await loadSurfaceUrl(workspaceWindow, 'workspace', extraQuery);
  if (workspaceWindow && !workspaceWindow.isDestroyed()) {
    workspaceWindow.show();
    workspaceWindow.focus();
  }
}

async function toggleWorkspaceWindow(): Promise<boolean> {
  if (workspaceWindow && !workspaceWindow.isDestroyed() && workspaceWindow.isVisible()) {
    lastWorkspaceBounds = workspaceWindow.getBounds();
    workspaceWindow.hide();
    return false;
  }
  await openWorkspaceWindow();
  return true;
}

function closeWorkspaceWindow(): void {
  if (workspaceWindow && !workspaceWindow.isDestroyed()) {
    if (workspaceWindow.isVisible()) {
      lastWorkspaceBounds = workspaceWindow.getBounds();
    }
    workspaceWindow.hide();
  }
}

function setWorkspacePinned(pinned: boolean): boolean {
  workspacePinned = Boolean(pinned);
  if (workspaceWindow && !workspaceWindow.isDestroyed()) {
    workspaceWindow.setAlwaysOnTop(workspacePinned, workspacePinned ? 'floating' : 'normal');
  }
  sendActionToWindow(workspaceWindow, {
    type: 'workspace-pinned-changed',
    pinned: workspacePinned,
  });
  refreshTrayMenu();
  return workspacePinned;
}

async function openCreateWindow(): Promise<void> {
  const centered = computeCenteredCreateBounds();

  if (createWindow && !createWindow.isDestroyed()) {
    if (!createWindow.isVisible()) {
      createWindow.setBounds(centered);
    }
    createWindow.show();
    createWindow.focus();
    if (createLoaded) {
      sendActionToWindow(createWindow, { type: 'focus-new-task' });
    }
    return;
  }

  createLoaded = false;
  createWindow = new BrowserWindow({
    x: centered.x,
    y: centered.y,
    width: centered.width,
    height: centered.height,
    minWidth: CREATE_WINDOW_MIN_WIDTH,
    minHeight: CREATE_WINDOW_MIN_HEIGHT,
    transparent: true,
    frame: false,
    hasShadow: true,
    resizable: true,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    show: false,
    backgroundColor: '#00000000',
    title: tr('New Task — Knotty', '新建结绳任务 — Knotty'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  createWindow.setAlwaysOnTop(true, 'floating');
  try {
    createWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // non-macOS platforms may not support visibleOnFullScreen
  }

  createWindow.on('close', (event) => {
    if (!isQuitting && createWindow && !createWindow.isDestroyed()) {
      event.preventDefault();
      createWindow.hide();
    }
  });

  createWindow.on('closed', () => {
    createWindow = null;
    createLoaded = false;
  });

  createWindow.webContents.once('did-finish-load', () => {
    createLoaded = true;
    sendActionToWindow(createWindow, { type: 'focus-new-task' });
  });

  await loadSurfaceUrl(createWindow, 'create');
  if (createWindow && !createWindow.isDestroyed()) {
    createWindow.show();
    createWindow.focus();
  }
}

function closeCreateWindow(): void {
  if (createWindow && !createWindow.isDestroyed() && createWindow.isVisible()) {
    createWindow.hide();
  }
}

/**
 * Generates a crisp programmatic 36x36 (@2x retina) macOS template knot icon
 * directly from an RGBA pixel buffer — zero external image file dependency.
 */
function createTrayKnotIcon(): Electron.NativeImage {
  const size = 36;
  const buf = Buffer.alloc(size * size * 4, 0);

  const setPixel = (x: number, y: number, alpha: number) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= size || iy < 0 || iy >= size) return;
    const idx = (iy * size + ix) * 4;
    const a = Math.max(0, Math.min(255, Math.round(alpha * 255)));
    if (a > buf[idx + 3]) {
      buf[idx] = 20;
      buf[idx + 1] = 20;
      buf[idx + 2] = 22;
      buf[idx + 3] = a;
    }
  };

  const drawDot = (cx: number, cy: number, radius: number) => {
    const rCeil = Math.ceil(radius + 1);
    for (let dy = -rCeil; dy <= rCeil; dy++) {
      for (let dx = -rCeil; dx <= rCeil; dx++) {
        const dist = Math.hypot(dx, dy);
        if (dist <= radius + 0.8) {
          const aa = Math.max(0, Math.min(1, radius + 0.6 - dist));
          setPixel(cx + dx, cy + dy, aa);
        }
      }
    }
  };

  // Top pin dot
  drawDot(18, 4.5, 2.0);

  // Vertical cord top & bottom stems
  for (let y = 7; y <= 11.5; y += 0.5) drawDot(18, y, 1.45);
  for (let y = 24.5; y <= 31; y += 0.5) drawDot(18, y, 1.45);

  // Figure-8 infinity knot center
  for (let t = 0; t < Math.PI * 2; t += 0.04) {
    const cx = 18 + Math.sin(t) * 6.4;
    const cy = 18 + Math.sin(t * 2) * 5.2;
    drawDot(cx, cy, 1.85);
  }

  // Tassel fan at bottom
  for (let s = -2; s <= 2; s++) {
    drawDot(18 + s * 1.4, 32.5, 0.9);
  }

  const image = nativeImage.createFromBuffer(buf, {
    width: size,
    height: size,
    scaleFactor: 2.0,
  });
  if (process.platform === 'darwin') {
    image.setTemplateImage(true);
  }
  return image;
}

async function copyMcpConfigToClipboard(): Promise<void> {
  const remote = await httpGetJson<{
    configs?: { antigravity?: { httpJson?: string; stdioJson?: string } };
  }>(`${DAEMON_URL}/api/mcp/config`, 1000);

  const jsonText =
    remote?.configs?.antigravity?.httpJson ||
    remote?.configs?.antigravity?.stdioJson ||
    JSON.stringify(
      {
        mcpServers: {
          knotty: {
            command: 'node',
            args: [resolveMcpCliPath()],
            env: { KNOTTY_DAEMON_URL: DAEMON_URL },
          },
        },
      },
      null,
      2,
    );

  clipboard.writeText(jsonText);
  sendMainAction({ type: 'copied-mcp-config' });
}

function buildTrayMenu(): Menu {
  const openTaskCount = getOpenTaskIds().length;
  const shortcutLabel = process.platform === 'darwin' ? '⌘⇧K' : 'Ctrl+Shift+K';
  return Menu.buildFromTemplate([
    {
      label: tr('Toggle Task Hub', '打开 / 隐藏任务中心'),
      click: () => {
        void toggleWorkspaceWindow();
      },
    },
    {
      label: tr(`New Task (${shortcutLabel})`, `新建结绳任务 (${shortcutLabel})`),
      click: () => {
        void openCreateWindow();
      },
    },
    {
      label:
        openTaskCount > 0
          ? tr(`Close All Task Windows (${openTaskCount})`, `关闭所有任务窗口 (${openTaskCount})`)
          : tr('Close All Task Windows', '关闭所有任务窗口'),
      enabled: openTaskCount > 0,
      click: () => {
        closeAllTaskWindows();
      },
    },
    {
      label: tr('Pin Task Hub', '置顶任务中心窗口'),
      type: 'checkbox',
      checked: workspacePinned,
      click: (menuItem) => {
        setWorkspacePinned(menuItem.checked);
      },
    },
    { type: 'separator' },
    {
      label: tr('Cord Opacity', '绳结透明度'),
      submenu: [0.25, 0.5, 0.75, 1.0].map((val) => ({
        label: `${Math.round(val * 100)}%`,
        click: () => sendActionToWindow(cordWindow, { type: 'set-cord-opacity', value: val }),
      })),
    },
    {
      label: tr('Dock Edge', '停靠边缘'),
      submenu: [
        {
          label: tr('Dock Right', '停靠右侧'),
          type: 'radio',
          checked: currentDockEdge === 'right',
          click: () => applyDockEdge('right'),
        },
        {
          label: tr('Dock Left', '停靠左侧'),
          type: 'radio',
          checked: currentDockEdge === 'left',
          click: () => applyDockEdge('left'),
        },
      ],
    },
    { type: 'separator' },
    {
      label: tr('Copy MCP Config', '复制 MCP 配置'),
      click: () => {
        void copyMcpConfigToClipboard();
      },
    },
    { type: 'separator' },
    {
      label: tr('Quit Knotty', '退出 Knotty'),
      click: () => app.quit(),
    },
  ]);
}

function refreshTrayMenu(): void {
  if (tray) {
    tray.setContextMenu(buildTrayMenu());
  }
}

function applyDockEdge(dockEdge: DockEdge, cordY?: number): {
  dockEdge: DockEdge;
  cordY: number;
  cordX: number | null;
} {
  currentDockEdge = dockEdge;
  if (typeof cordY === 'number' && Number.isFinite(cordY)) {
    currentCordY = cordY;
  }
  const display =
    cordWindow && !cordWindow.isDestroyed()
      ? screen.getDisplayMatching(cordWindow.getBounds())
      : screen.getPrimaryDisplay();

  const bounds = computeAnchoredCordBounds(currentDockEdge, currentCordY, display);
  currentCordY = bounds.clampedCordY;

  if (cordWindow && !cordWindow.isDestroyed()) {
    cordWindow.setSize(bounds.width, bounds.height);
    animateCordWindowTo(bounds.x, bounds.y);
  }
  refreshTrayMenu();
  sendMainAction({
    type: 'set-dock-edge',
    dockEdge: currentDockEdge,
    cordY: currentCordY,
  });
  return { dockEdge: currentDockEdge, cordY: currentCordY, cordX: null };
}

function registerShortcut(accelerator: string): boolean {
  try {
    globalShortcut.unregisterAll();
    const ok = globalShortcut.register(accelerator, () => {
      void openCreateWindow();
    });
    if (ok) {
      activeShortcut = accelerator;
    }
    return ok;
  } catch {
    return false;
  }
}

async function createCordWindow(): Promise<void> {
  // Read initial dock preference from daemon if running
  const remoteState = await httpGetJson<{
    settings?: {
      dockEdge?: DockEdge;
      cordY?: number;
      globalShortcut?: string;
      panelWidthMode?: PanelWidthMode;
      language?: AppLanguage;
    };
  }>(`${DAEMON_URL}/api/state`, 700);
  if (remoteState?.settings?.dockEdge === 'left' || remoteState?.settings?.dockEdge === 'right') {
    currentDockEdge = remoteState.settings.dockEdge;
  }
  if (remoteState?.settings?.language === 'zh-CN' || remoteState?.settings?.language === 'en') {
    currentLanguage = remoteState.settings.language;
  }
  if (typeof remoteState?.settings?.cordY === 'number') {
    currentCordY = remoteState.settings.cordY;
  }
  if (
    typeof remoteState?.settings?.globalShortcut === 'string' &&
    remoteState.settings.globalShortcut.trim()
  ) {
    activeShortcut = remoteState.settings.globalShortcut.trim();
  }

  const initialBounds = computeAnchoredCordBounds(currentDockEdge, currentCordY);
  currentCordY = initialBounds.clampedCordY;

  cordWindow = new BrowserWindow({
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  cordWindow.setAlwaysOnTop(true, 'floating');
  try {
    cordWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // non-macOS platforms may not support visibleOnFullScreen
  }

  // Start click-through on transparent empty canvas; cord renderer toggles dynamically on hover
  cordWindow.setIgnoreMouseEvents(true, { forward: true });

  cordWindow.webContents.once('did-finish-load', () => {
    sendOpenTasksToWindow(cordWindow, getOpenTaskIds());
  });

  await loadSurfaceUrl(cordWindow, 'cord');

  cordWindow.on('closed', () => {
    cordWindow = null;
  });
}

function registerIpcHandlers(): void {
  ipcMain.on('knotty:set-ignore-mouse-events', (event, ignore: boolean) => {
    const senderWin = BrowserWindow.fromWebContents(event.sender);
    if (!cordWindow || cordWindow.isDestroyed() || senderWin !== cordWindow) return;
    cordWindow.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
  });

  ipcMain.handle(
    'knotty:drag-start',
    (_event, payload: { screenX: number; screenY: number }) => {
      if (!cordWindow || cordWindow.isDestroyed()) return;
      const [winX, winY] = cordWindow.getPosition();
      dragSession = {
        startScreenX: payload.screenX,
        startScreenY: payload.screenY,
        startWinX: winX,
        startWinY: winY,
      };
      cordWindow.setIgnoreMouseEvents(false);
    },
  );

  ipcMain.on('knotty:drag-move', (_event, payload: { screenX: number; screenY: number }) => {
    if (!cordWindow || cordWindow.isDestroyed() || !dragSession) return;
    const nextX = Math.round(dragSession.startWinX + (payload.screenX - dragSession.startScreenX));
    const nextY = Math.round(dragSession.startWinY + (payload.screenY - dragSession.startScreenY));
    cordWindow.setPosition(nextX, nextY);
  });

  ipcMain.handle('knotty:drag-end', () => {
    dragSession = null;
    if (!cordWindow || cordWindow.isDestroyed()) {
      return { dockEdge: currentDockEdge, cordY: currentCordY, cordX: null };
    }

    const bounds = cordWindow.getBounds();
    const centerX = bounds.x + bounds.width / 2;
    const display = screen.getDisplayMatching(bounds);
    const { workArea } = display;

    const distLeft = Math.abs(centerX - workArea.x);
    const distRight = Math.abs(workArea.x + workArea.width - centerX);
    const snappedEdge: DockEdge = distLeft < distRight ? 'left' : 'right';

    const nextCordY = Math.max(0, bounds.y - workArea.y);
    const anchored = computeAnchoredCordBounds(snappedEdge, nextCordY, display);

    currentDockEdge = snappedEdge;
    currentCordY = anchored.clampedCordY;
    animateCordWindowTo(anchored.x, anchored.y);
    refreshTrayMenu();

    return {
      dockEdge: currentDockEdge,
      cordY: currentCordY,
      cordX: null,
    };
  });

  ipcMain.handle(
    'knotty:set-dock-edge',
    (_event, payload: { dockEdge: DockEdge; cordY?: number }) => {
      const edge: DockEdge = payload?.dockEdge === 'left' ? 'left' : 'right';
      return applyDockEdge(edge, payload?.cordY);
    },
  );

  ipcMain.on('knotty:set-window-height', (event, rawDesiredHeight: number) => {
    const senderWin = BrowserWindow.fromWebContents(event.sender);
    if (!cordWindow || cordWindow.isDestroyed() || senderWin !== cordWindow || dragSession) return;
    if (typeof rawDesiredHeight !== 'number' || !Number.isFinite(rawDesiredHeight)) {
      return;
    }
    currentDesiredCordHeight = Math.max(CORD_WINDOW_MIN_HEIGHT, Math.round(rawDesiredHeight));
    const currentBounds = cordWindow.getBounds();
    const display = screen.getDisplayMatching(currentBounds);
    const anchored = computeAnchoredCordBounds(
      currentDockEdge,
      currentCordY,
      display,
      currentDesiredCordHeight,
    );
    if (
      Math.abs(currentBounds.height - anchored.height) >= 2 ||
      Math.abs(currentBounds.y - anchored.y) >= 2 ||
      Math.abs(currentBounds.width - anchored.width) >= 2
    ) {
      cordWindow.setBounds({
        x: anchored.x,
        y: anchored.y,
        width: anchored.width,
        height: anchored.height,
      });
    }
  });

  ipcMain.on('knotty:set-panel-width-mode', (_event, _rawMode: PanelWidthMode) => {
    // Compact Task Hub keeps its clean 460×600 default dimensions (freely resizable by user);
    // individual tasks open in dedicated 680×580 resizable OS windows.
  });

  ipcMain.handle(
    'knotty:open-workspace-window',
    async (_event, options?: OpenWorkspaceOptions) => {
      await openWorkspaceWindow(options);
    },
  );

  ipcMain.handle('knotty:toggle-workspace-window', async () => {
    return toggleWorkspaceWindow();
  });

  ipcMain.handle('knotty:close-workspace-window', () => {
    closeWorkspaceWindow();
  });

  ipcMain.handle('knotty:set-workspace-pinned', (_event, pinned: boolean) => {
    return setWorkspacePinned(Boolean(pinned));
  });

  ipcMain.handle('knotty:get-workspace-pinned', () => {
    return workspacePinned;
  });

  // Standalone New Task window — works completely independently whether or not Task Hub is open
  ipcMain.handle('window:open-create', async () => {
    await openCreateWindow();
  });

  ipcMain.handle('knotty:open-create-window', async () => {
    await openCreateWindow();
  });

  ipcMain.handle('window:close-create', () => {
    closeCreateWindow();
  });

  ipcMain.handle('knotty:close-create-window', () => {
    closeCreateWindow();
  });

  // Per-Task Independent Window Registry IPC
  ipcMain.handle('window:open-task', async (_event, taskId: string) => {
    await openTaskWindow(taskId);
  });

  ipcMain.handle('window:close-task', (_event, taskId: string) => {
    closeTaskWindow(taskId);
  });

  ipcMain.handle(
    'window:set-task-pin',
    (
      _event,
      taskIdOrPayload: string | { taskId: string; pinned: boolean },
      maybePinned?: boolean,
    ) => {
      if (typeof taskIdOrPayload === 'object' && taskIdOrPayload !== null) {
        return setTaskWindowPinned(taskIdOrPayload.taskId, Boolean(taskIdOrPayload.pinned));
      }
      return setTaskWindowPinned(taskIdOrPayload, Boolean(maybePinned));
    },
  );

  ipcMain.handle('window:get-task-pin', (_event, taskId: string) => {
    const cleanId = String(taskId ?? '').trim();
    return Boolean(cleanId && taskWindowPinned.get(cleanId));
  });

  ipcMain.handle('window:get-open-tasks', () => {
    return getOpenTaskIds();
  });

  ipcMain.handle('window:close-all-tasks', () => {
    closeAllTaskWindows();
  });

  ipcMain.handle('knotty:notify-task-created', async (_event, taskId: string) => {
    closeCreateWindow();
    if (taskId && typeof taskId === 'string') {
      await openTaskWindow(taskId);
    }
  });

  ipcMain.on('knotty:set-language', (_event, lang: AppLanguage) => {
    applyLanguage(lang === 'zh-CN' ? 'zh-CN' : 'en');
  });

  ipcMain.handle('knotty:pick-directory', async (event, defaultPath?: string) => {
    const ownerWindow =
      BrowserWindow.fromWebContents(event.sender) ??
      workspaceWindow ??
      createWindow ??
      cordWindow;
    if (!ownerWindow || ownerWindow.isDestroyed()) return null;
    if (ownerWindow === cordWindow) {
      ownerWindow.setIgnoreMouseEvents(false);
    }
    const result = await dialog.showOpenDialog(ownerWindow, {
      title: tr('Select Working Directory', '选择任务工作目录'),
      defaultPath: defaultPath && defaultPath.trim() ? defaultPath : undefined,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0];
  });

  ipcMain.handle('knotty:copy-text', (_event, text: string) => {
    clipboard.writeText(String(text ?? ''));
    return true;
  });

  ipcMain.handle('knotty:set-global-shortcut', (_event, accelerator: string) => {
    if (!accelerator || typeof accelerator !== 'string') return false;
    return registerShortcut(accelerator.trim());
  });

  ipcMain.handle('knotty:get-env', () => ({
    isElectron: true,
    platform: process.platform,
    daemonUrl: DAEMON_URL,
    wsUrl: DAEMON_WS_URL,
    repoRoot: resolveRepoRoot(),
  }));
}

function setupTray(): void {
  const icon = createTrayKnotIcon();
  tray = new Tray(icon);
  tray.setToolTip(tr('Knotty', 'Knotty — 结绳记事'));
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', () => {
    if (process.platform !== 'darwin') {
      void toggleWorkspaceWindow();
    }
  });
}

// Keep Knotty visible in the macOS Dock so all open Task / Workspace / Composer windows
// appear in Dock right-click menus, Mission Control, ⌘Tab, and native ⌘~ window cycling!

const singleInstanceLock = app.requestSingleInstanceLock();
if (!singleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (cordWindow && !cordWindow.isDestroyed()) {
      cordWindow.show();
    }
    void openWorkspaceWindow();
  });

  void app.whenReady().then(async () => {
    await ensureLocalDaemon();
    registerIpcHandlers();
    await createCordWindow();
    setupTray();
    registerShortcut(activeShortcut);
    // Open the independent workspace panel on startup so the user sees both the floating cord & workspace
    await openWorkspaceWindow();

    screen.on('display-metrics-changed', () => {
      applyDockEdge(currentDockEdge, currentCordY);
      if (workspaceWindow && !workspaceWindow.isDestroyed() && workspaceWindow.isVisible()) {
        const bounds = workspaceWindow.getBounds();
        const display = screen.getDisplayMatching(bounds);
        const clamped = clampBoundsToWorkArea(
          bounds,
          display,
          WORKSPACE_MIN_WIDTH,
          WORKSPACE_MIN_HEIGHT,
        );
        workspaceWindow.setBounds(clamped);
        lastWorkspaceBounds = clamped;
      }
      for (const win of taskWindows.values()) {
        if (!win.isDestroyed() && win.isVisible()) {
          const bounds = win.getBounds();
          const display = screen.getDisplayMatching(bounds);
          const clamped = clampBoundsToWorkArea(
            bounds,
            display,
            TASK_WINDOW_MIN_WIDTH,
            TASK_WINDOW_MIN_HEIGHT,
          );
          win.setBounds(clamped);
        }
      }
    });
  });

  app.on('activate', () => {
    const visibleTaskWin = Array.from(taskWindows.values()).find(
      (win) => !win.isDestroyed() && win.isVisible(),
    );
    if (visibleTaskWin) {
      visibleTaskWin.show();
      visibleTaskWin.focus();
      return;
    }
    if (workspaceWindow && !workspaceWindow.isDestroyed() && workspaceWindow.isVisible()) {
      workspaceWindow.show();
      workspaceWindow.focus();
      return;
    }
    if (createWindow && !createWindow.isDestroyed() && createWindow.isVisible()) {
      createWindow.show();
      createWindow.focus();
      return;
    }
    void openWorkspaceWindow();
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });

  app.on('before-quit', () => {
    isQuitting = true;
    stopManagedDaemon();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
