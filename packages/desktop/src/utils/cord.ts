import {
  ANTIGRAVITY_DESKTOP_MCP_TARGET_ID,
  CORD_OPACITY_MAX,
  CORD_OPACITY_MIN,
  PANEL_OPACITY_MAX,
  PANEL_OPACITY_MIN,
  extractMcpClientType,
  parseWorkspaceDefaultAgent,
  type AgentActivityState,
  type AgentCapabilitySpec,
  type AgentModelOption,
  type AgentOptionChoice,
  type AgentProfile,
  type AgentRun,
  type AgentTarget,
  type AppLanguage,
  type AppearanceSettings,
  type ConnectedAgent,
  type KnotLayout,
  type Task,
  type TaskProgressMilestoneSource,
  type TaskScreenResponse,
  type WorkspacePreset,
} from '@knotty/shared';
import {
  formatRelativeTimeLocalized,
  getActivityBannerTitle,
  getActivityLabel,
  getActivityPillLabel,
  getAntigravityDesktopLabel,
  getExtraFlagShortLabel,
  getLocalizedMilestoneSourceLabel,
  resolveLanguage,
} from './i18n';

export type CordKnotKind =
  | 'tight-knot'
  | 'open-loop'
  | 'accent-tie'
  | 'active-weave'
  | 'paused-loop'
  | 'failed-knot';

export interface TaskVisualMeta {
  knotKind: CordKnotKind;
  statusLabel: string;
  statusLabelEn: string;
  statusLabelZh: string;
  agentLabel: string | null;
  accentColor: string;
  isHighPriority: boolean;
}

export type AgentActivityTone = 'indigo' | 'amber' | 'emerald' | 'muted';

export interface AgentActivityMeta {
  activity: AgentActivityState;
  label: string;
  labelZh: string;
  labelEn: string;
  pillLabel: string;
  pillLabelEn: string;
  pillLabelZh: string;
  detailBannerTitle: string;
  detailBannerTitleEn: string;
  detailBannerTitleZh: string;
  symbol: string;
  tone: AgentActivityTone;
  color: string;
  shouldPulse: boolean;
}

export function getAgentActivityMeta(
  activity: AgentActivityState | null | undefined,
  lang: AppLanguage = 'en',
): AgentActivityMeta {
  const resolved = resolveLanguage(lang);
  switch (activity) {
    case 'working':
      return {
        activity: 'working',
        label: getActivityLabel('working', resolved),
        labelZh: '执行中',
        labelEn: 'Working',
        pillLabel: getActivityPillLabel('working', resolved),
        pillLabelEn: '● Working',
        pillLabelZh: '● 执行中',
        detailBannerTitle: getActivityBannerTitle('working', resolved),
        detailBannerTitleEn: 'Working',
        detailBannerTitleZh: '内部执行中',
        symbol: '●',
        tone: 'indigo',
        color: '#4F6BF0',
        shouldPulse: true,
      };
    case 'needs_input':
      return {
        activity: 'needs_input',
        label: getActivityLabel('needs_input', resolved),
        labelZh: '待你回答',
        labelEn: 'Needs Input',
        pillLabel: getActivityPillLabel('needs_input', resolved),
        pillLabelEn: '? Needs Input',
        pillLabelZh: '? 待你回答',
        detailBannerTitle: getActivityBannerTitle('needs_input', resolved),
        detailBannerTitleEn: 'Waiting for Input',
        detailBannerTitleZh: '等待你的回答',
        symbol: '?',
        tone: 'amber',
        color: '#E08B1A',
        shouldPulse: true,
      };
    case 'turn_completed':
      return {
        activity: 'turn_completed',
        label: getActivityLabel('turn_completed', resolved),
        labelZh: '已跑完',
        labelEn: 'Done',
        pillLabel: getActivityPillLabel('turn_completed', resolved),
        pillLabelEn: '✓ Done',
        pillLabelZh: '✓ 已跑完',
        detailBannerTitle: getActivityBannerTitle('turn_completed', resolved),
        detailBannerTitleEn: 'Turn Completed',
        detailBannerTitleZh: '本轮已跑完',
        symbol: '✓',
        tone: 'emerald',
        color: '#168447',
        shouldPulse: false,
      };
    case 'idle':
    default:
      return {
        activity: 'idle',
        label: getActivityLabel('idle', resolved),
        labelZh: '待命',
        labelEn: 'Idle',
        pillLabel: getActivityPillLabel('idle', resolved),
        pillLabelEn: 'Idle',
        pillLabelZh: '待命',
        detailBannerTitle: getActivityBannerTitle('idle', resolved),
        detailBannerTitleEn: 'Idle',
        detailBannerTitleZh: '待命',
        symbol: '○',
        tone: 'muted',
        color: '#8A92A3',
        shouldPulse: false,
      };
  }
}

export function getEffectiveAgentActivity(
  task: Pick<Task, 'status' | 'agentActivity'>,
): AgentActivityState {
  if (task.status === 'completed' || task.status === 'failed') {
    return 'idle';
  }
  return task.agentActivity ?? 'idle';
}

export function formatShortSessionId(id: string | null | undefined): string | null {
  const trimmed = id?.trim();
  if (!trimmed) return null;
  return trimmed.length <= 8 ? trimmed : trimmed.slice(0, 8);
}

export function formatMilestoneTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  const hh = String(parsed.getHours()).padStart(2, '0');
  const mm = String(parsed.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function getMilestoneSourceLabel(
  source: TaskProgressMilestoneSource,
  lang: AppLanguage = 'en',
): string {
  return getLocalizedMilestoneSourceLabel(source, lang);
}

export function resolveSessionAgentLabel(
  task: Pick<Task, 'agentTarget' | 'sessionProfileId'>,
  profiles: readonly AgentProfile[],
  connectedAgents: readonly ConnectedAgent[],
): string | null {
  const profileId = task.sessionProfileId?.trim();
  if (profileId) {
    const profile = profiles.find((p) => p.id === profileId);
    return compactAgentDisplayLabel(profile?.name ?? profileId);
  }
  return compactAgentDisplayLabel(resolveAgentTargetLabel(task, profiles, connectedAgents));
}

export function hasLiveTmuxAttachment(
  task: Pick<Task, 'activeRunId'>,
  latestRun: Pick<AgentRun, 'id' | 'status' | 'tmuxWindowId'> | undefined,
  screenData?: Pick<TaskScreenResponse, 'available' | 'paneDead'> | null,
): boolean {
  if (!latestRun?.tmuxWindowId) return false;
  if (screenData && (!screenData.available || screenData.paneDead)) return false;
  if (latestRun.status === 'running' || latestRun.status === 'paused') {
    return true;
  }
  return Boolean(task.activeRunId && task.activeRunId === latestRun.id);
}

export function clampOpacity(
  value: number,
  min = CORD_OPACITY_MIN,
  max = CORD_OPACITY_MAX,
): number {
  if (!Number.isFinite(value)) return min;
  const clamped = Math.max(min, Math.min(max, value));
  return Math.round(clamped * 100) / 100;
}

export function stepOpacity(
  current: number,
  deltaSteps: number,
  stepSize = 0.05,
  min = CORD_OPACITY_MIN,
  max = CORD_OPACITY_MAX,
): number {
  return clampOpacity(current + deltaSteps * stepSize, min, max);
}

export function computeEffectiveCordOpacity(
  settings: Pick<
    AppearanceSettings,
    'cordOpacity' | 'hoverOpacityBoost' | 'hoverOpacityTarget'
  >,
  options: { isHovering: boolean; isExpanded: boolean; isDragging?: boolean },
): number {
  const base = clampOpacity(settings.cordOpacity, CORD_OPACITY_MIN, CORD_OPACITY_MAX);
  if (options.isDragging) {
    return clampOpacity(Math.max(base, settings.hoverOpacityTarget), CORD_OPACITY_MIN, CORD_OPACITY_MAX);
  }
  if (options.isHovering && settings.hoverOpacityBoost) {
    return clampOpacity(
      Math.max(base, settings.hoverOpacityTarget),
      CORD_OPACITY_MIN,
      CORD_OPACITY_MAX,
    );
  }
  return base;
}

export function computeEffectivePanelOpacity(
  settings: Pick<AppearanceSettings, 'panelOpacity'>,
): number {
  return clampOpacity(settings.panelOpacity, PANEL_OPACITY_MIN, PANEL_OPACITY_MAX);
}

export function getCordKnotKind(task: Pick<Task, 'status' | 'priority'>): CordKnotKind {
  switch (task.status) {
    case 'completed':
      return 'tight-knot';
    case 'in_progress':
      return 'active-weave';
    case 'paused':
      return 'paused-loop';
    case 'failed':
      return 'failed-knot';
    case 'pending':
    default:
      return task.priority === 'high' ? 'accent-tie' : 'open-loop';
  }
}

/**
 * Returns true whenever the knot on the braided cord should weave the coral-red
 * priority thread (for all statuses: pending, running, paused, completed, failed).
 */
export function hasHighPriorityCordThread(task: Pick<Task, 'priority'>): boolean {
  return task.priority === 'high';
}

/**
 * Returns true when secondary surfaces (hover bubble, compact task hub row, task detail header)
 * should display a coral-red `红绳` companion badge alongside the primary status label.
 * Pending high-priority tasks already display `高优` / `Priority` (`accent-tie`), so only
 * non-`accent-tie` high-priority tasks need the companion micro-badge.
 */
export function shouldShowInlineRedThreadBadge(
  task: Pick<Task, 'status' | 'priority'>,
): boolean {
  return task.priority === 'high' && getCordKnotKind(task) !== 'accent-tie';
}

export function resolveDefaultAgentTarget(
  task: Pick<Task, 'agentTarget' | 'workingDir'>,
  workspaces: readonly WorkspacePreset[],
  profiles: readonly AgentProfile[],
  connectedAgents: readonly ConnectedAgent[],
): AgentTarget | null {
  if (task.agentTarget.kind !== 'none') {
    return task.agentTarget;
  }

  if (task.workingDir) {
    const normalizedDir = task.workingDir.trim().replace(/\/+$/, '');
    const matchedWorkspace = workspaces.find(
      (ws) => ws.path.trim().replace(/\/+$/, '') === normalizedDir && ws.defaultAgentProfileId,
    );
    if (matchedWorkspace?.defaultAgentProfileId) {
      const parsed = parseWorkspaceDefaultAgent(matchedWorkspace.defaultAgentProfileId);
      if (parsed.kind !== 'none') {
        return parsed;
      }
    }
  }

  const preferredCli =
    profiles.find((p) => p.detected && p.id !== 'shell') ??
    profiles.find((p) => p.detected);
  if (preferredCli) {
    return { kind: 'cli', profileId: preferredCli.id };
  }

  const onlineMcp = connectedAgents.find((a) => a.status !== 'disconnected');
  if (onlineMcp) {
    return { kind: 'mcp', agentId: onlineMcp.id };
  }

  if (profiles[0]) {
    return { kind: 'cli', profileId: profiles[0].id };
  }

  return null;
}

export function resolveAgentTargetLabel(
  task: Pick<Task, 'agentTarget'>,
  profiles: readonly AgentProfile[],
  connectedAgents: readonly ConnectedAgent[],
  lang: AppLanguage = 'en',
): string | null {
  const target = task.agentTarget;
  if (target.kind === 'none') {
    return null;
  }
  if (target.kind === 'cli') {
    const profileId = target.profileId;
    const profile = profiles.find((p) => p.id === profileId);
    return profile?.name ?? profileId;
  }
  const agentId = target.agentId;
  if (agentId === ANTIGRAVITY_DESKTOP_MCP_TARGET_ID) {
    return getAntigravityDesktopLabel(lang, false);
  }
  const clientType = extractMcpClientType(agentId);
  if (clientType) {
    return `${clientType} (MCP)`;
  }
  const agent = connectedAgents.find((a) => a.id === agentId);
  return agent?.name ?? agentId;
}

export function getTaskVisualMeta(
  task: Pick<Task, 'status' | 'priority' | 'agentTarget'>,
  profiles: readonly AgentProfile[] = [],
  connectedAgents: readonly ConnectedAgent[] = [],
  lang: AppLanguage = 'en',
): TaskVisualMeta {
  const resolved = resolveLanguage(lang);
  const knotKind = getCordKnotKind(task);
  const isHighPriority = task.priority === 'high';
  const agentLabel = resolveAgentTargetLabel(task, profiles, connectedAgents, resolved);
  const agentLabelEn = resolveAgentTargetLabel(task, profiles, connectedAgents, 'en');
  const agentLabelZh = resolveAgentTargetLabel(task, profiles, connectedAgents, 'zh-CN');

  switch (knotKind) {
    case 'tight-knot': {
      const statusLabelEn = 'Completed';
      const statusLabelZh = '已打结';
      return {
        knotKind,
        statusLabel: resolved === 'zh-CN' ? statusLabelZh : statusLabelEn,
        statusLabelEn,
        statusLabelZh,
        agentLabel,
        accentColor: '#3B4255',
        isHighPriority,
      };
    }
    case 'active-weave': {
      const statusLabelEn = agentLabelEn ? `Running · ${agentLabelEn}` : 'Running';
      const statusLabelZh = agentLabelZh ? `执行中 · ${agentLabelZh}` : '执行中';
      return {
        knotKind,
        statusLabel: resolved === 'zh-CN' ? statusLabelZh : statusLabelEn,
        statusLabelEn,
        statusLabelZh,
        agentLabel,
        accentColor: '#4F6BF0',
        isHighPriority,
      };
    }
    case 'paused-loop': {
      const statusLabelEn = agentLabelEn ? `Paused · ${agentLabelEn}` : 'Paused';
      const statusLabelZh = agentLabelZh ? `已暂停 · ${agentLabelZh}` : '已暂停';
      return {
        knotKind,
        statusLabel: resolved === 'zh-CN' ? statusLabelZh : statusLabelEn,
        statusLabelEn,
        statusLabelZh,
        agentLabel,
        accentColor: '#D98A2B',
        isHighPriority,
      };
    }
    case 'failed-knot': {
      const statusLabelEn = 'Failed';
      const statusLabelZh = '执行失败';
      return {
        knotKind,
        statusLabel: resolved === 'zh-CN' ? statusLabelZh : statusLabelEn,
        statusLabelEn,
        statusLabelZh,
        agentLabel,
        accentColor: '#D13B3B',
        isHighPriority,
      };
    }
    case 'accent-tie': {
      const statusLabelEn = 'Priority';
      const statusLabelZh = '红绳重点';
      return {
        knotKind,
        statusLabel: resolved === 'zh-CN' ? statusLabelZh : statusLabelEn,
        statusLabelEn,
        statusLabelZh,
        agentLabel,
        accentColor: '#DF5A49',
        isHighPriority,
      };
    }
    case 'open-loop':
    default: {
      const statusLabelEn = 'Pending';
      const statusLabelZh = '待办';
      return {
        knotKind,
        statusLabel: resolved === 'zh-CN' ? statusLabelZh : statusLabelEn,
        statusLabelEn,
        statusLabelZh,
        agentLabel,
        accentColor: '#8B7960',
        isHighPriority,
      };
    }
  }
}

/**
 * Orders tasks along the braided cord and inside the floating card so every
 * task row aligns 1-to-1 with its knot and metallic eyelet.
 * - 'settled-bottom' (default): active / paused / failed / high-priority / pending tasks
 *   stay surfaced at the TOP, while completed tight knots settle neatly at the BOTTOM.
 * - 'settled-top': completed tight knots settle cleanly at the top,
 *   followed by active/paused/failed work, then open pending loops in order.
 * - 'chronological': preserves explicit task order / creation timestamp.
 */
export function sortTasksForCord(tasks: readonly Task[], knotLayout: KnotLayout): Task[] {
  const copy = [...tasks];
  if (knotLayout === 'chronological') {
    return copy.sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order;
      return a.createdAt.localeCompare(b.createdAt);
    });
  }

  const bucket = (task: Task): number => {
    if (knotLayout === 'settled-bottom') {
      if (task.status === 'in_progress') return 0;
      if (task.status === 'paused') return 1;
      if (task.status === 'failed') return 2;
      if (task.status === 'pending') return task.priority === 'high' ? 3 : 4;
      return 5;
    }
    if (task.status === 'completed') return 0;
    if (task.status === 'in_progress') return 1;
    if (task.status === 'paused') return 2;
    if (task.status === 'failed') return 3;
    return task.priority === 'high' ? 4 : 5;
  };

  return copy.sort((a, b) => {
    const ba = bucket(a);
    const bb = bucket(b);
    if (ba !== bb) return ba - bb;
    if (a.order !== b.order) return a.order - b.order;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/**
 * Computes the natural vertical SVG height of the collapsed braided cord so it
 * lengthens organically as knots accumulate instead of staying rigidly clipped.
 */
export function computeCollapsedCordHeight(
  tasks: readonly Pick<Task, 'status' | 'priority'>[],
): number {
  if (tasks.length === 0) {
    return 224;
  }
  let cursorY = 74;
  let lastKnotY = 74;
  for (const task of tasks) {
    lastKnotY = cursorY;
    const kind = getCordKnotKind(task);
    cursorY += kind === 'tight-knot' ? 34 : 46;
  }
  const tasselStartY = Math.max(lastKnotY + 42, 168);
  return tasselStartY + 56;
}

export function formatDirBasename(dirPath: string | null | undefined): string {
  if (!dirPath) return '';
  const trimmed = dirPath.trim().replace(/\/+$/, '');
  if (!trimmed) return '/';
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? trimmed;
}

export function formatRelativeTime(
  iso: string,
  nowMs = Date.now(),
  lang: AppLanguage = 'en',
): string {
  return formatRelativeTimeLocalized(iso, lang, nowMs);
}

export type TaskFilterMode = 'all' | 'pending' | 'active' | 'completed';

export function filterTasksByMode(tasks: readonly Task[], mode: TaskFilterMode): Task[] {
  switch (mode) {
    case 'pending':
      return tasks.filter((t) => t.status === 'pending' || t.status === 'failed');
    case 'active':
      return tasks.filter((t) => t.status === 'in_progress' || t.status === 'paused');
    case 'completed':
      return tasks.filter((t) => t.status === 'completed');
    case 'all':
    default:
      return [...tasks];
  }
}

const LEGACY_EFFORT_SUFFIXES: ReadonlyArray<{ suffix: string; label: string }> = [
  { suffix: '-xhigh', label: 'XHigh' },
  { suffix: '-medium', label: 'Medium' },
  { suffix: '-high', label: 'High' },
  { suffix: '-low', label: 'Low' },
  { suffix: '-max', label: 'Max' },
];

export function splitLegacyEffortSuffix(
  modelValue: string,
): { base: string; effort: string; effortLabel: string } | null {
  const lower = modelValue.toLowerCase();
  for (const entry of LEGACY_EFFORT_SUFFIXES) {
    if (lower.endsWith(entry.suffix) && modelValue.length > entry.suffix.length) {
      return {
        base: modelValue.slice(0, -entry.suffix.length),
        effort: entry.suffix.slice(1),
        effortLabel: entry.label,
      };
    }
  }
  return null;
}

export function resolveModelOption(
  modelValue: string | null | undefined,
  spec: AgentCapabilitySpec | null | undefined,
): AgentModelOption | undefined {
  if (!spec) return undefined;
  const effModel = modelValue || spec.defaultModel || null;
  if (!effModel) return undefined;
  const direct = spec.models.find((m) => m.value === effModel);
  if (direct) return direct;
  const split = splitLegacyEffortSuffix(effModel);
  if (split) {
    return spec.models.find((m) => m.value === split.base);
  }
  return undefined;
}

export function isFixedEffortModel(
  modelValue: string | null | undefined,
  spec: AgentCapabilitySpec | null | undefined,
): boolean {
  const modelOpt = resolveModelOption(modelValue, spec);
  return Array.isArray(modelOpt?.supportedEfforts) && modelOpt.supportedEfforts.length === 0;
}

export function getAvailableEfforts(
  modelValue: string | null | undefined,
  spec: AgentCapabilitySpec | null | undefined,
): AgentOptionChoice[] {
  if (!spec) return [];
  const modelOpt = resolveModelOption(modelValue, spec);
  if (modelOpt && Array.isArray(modelOpt.supportedEfforts)) {
    if (modelOpt.supportedEfforts.length === 0) {
      return [];
    }
    const allowed = new Set(modelOpt.supportedEfforts);
    return spec.efforts.filter((e) => allowed.has(e.value));
  }
  return spec.efforts;
}

export function sanitizeEffortForModel(
  effort: string | null | undefined,
  modelValue: string | null | undefined,
  spec: AgentCapabilitySpec | null | undefined,
): string | null {
  if (!effort) return null;
  const modelOpt = resolveModelOption(modelValue, spec);
  if (modelOpt && Array.isArray(modelOpt.supportedEfforts)) {
    return modelOpt.supportedEfforts.includes(effort) ? effort : null;
  }
  return effort;
}

export function formatTaskModelLabel(
  rawModel: string,
  spec: AgentCapabilitySpec | null | undefined,
  hasExplicitEffort: boolean,
): string {
  const direct = spec?.models.find((m) => m.value === rawModel);
  if (direct) return direct.label;
  const split = splitLegacyEffortSuffix(rawModel);
  if (split) {
    const family = spec?.models.find((m) => m.value === split.base);
    if (family) {
      return hasExplicitEffort ? family.label : `${family.label} (${split.effortLabel})`;
    }
  }
  return rawModel;
}

export function compactAgentDisplayLabel(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  switch (trimmed.toLowerCase()) {
    case 'openai codex':
    case 'codex':
      return 'Codex';
    case 'claude code':
    case 'claude':
      return 'Claude';
    case 'antigravity (agy)':
    case 'antigravity cli':
    case 'antigravity session':
    case 'antigravity desktop':
    case 'antigravity':
    case 'antigravity 桌面端':
    case 'antigravity 桌面端 (mcp)':
    case 'antigravity (mcp)':
      return 'Antigravity';
    case 'gemini cli':
      return 'Gemini';
    case 'local shell':
      return 'Shell';
    default:
      return trimmed;
  }
}

const BOILERPLATE_PROGRESS_EXACT = new Set([
  'tied cleanly',
  'agent running...',
  'demo agent dispatched...',
  'resumed...',
  'paused by user',
  'paused by mcp agent',
  'resumed by mcp agent',
  'pause requested',
  'resume requested',
  'cancelled',
  'cancelled by user',
  'cancelled by mcp agent',
  'running openai codex',
  'running claude code',
  'running antigravity (agy)',
  'running gemini cli',
  'running local shell',
  '已停止任务追踪（tmux 终端保持打开）',
]);

export function isBoilerplateProgressNote(
  rawNote: string | null | undefined,
  status: Task['status'],
): boolean {
  if (status === 'failed') return false;
  const note = rawNote?.trim();
  if (!note) return true;
  const lower = note.toLowerCase();
  if (BOILERPLATE_PROGRESS_EXACT.has(lower)) return true;
  if (
    note.startsWith('正在 tmux 中启动') ||
    note.startsWith('正在 tmux 中续接') ||
    note.startsWith('正在 tmux 持久终端启动') ||
    note.startsWith('已在 tmux 持久终端')
  ) {
    return true;
  }
  if (note.startsWith('已向 ') && note.includes('对话发送任务')) return true;
  if (note.startsWith('已续接 ') && note.includes('历史对话')) return true;
  if (lower.startsWith('running ') && lower.includes(' in tmux')) return true;
  if (lower.startsWith('dispatched to ')) return true;
  return false;
}

export function substantiveProgressNote(
  rawNote: string | null | undefined,
  status: Task['status'],
): string | null {
  const trimmed = rawNote?.trim();
  if (!trimmed || isBoilerplateProgressNote(trimmed, status)) {
    return null;
  }
  return trimmed;
}

export interface InlineAgentOptionsSummary {
  workflow: string | null;
  details: string[];
}

export function formatInlineAgentOptionsSummary(
  opts: Task['agentOptions'] | null | undefined,
  spec: AgentCapabilitySpec | null | undefined,
  lang: AppLanguage = 'en',
): InlineAgentOptionsSummary {
  if (!opts) return { workflow: null, details: [] };
  const workflow = opts.workflow?.trim() || null;
  const details: string[] = [];
  if (opts.model) {
    details.push(formatTaskModelLabel(opts.model, spec, Boolean(opts.effort)));
  }
  if (opts.effort) {
    const label = spec?.efforts.find((e) => e.value === opts.effort)?.label ?? opts.effort;
    details.push(label);
  }
  if (opts.permissionMode) {
    const mode = spec?.modes.find((m) => m.value === opts.permissionMode);
    details.push(mode?.badge ?? mode?.label ?? opts.permissionMode);
  }
  if (opts.extraFlags) {
    for (const flag of opts.extraFlags) {
      if (!flag) continue;
      details.push(getExtraFlagShortLabel(flag, lang));
    }
  }
  return { workflow, details };
}

/**
 * Single-task accordion toggle: clicking a collapsed task expands ONLY that task
 * (automatically collapsing any other open task); clicking the already-expanded
 * task collapses it back to null.
 */
export function toggleExpandedTaskId(
  currentId: string | null,
  targetId: string,
): string | null {
  return currentId === targetId ? null : targetId;
}

/**
 * Ensures expandedTaskId never points to a deleted or cleared task.
 */
export function reconcileExpandedTaskId(
  currentId: string | null,
  tasks: readonly Pick<Task, 'id'>[],
): string | null {
  if (!currentId) return null;
  return tasks.some((t) => t.id === currentId) ? currentId : null;
}

export type AppSurfaceMode = 'combined' | 'cord' | 'workspace' | 'create' | 'task';

export interface ParsedAppRoute {
  surface: AppSurfaceMode;
  taskId: string | null;
  collapsed: boolean;
  opacityOpen: boolean;
  viewMode: 'tasks' | 'import' | 'mcp' | 'settings';
  initialTaskId: string | null;
  consoleOpen: boolean;
  createOpen: boolean;
  themeOverride: 'dark' | 'light' | null;
  dockOverride: 'left' | 'right' | null;
  cordOpacity: number | null;
  panelOpacity: number | null;
  hideChrome: boolean;
}

export function parseAppRoute(search: string): ParsedAppRoute {
  const params = new URLSearchParams(search);
  const rawView = params.get('view');
  const cordOpacityRaw = params.get('cordOpacity');
  const panelOpacityRaw = params.get('panelOpacity');

  const surface: AppSurfaceMode =
    rawView === 'cord' ||
    rawView === 'workspace' ||
    rawView === 'create' ||
    rawView === 'task'
      ? rawView
      : 'combined';

  const viewMode: 'tasks' | 'import' | 'mcp' | 'settings' =
    rawView === 'mcp' || rawView === 'settings' || rawView === 'import'
      ? rawView
      : params.get('panel') === 'mcp' ||
          params.get('panel') === 'settings' ||
          params.get('panel') === 'import'
        ? (params.get('panel') as 'import' | 'mcp' | 'settings')
        : 'tasks';

  const taskIdParam = params.get('taskId')?.trim() || null;

  return {
    surface,
    taskId: surface === 'task' ? taskIdParam : null,
    collapsed: params.get('collapsed') === '1',
    opacityOpen: params.get('opacity') === 'open',
    viewMode,
    initialTaskId: taskIdParam,
    consoleOpen: params.get('console') === 'open',
    createOpen: params.get('create') === 'open',
    themeOverride:
      params.get('theme') === 'dark' || params.get('theme') === 'light'
        ? (params.get('theme') as 'dark' | 'light')
        : null,
    dockOverride:
      params.get('dock') === 'left' || params.get('dock') === 'right'
        ? (params.get('dock') as 'left' | 'right')
        : null,
    cordOpacity: cordOpacityRaw !== null ? Number(cordOpacityRaw) : null,
    panelOpacity: panelOpacityRaw !== null ? Number(panelOpacityRaw) : null,
    hideChrome: params.get('chrome') === '0',
  };
}
