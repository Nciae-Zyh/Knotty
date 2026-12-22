import type {
  AgentActivityState,
  AppLanguage,
  TaskProgressMilestoneSource,
  TaskStatus,
} from '@knotty/shared';

export const DEFAULT_APP_LANGUAGE: AppLanguage = 'en';

export function resolveLanguage(lang: AppLanguage | null | undefined): AppLanguage {
  return lang === 'zh-CN' ? 'zh-CN' : 'en';
}

export function t(lang: AppLanguage | null | undefined, en: string, zh: string): string {
  return resolveLanguage(lang) === 'zh-CN' ? zh : en;
}

export function getAntigravityDesktopLabel(
  lang: AppLanguage | null | undefined = 'en',
  withMcpSuffix = false,
): string {
  if (withMcpSuffix) {
    return t(lang, 'Antigravity Desktop (MCP)', 'Antigravity 桌面端 (MCP)');
  }
  return t(lang, 'Antigravity Desktop', 'Antigravity 桌面端');
}

export function getActivityLabel(
  activity: AgentActivityState | null | undefined,
  lang: AppLanguage | null | undefined = 'en',
): string {
  switch (activity) {
    case 'working':
      return t(lang, 'Working', '执行中');
    case 'needs_input':
      return t(lang, 'Needs Input', '待你回答');
    case 'turn_completed':
      return t(lang, 'Done', '已跑完');
    case 'idle':
    default:
      return t(lang, 'Idle', '待命');
  }
}

export function getActivityPillLabel(
  activity: AgentActivityState | null | undefined,
  lang: AppLanguage | null | undefined = 'en',
): string {
  switch (activity) {
    case 'working':
      return t(lang, '● Working', '● 执行中');
    case 'needs_input':
      return t(lang, '? Needs Input', '? 待你回答');
    case 'turn_completed':
      return t(lang, '✓ Done', '✓ 已跑完');
    case 'idle':
    default:
      return t(lang, 'Idle', '待命');
  }
}

export function getActivityBannerTitle(
  activity: AgentActivityState | null | undefined,
  lang: AppLanguage | null | undefined = 'en',
): string {
  switch (activity) {
    case 'working':
      return t(lang, 'Working', '内部执行中');
    case 'needs_input':
      return t(lang, 'Waiting for Input', '等待你的回答');
    case 'turn_completed':
      return t(lang, 'Turn Completed', '本轮已跑完');
    case 'idle':
    default:
      return t(lang, 'Idle', '待命');
  }
}

export function getTaskStatusShortLabel(
  status: TaskStatus,
  isHighPriority: boolean,
  lang: AppLanguage | null | undefined = 'en',
): string {
  switch (status) {
    case 'completed':
      return t(lang, 'Done', '已完成');
    case 'in_progress':
      return t(lang, 'Running', '执行中');
    case 'paused':
      return t(lang, 'Paused', '已暂停');
    case 'failed':
      return t(lang, 'Failed', '失败');
    case 'pending':
    default:
      return isHighPriority ? t(lang, 'Priority', '高优') : t(lang, 'Pending', '待办');
  }
}

export function getLocalizedMilestoneSourceLabel(
  source: TaskProgressMilestoneSource,
  lang: AppLanguage | null | undefined = 'en',
): string {
  switch (source) {
    case 'terminal':
      return t(lang, 'Terminal', '终端');
    case 'session':
      return t(lang, 'Session', '会话');
    case 'mcp':
      return 'MCP';
    default:
      return source;
  }
}

export function getExtraFlagShortLabel(
  flag: string,
  lang: AppLanguage | null | undefined = 'en',
  fallback?: string,
): string {
  if (flag === '--search') return t(lang, 'Web', '联网');
  if (flag === '--worktree') return 'Worktree';
  if (flag === '--sandbox') return t(lang, 'Sandbox', '沙箱');
  return fallback ?? flag;
}

export function formatRelativeTimeLocalized(
  iso: string,
  lang: AppLanguage | null | undefined = 'en',
  nowMs = Date.now(),
): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 10) return t(lang, 'just now', '刚刚');
  if (diffSec < 60) return t(lang, `${diffSec}s ago`, `${diffSec}s 前`);
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t(lang, `${diffMin}m ago`, `${diffMin}m 前`);
  const diffHr = Math.floor(diffMin / 60);
  return t(lang, `${diffHr}h ago`, `${diffHr}h 前`);
}
