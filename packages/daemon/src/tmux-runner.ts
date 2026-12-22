import { execFile, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  DEFAULT_DAEMON_URL,
  buildMcpHttpUrl,
  formatPromptWithWorkflow,
  type AgentActivityState,
  type AgentLaunchOptions,
  type AgentProfile,
  type AgentRun,
  type Task,
  type TaskFocusResponse,
  type TaskScreenResponse,
  type UpdateTaskInput,
} from '@knotty/shared';
import {
  classifyAgentActivity,
  isBareShellCommand,
  type SessionFileActivityHint,
} from './agent-activity.js';
import { buildCliOptionArgs } from './agent-capabilities.js';
import {
  buildPromptForProfile,
  resolveValidatedWorkingDir,
  type AgentRunnerUrls,
  type CliControlResult,
  type CliDispatchOptions,
} from './agent-runner.js';
import { buildEnrichedPath, findExecutable } from './detect-agents.js';
import { badRequest, conflict, notFound } from './errors.js';
import {
  detectNewlyCreatedSessionId,
  readSessionFileActivityHint,
  snapshotKnownSessionIds,
  type SessionCaptureOptions,
} from './session-discovery.js';
import { appendTaskProgressMilestone, type KnottyStore } from './store.js';

const execFileAsync = promisify(execFile);

export const DEFAULT_TMUX_SESSION = 'knotty';
const DEFAULT_POLL_INTERVAL_MS = 900;
const DEFAULT_ACTIVITY_POLL_INTERVAL_MS = 3_000;
const DEFAULT_SESSION_CAPTURE_SCHEDULE_MS = [2_000, 5_000, 10_000, 20_000, 40_000];
const DEFAULT_STAGE2_POLL_INTERVAL_MS = 350;
const DEFAULT_STAGE2_TIMEOUT_MS = 25_000;
const MAX_OUTPUT_TAIL_LINES = 8;
const TMUX_PANE_COLS = '220';
const TMUX_PANE_ROWS = '50';

const ITERM2_APP_PATH = '/Applications/iTerm.app';
const ANTIGRAVITY_APP_PATH = '/Applications/Antigravity.app';

export const ITERM2_FOCUS_APPLESCRIPT = `
on run argv
  set tmuxBin to item 1 of argv
  set exactSession to item 2 of argv
  set windowTarget to item 3 of argv
  set targetTtys to {}
  if (count of argv) > 3 then
    set targetTtys to items 4 thru -1 of argv
  end if
  tell application "iTerm"
    activate
    if (count of targetTtys) > 0 then
      repeat with w in windows
        repeat with t in tabs of w
          repeat with s in sessions of t
            try
              set sTty to tty of s
              if targetTtys contains sTty then
                try
                  select t
                end try
                try
                  select s
                end try
                try
                  select w
                end try
                try
                  set index of w to 1
                end try
                return "reused"
              end if
            end try
          end repeat
        end repeat
      end repeat
    end if
    set attachCmd to (quoted form of tmuxBin) & " attach-session -t " & (quoted form of exactSession) & " \\\\; select-window -t " & (quoted form of windowTarget)
    create window with default profile command attachCmd
    return "created"
  end tell
end run
`.trim();

export const TERMINAL_FOCUS_APPLESCRIPT = `
on run argv
  set tmuxBin to item 1 of argv
  set exactSession to item 2 of argv
  set windowTarget to item 3 of argv
  set targetTtys to {}
  if (count of argv) > 3 then
    set targetTtys to items 4 thru -1 of argv
  end if
  tell application "Terminal"
    activate
    if (count of targetTtys) > 0 then
      repeat with w in windows
        repeat with t in tabs of w
          try
            set tTty to tty of t
            if targetTtys contains tTty then
              try
                set selected of t to true
              end try
              try
                set index of w to 1
              end try
              return "reused"
            end if
          end try
        end repeat
      end repeat
    end if
    set attachCmd to (quoted form of tmuxBin) & " attach-session -t " & (quoted form of exactSession) & " \\\\; select-window -t " & (quoted form of windowTarget)
    do script attachCmd
    return "created"
  end tell
end run
`.trim();

export interface FocusTerminalRequest {
  tmuxPath: string;
  session: string;
  exactSession: string;
  windowId: string;
  windowIndex: string;
  windowTarget: string;
  windowName: string | null;
  clientTtys: string[];
}

export interface TmuxRunnerOptions {
  store: KnottyStore;
  getUrls?: () => AgentRunnerUrls;
  sessionName?: string;
  tmuxPath?: string | null;
  shellPath?: string;
  pollIntervalMs?: number;
  activityPollIntervalMs?: number;
  sessionCaptureScheduleMs?: number[];
  sessionCaptureOptions?: SessionCaptureOptions;
  stage2PollIntervalMs?: number;
  stage2TimeoutMs?: number;
  killGraceMs?: number;
  focusTerminalImpl?: (request: FocusTerminalRequest) => Promise<TaskFocusResponse>;
  openAppImpl?: (appName: string) => Promise<void>;
}

interface ActiveTmuxRun {
  runId: string;
  taskId: string;
  profile: AgentProfile;
  sessionName: string;
  windowId: string;
  windowName: string;
  paneId: string;
  panePid: number | null;
  workingDir: string;
  prompt: string;
  promptFilePath: string;
  resumeSessionId: string | null;
  isResumingExistingSession: boolean;
  shouldInjectPrompt: boolean;
  passive: boolean;
  stage1Sent: boolean;
  launchedAtMs: number;
  baselineSessionIds: Set<string> | null;
  sessionCaptureScheduleMs: number[];
  sessionCaptureIndex: number;
  lastActivityPollAtMs: number;
  lastSessionHintAtMs: number;
  cachedSessionHint: SessionFileActivityHint | null;
  shellName: string;
  paused: boolean;
  pausedPids: number[];
  pendingSteers: string[];
  cancelled: boolean;
  finalized: boolean;
  polling: boolean;
  promptInjected: boolean;
  waitingApprovalNotified: boolean;
  initialTimer: ReturnType<typeof setTimeout> | null;
  pollTimer: ReturnType<typeof setInterval> | null;
  lastCapturedLines: string[];
  recentVolatileKeys: Map<string, number>;
  nonVolatileLineCount: number;
  outputTail: string[];
}

export function detectTmuxPath(customPath?: string | null): string | null {
  if (customPath !== undefined) {
    if (!customPath) {
      return null;
    }
    return findExecutable(customPath, buildEnrichedPath());
  }

  const fromEnv = process.env.KNOTTY_TMUX_PATH?.trim();
  if (fromEnv) {
    const resolved = findExecutable(fromEnv, buildEnrichedPath());
    if (resolved) {
      return resolved;
    }
  }

  for (const candidate of ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux', '/usr/bin/tmux']) {
    const resolved = findExecutable(candidate);
    if (resolved) {
      return resolved;
    }
  }

  return findExecutable('tmux', buildEnrichedPath());
}

export function exactSessionTarget(session: string): string {
  return session.startsWith('=') ? session : `=${session}`;
}

function exactSessionWindowTarget(session: string, windowIndex?: string): string {
  const exactSession = exactSessionTarget(session);
  return windowIndex !== undefined ? `${exactSession}:${windowIndex}` : `${exactSession}:`;
}

export function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function quoteCommandToken(value: string): string {
  return /^[A-Za-z0-9._/@:+-]+$/.test(value) ? value : shellSingleQuote(value);
}

/**
 * Empirically verified interactive CLI resume tokens:
 * - `codex`:       `codex [opts] resume <sessionId>`
 * - `claude`:      `claude [opts] --resume <sessionId>`
 * - `antigravity`: `agy [opts] --resume <sessionId>`
 */
export function buildInteractiveResumeArgs(
  profileId: string,
  sessionId: string,
): string[] {
  const id = profileId.trim().toLowerCase();
  const cleanSessionId = sessionId.trim();
  if (!cleanSessionId) {
    return [];
  }
  if (id === 'codex') {
    return ['resume', cleanSessionId];
  }
  if (id === 'claude' || id === 'antigravity') {
    return ['--resume', cleanSessionId];
  }
  return [];
}

export function buildInteractiveResumeCommandLine(params: {
  profile: Pick<AgentProfile, 'id' | 'command' | 'interactiveArgsTemplate'>;
  sessionId: string;
  agentOptions?: AgentLaunchOptions | null;
}): string {
  const optionArgs = buildCliOptionArgs(
    params.profile.id,
    params.agentOptions,
    true,
  ).map((arg) => quoteCommandToken(arg));
  const resumeArgs = buildInteractiveResumeArgs(
    params.profile.id,
    params.sessionId,
  ).map((arg) => quoteCommandToken(arg));
  return [
    quoteCommandToken(params.profile.command),
    ...optionArgs,
    ...resumeArgs,
  ].join(' ');
}

export function resolveInteractiveShell(customShell?: string): {
  shellPath: string;
  shellArgs: string[];
  shellName: string;
} {
  const candidates = [
    customShell?.trim(),
    process.env.SHELL?.trim(),
    '/bin/zsh',
    '/bin/bash',
    '/bin/sh',
  ].filter((c): c is string => Boolean(c));

  let resolved = '/bin/sh';
  for (const candidate of candidates) {
    const found = findExecutable(candidate, buildEnrichedPath());
    if (found) {
      resolved = found;
      break;
    }
  }

  const shellName = path.basename(resolved);
  const useLoginFlag = shellName === 'zsh' || shellName === 'bash';
  return {
    shellPath: resolved,
    shellArgs: useLoginFlag ? ['-l'] : [],
    shellName,
  };
}

export type CliConversationState = 'booting' | 'waiting_approval' | 'ready' | 'exited';

export interface DetectCliStateOptions {
  profileId: string;
  launchCommandLine?: string;
  baselineText?: string;
  paneCurrentCommand?: string;
  shellName?: string;
}

const APPROVAL_OR_LOGIN_RE =
  /\b(?:do you trust|trust this (?:folder|directory|workspace|project)|trust the contents|trust and continue|yes,\s*(?:i trust|i accept|proceed|continue)|allow this directory|safety check|running in bypass permissions mode|enter to confirm|please sign in|sign in (?:with|to)|log in (?:with|to)|select login|choose login|login required|not logged in|authenticate|enter (?:your )?api key|api key required|provide your own api key|paste (?:the )?code here|open this url|continue with (?:google|chatgpt|anthropic|openai)|press enter to (?:login|continue)|choose the text style|select a theme)\b/i;

const STANDALONE_LOGIN_OPTION_RE =
  /^\s*[>›❯•-]?\s*(?:\d+\.\s*)?(?:sign in|log in|login)\b/im;

const CLI_EXITED_ERROR_RE =
  /(?:command not found|no such file or directory|permission denied|error creating worktree|unknown option|unexpected argument|invalid value|unrecognized option|session not found|conversation not found|no conversation found|no recorded session|^\s*(?:error|fatal):)/im;

const CLI_READY_HINT_RE =
  /(?:\?\s*for shortcuts|←\s*for agents|context left|type your message|type a message|ask codex|ask anything|send a message|enter a prompt|ready for input|explain this codebase|tips for getting started|bypass permissions on|auto mode on|accept edits on|plan mode on|manual mode on|don't ask on|shift\+tab|\/help\b|ctrl\+c to exit|try\s+")/i;

const CLI_READY_PROMPT_LINE_RE =
  /^\s*(?:[›❯>»]|│\s*[›❯>»]|(?:ready|code|ask|architect|help)>)\s*/i;

const SHELL_PROMPT_LINE_RE = /^[^\n]*@[^\s]+\s+[^\n]*[%$#]\s*$/;
const ANY_SHELL_PROMPT_END_RE = /[%$#❯➜>»]\s*$/;

export function detectCliConversationState(
  paneText: string,
  options: DetectCliStateOptions,
): CliConversationState {
  const cleanPane = stripAnsi(paneText).replace(/\r\n/g, '\n');
  const lines = cleanPane
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .filter((line) => line.trim().length > 0);

  if (lines.length === 0) {
    return 'booting';
  }

  const baselineLines = (options.baselineText ? stripAnsi(options.baselineText) : '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .filter((line) => line.trim().length > 0);

  const launchCmd = options.launchCommandLine?.trim() ?? '';

  // Skip lines that belong to the initial shell prompt or echoed Stage 1 launch command
  let startIdx = 0;
  for (let i = 0; i < baselineLines.length && startIdx < lines.length; i++) {
    const baseLine = baselineLines[i]!;
    const curLine = lines[startIdx]!;
    if (curLine === baseLine) {
      startIdx++;
      continue;
    }
    if (
      i === baselineLines.length - 1 &&
      curLine.startsWith(baseLine)
    ) {
      const suffix = curLine.slice(baseLine.length).trim();
      if (!suffix || (launchCmd && suffix === launchCmd)) {
        startIdx++;
      }
    }
    break;
  }

  const newLines = lines.slice(startIdx).filter((line) => {
    const trimmed = line.trim();
    if (!trimmed) return false;
    if (launchCmd && trimmed === launchCmd) return false;
    if (
      launchCmd &&
      (trimmed.endsWith(`% ${launchCmd}`) ||
        trimmed.endsWith(`$ ${launchCmd}`) ||
        trimmed.endsWith(`# ${launchCmd}`))
    ) {
      return false;
    }
    return true;
  });

  if (newLines.length === 0) {
    return 'booting';
  }

  const newText = newLines.join('\n');
  const currentCmd = options.paneCurrentCommand?.trim().toLowerCase() ?? '';
  const shellName = options.shellName?.trim().toLowerCase() ?? '';
  const backAtShell = Boolean(shellName && currentCmd && currentCmd === shellName);

  if (backAtShell && CLI_EXITED_ERROR_RE.test(newText)) {
    return 'exited';
  }

  // Always check trust / login / onboarding modals BEFORE ready prompts (they often contain `>` or `❯`)
  if (
    APPROVAL_OR_LOGIN_RE.test(newText) ||
    APPROVAL_OR_LOGIN_RE.test(cleanPane) ||
    STANDALONE_LOGIN_OPTION_RE.test(newText)
  ) {
    return 'waiting_approval';
  }

  if (
    backAtShell &&
    newLines.every((line) => SHELL_PROMPT_LINE_RE.test(line))
  ) {
    return 'booting';
  }

  if (CLI_READY_HINT_RE.test(newText)) {
    return 'ready';
  }

  const tailLines = newLines.slice(-6).filter((line) => !SHELL_PROMPT_LINE_RE.test(line));
  if (tailLines.some((line) => CLI_READY_PROMPT_LINE_RE.test(line))) {
    return 'ready';
  }

  return 'booting';
}

export function sanitizeTmuxWindowName(profileId: string, title: string): string {
  const cleanedTitle = title
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[:.;"'`$\\/?*[\]{}()<>|&]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 18);

  const cleanedPrefix = profileId
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 10);

  if (cleanedPrefix && cleanedTitle) {
    return `${cleanedPrefix}-${cleanedTitle}`.replace(/-+/g, '-').slice(0, 28);
  }
  return cleanedTitle || cleanedPrefix || 'knotty-task';
}

const LEADING_SPINNER_RE =
  /^(\s*)[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏⠁⠂⠄⡀⢀⠠⠐⠈⣾⣽⣻⢿⡿⣟⣯⣷•◦●○◐◓◑◒◴◷◶◵✳✶✻✽✢✦✧◌◍◎]\s+/u;
const ASCII_SPINNER_RE = /^(\s*)[|/\\-]\s+/;
const PROGRESS_BAR_TEST_RE = /[█▓▒░▉▊▋▌▍▎▏■□▰▱]{3,}/u;
const PROGRESS_BAR_GLOBAL_RE = /[█▓▒░▉▊▋▌▍▎▏■□▰▱]{3,}/gu;
const PERCENT_TEST_RE = /\b\d{1,3}(?:\.\d+)?%/;
const PERCENT_GLOBAL_RE = /\b\d{1,3}(?:\.\d+)?%/g;
const COMPOUND_DURATION_TEST_RE = /\b(?:\d+h\s*)?\d+m\s*\d+(?:\.\d+)?s\b/i;
const COMPOUND_DURATION_GLOBAL_RE = /\b(?:\d+h\s*)?\d+m\s*\d+(?:\.\d+)?s\b/gi;
const SIMPLE_DURATION_TEST_RE = /\b\d+(?:\.\d+)?\s*(?:ms|sec|secs|s)\b/i;
const SIMPLE_DURATION_GLOBAL_RE = /\b\d+(?:\.\d+)?\s*(?:ms|sec|secs|s)\b/gi;
const CLOCK_DURATION_TEST_RE = /\b\d{1,2}:\d{2}(?::\d{2})?\b/;
const CLOCK_DURATION_GLOBAL_RE = /\b\d{1,2}:\d{2}(?::\d{2})?\b/g;
const TOKEN_COUNTER_TEST_RE = /[↑↓]\s*\d+(?:\.\d+)?[kKmM]?\s*tokens?\b/i;
const TOKEN_COUNTER_GLOBAL_RE = /[↑↓]\s*\d+(?:\.\d+)?[kKmM]?\s*tokens?\b/gi;
const INTERRUPT_HINT_RE = /\b(?:esc to interrupt|ctrl\+c to (?:cancel|interrupt))\b/i;
const BRAILLE_CHAR_RE = /[⠋-⣿]/u;
const PAREN_ELAPSED_RE = /\(\s*(?:\d+h\s*)?(?:\d+m\s*)?\d+(?:\.\d+)?\s*(?:ms|sec|secs|s)\b/i;
const ANSI_BG_OR_REVERSE_RE = /\x1b\[[^m]*(?:(?:^|;)(?:4[0-7]|10[0-7]|48;|7)(?:;|m|$))/;

export function stripAnsi(input: string): string {
  return input
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-Z\\-_]/g, '');
}

export function isVolatileStatusLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) {
    return false;
  }
  if (
    INTERRUPT_HINT_RE.test(trimmed) ||
    BRAILLE_CHAR_RE.test(trimmed) ||
    PROGRESS_BAR_TEST_RE.test(trimmed) ||
    TOKEN_COUNTER_TEST_RE.test(trimmed) ||
    PAREN_ELAPSED_RE.test(trimmed)
  ) {
    return true;
  }

  const hasLeadingSpinner = LEADING_SPINNER_RE.test(trimmed);
  const hasTimer =
    COMPOUND_DURATION_TEST_RE.test(trimmed) ||
    SIMPLE_DURATION_TEST_RE.test(trimmed) ||
    CLOCK_DURATION_TEST_RE.test(trimmed);
  const hasPercent = PERCENT_TEST_RE.test(trimmed);
  const hasEllipsis = /(?:\.{1,3}|…)$/.test(trimmed);

  if (hasLeadingSpinner && (hasTimer || hasPercent || hasEllipsis)) {
    return true;
  }
  if (
    hasPercent &&
    (hasTimer ||
      ASCII_SPINNER_RE.test(trimmed) ||
      /\b(?:loading|downloading|uploading|building|compiling|progress|indexing|syncing|running|fetching)\b/i.test(
        trimmed,
      ))
  ) {
    return true;
  }
  if (ASCII_SPINNER_RE.test(trimmed) && (hasTimer || hasEllipsis)) {
    return true;
  }
  return false;
}

export function normalizeVolatileLine(line: string): string {
  const trimmed = line.trim();
  if (!trimmed) {
    return '';
  }

  let normalized = trimmed;
  let hadSpinner = false;

  if (LEADING_SPINNER_RE.test(normalized)) {
    normalized = normalized.replace(LEADING_SPINNER_RE, '• ');
    hadSpinner = true;
  }

  const beforeTokens = normalized;
  normalized = normalized
    .replace(PROGRESS_BAR_GLOBAL_RE, '<BAR>')
    .replace(PERCENT_GLOBAL_RE, '<PCT>')
    .replace(COMPOUND_DURATION_GLOBAL_RE, '<TIME>')
    .replace(SIMPLE_DURATION_GLOBAL_RE, '<TIME>')
    .replace(CLOCK_DURATION_GLOBAL_RE, '<TIME>')
    .replace(TOKEN_COUNTER_GLOBAL_RE, '<TOKENS>');

  const hasVolatileMarkers =
    hadSpinner ||
    normalized !== beforeTokens ||
    INTERRUPT_HINT_RE.test(normalized);

  if (hasVolatileMarkers) {
    if (!hadSpinner && ASCII_SPINNER_RE.test(normalized)) {
      normalized = normalized.replace(ASCII_SPINNER_RE, '• ');
    }
    normalized = normalized.replace(/(?:\.{1,3}|…)$/, '...');
  }

  return normalized.replace(/\s+/g, ' ').trim();
}

function buildVolatileKeySet(
  lines: readonly string[],
  norms: readonly string[],
): Set<string> {
  const keys = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    if (isVolatileStatusLine(lines[i]!)) {
      keys.add(norms[i]!);
    }
  }
  return keys;
}

function deduplicateVolatileBatch(
  lines: readonly string[],
  norms: readonly string[],
  alreadySeenVolatile?: ReadonlySet<string>,
): string[] {
  const seen = new Set<string>(alreadySeenVolatile);
  const result: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const norm = norms[i]!;
    if (isVolatileStatusLine(line)) {
      if (seen.has(norm)) {
        continue;
      }
      seen.add(norm);
    }
    result.push(line);
  }
  return result;
}

export function diffCapturedLines(prev: readonly string[], next: readonly string[]): string[] {
  if (next.length === 0) {
    return [];
  }

  const nextNorm = next.map((line) => normalizeVolatileLine(line));

  if (prev.length === 0) {
    return deduplicateVolatileBatch(next, nextNorm);
  }

  const prevNorm = prev.map((line) => normalizeVolatileLine(line));

  // Fast path: identical snapshot (including volatile in-place spinner/timer redraws)
  if (
    prevNorm.length === nextNorm.length &&
    prevNorm.every((norm, idx) => norm === nextNorm[idx])
  ) {
    return [];
  }

  // Case 1: Pure append (prev is a normalized prefix of next)
  if (
    nextNorm.length >= prevNorm.length &&
    prevNorm.every((norm, idx) => norm === nextNorm[idx])
  ) {
    const prevVolatileSet = buildVolatileKeySet(prev, prevNorm);
    return deduplicateVolatileBatch(
      next.slice(prev.length),
      nextNorm.slice(prev.length),
      prevVolatileSet,
    );
  }

  // Case 2: Scrollback window shifted off the top (suffix of prev matches prefix of next)
  const minRequiredOverlap = Math.min(3, prevNorm.length);
  const maxOverlap = Math.min(prevNorm.length, nextNorm.length);
  for (let overlap = maxOverlap; overlap >= minRequiredOverlap; overlap--) {
    let matches = true;
    for (let i = 0; i < overlap; i++) {
      if (prevNorm[prevNorm.length - overlap + i] !== nextNorm[i]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      const prevVolatileSet = buildVolatileKeySet(prev, prevNorm);
      return deduplicateVolatileBatch(
        next.slice(overlap),
        nextNorm.slice(overlap),
        prevVolatileSet,
      );
    }
  }

  // Case 3: In-place TUI redraw — emit only newly appearing lines (normalized multiset diff)
  const prevCounts = new Map<string, number>();
  for (const norm of prevNorm) {
    prevCounts.set(norm, (prevCounts.get(norm) ?? 0) + 1);
  }
  const prevVolatileSet = buildVolatileKeySet(prev, prevNorm);
  const addedLines: string[] = [];
  const addedNorms: string[] = [];
  for (let i = 0; i < next.length; i++) {
    const norm = nextNorm[i]!;
    const count = prevCounts.get(norm) ?? 0;
    if (count > 0) {
      prevCounts.set(norm, count - 1);
    } else {
      addedLines.push(next[i]!);
      addedNorms.push(norm);
    }
  }
  return deduplicateVolatileBatch(addedLines, addedNorms, prevVolatileSet);
}

function formatCapturedScreen(ansiRaw: string): { ansiScreen: string; plainScreen: string } {
  const rawLines = ansiRaw.replace(/\r\n/g, '\n').split('\n');
  let endIdx = rawLines.length;
  while (endIdx > 0) {
    const candidate = rawLines[endIdx - 1]!;
    if (
      stripAnsi(candidate).trim().length === 0 &&
      !ANSI_BG_OR_REVERSE_RE.test(candidate)
    ) {
      endIdx--;
    } else {
      break;
    }
  }
  const trimmedAnsiLines = rawLines
    .slice(0, endIdx)
    .map((line) => (ANSI_BG_OR_REVERSE_RE.test(line) ? line : line.replace(/[ \t]+$/, '')));
  const ansiScreen = trimmedAnsiLines.join('\n');
  const plainScreen = trimmedAnsiLines
    .map((line) => stripAnsi(line).replace(/[ \t]+$/, ''))
    .join('\n');
  return { ansiScreen, plainScreen };
}

function normalizeCapturedPane(raw: string): string[] {
  return raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .filter((line) => line.trim().length > 0 && !line.startsWith('Pane is dead ('));
}

function renderShellTemplateArg(
  templateArg: string,
  staticVars: {
    workdir: string;
    task_id: string;
    task_title: string;
    mcp_url: string;
  },
): string {
  let preRendered = templateArg
    .split('{{workdir}}')
    .join(staticVars.workdir)
    .split('{{task_id}}')
    .join(staticVars.task_id)
    .split('{{task_title}}')
    .join(staticVars.task_title)
    .split('{{mcp_url}}')
    .join(staticVars.mcp_url);

  if (!preRendered.includes('{{prompt}}')) {
    return shellSingleQuote(preRendered);
  }

  const parts = preRendered.split('{{prompt}}');
  const pieces: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const literal = parts[i]!;
    if (literal.length > 0) {
      pieces.push(shellSingleQuote(literal));
    }
    if (i < parts.length - 1) {
      pieces.push('"$KNOTTY_PROMPT"');
    }
  }
  return pieces.join('') || '""';
}

/**
 * Collects all descendant PIDs of `rootPid` (children, grandchildren, ...) on POSIX systems
 * using `ps -eo pid=,ppid=`, ordered deepest-first so signals stop children before parents.
 */
function collectDescendantPids(rootPid: number): number[] {
  if (process.platform === 'win32' || !Number.isInteger(rootPid) || rootPid <= 0) {
    return [];
  }

  try {
    const out = execFileSync('ps', ['-eo', 'pid=,ppid='], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const childrenByParent = new Map<number, number[]>();
    for (const line of out.split('\n')) {
      const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
      if (!match) {
        continue;
      }
      const pid = Number.parseInt(match[1]!, 10);
      const ppid = Number.parseInt(match[2]!, 10);
      let list = childrenByParent.get(ppid);
      if (!list) {
        list = [];
        childrenByParent.set(ppid, list);
      }
      list.push(pid);
    }

    const result: number[] = [];
    const visit = (parent: number) => {
      const kids = childrenByParent.get(parent) ?? [];
      for (const kid of kids) {
        visit(kid);
        result.push(kid);
      }
    };
    visit(rootPid);
    return result;
  } catch {
    return [];
  }
}

function sendSignalToPids(pids: readonly number[], signal: NodeJS.Signals): number {
  let count = 0;
  for (const pid of pids) {
    if (!Number.isInteger(pid) || pid <= 0) {
      continue;
    }
    try {
      process.kill(pid, signal);
      count++;
    } catch {
      // Process may have already exited.
    }
  }
  return count;
}

const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));
function sleepSyncMs(ms: number): void {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
}

export class TmuxRunner {
  readonly tmuxPath: string | null;
  readonly sessionName: string;
  private readonly store: KnottyStore;
  private readonly getUrls: () => AgentRunnerUrls;
  private readonly customShellPath?: string;
  private readonly pollIntervalMs: number;
  private readonly activityPollIntervalMs: number;
  private readonly sessionCaptureScheduleMs: number[];
  private readonly sessionCaptureOptions?: SessionCaptureOptions;
  private readonly stage2PollIntervalMs: number;
  private readonly stage2TimeoutMs: number;
  private readonly focusTerminalImpl?: (
    request: FocusTerminalRequest,
  ) => Promise<TaskFocusResponse>;
  private readonly openAppImpl?: (appName: string) => Promise<void>;

  private activeByRunId = new Map<string, ActiveTmuxRun>();
  private activeRunIdByTaskId = new Map<string, string>();
  private pendingEnterTimers = new Set<ReturnType<typeof setTimeout>>();

  constructor(options: TmuxRunnerOptions) {
    this.store = options.store;
    this.getUrls =
      options.getUrls ??
      (() => ({
        daemonUrl: DEFAULT_DAEMON_URL,
        mcpHttpUrl: buildMcpHttpUrl(DEFAULT_DAEMON_URL),
      }));
    this.tmuxPath = detectTmuxPath(options.tmuxPath);
    this.sessionName =
      options.sessionName?.trim() ||
      process.env.KNOTTY_TMUX_SESSION?.trim() ||
      DEFAULT_TMUX_SESSION;
    this.customShellPath = options.shellPath;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.activityPollIntervalMs =
      options.activityPollIntervalMs ?? DEFAULT_ACTIVITY_POLL_INTERVAL_MS;
    this.sessionCaptureScheduleMs = options.sessionCaptureScheduleMs
      ? [...options.sessionCaptureScheduleMs]
      : [...DEFAULT_SESSION_CAPTURE_SCHEDULE_MS];
    this.sessionCaptureOptions = options.sessionCaptureOptions;
    this.stage2PollIntervalMs =
      options.stage2PollIntervalMs ?? DEFAULT_STAGE2_POLL_INTERVAL_MS;
    this.stage2TimeoutMs = options.stage2TimeoutMs ?? DEFAULT_STAGE2_TIMEOUT_MS;
    this.focusTerminalImpl = options.focusTerminalImpl;
    this.openAppImpl = options.openAppImpl;
  }

  get isAvailable(): boolean {
    return this.tmuxPath !== null && process.platform !== 'win32';
  }

  hasActiveRun(runId: string): boolean {
    return this.activeByRunId.has(runId);
  }

  hasActiveRunForTask(taskId: string): boolean {
    return this.activeRunIdByTaskId.has(taskId);
  }

  getActiveRunIdForTask(taskId: string): string | undefined {
    return this.activeRunIdByTaskId.get(taskId);
  }

  private findActive(runOrTaskId: string): ActiveTmuxRun | undefined {
    const byRun = this.activeByRunId.get(runOrTaskId);
    if (byRun) {
      return byRun;
    }
    const mappedRunId = this.activeRunIdByTaskId.get(runOrTaskId);
    if (mappedRunId) {
      return this.activeByRunId.get(mappedRunId);
    }
    return undefined;
  }

  private requireTmuxPath(): string {
    if (!this.tmuxPath || process.platform === 'win32') {
      throw conflict(
        'tmux is not installed or unavailable on this host',
        'TMUX_UNAVAILABLE',
      );
    }
    return this.tmuxPath;
  }

  private tmuxSync(args: string[]): string {
    const tmuxBin = this.requireTmuxPath();
    return execFileSync(tmuxBin, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  private tryTmuxSync(args: string[]): string | null {
    if (!this.tmuxPath || process.platform === 'win32') {
      return null;
    }
    try {
      return execFileSync(this.tmuxPath, args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      return null;
    }
  }

  private async tmuxAsync(args: string[]): Promise<string> {
    const tmuxBin = this.requireTmuxPath();
    const { stdout } = await execFileAsync(tmuxBin, args, {
      encoding: 'utf8',
      maxBuffer: 2 * 1024 * 1024,
    });
    return stdout;
  }

  private hasSession(sessionName: string = this.sessionName): boolean {
    return (
      this.tryTmuxSync(['has-session', '-t', exactSessionTarget(sessionName)]) !==
      null
    );
  }

  hasWindow(sessionName: string, windowId: string): boolean {
    const out = this.tryTmuxSync([
      'list-windows',
      '-t',
      exactSessionTarget(sessionName),
      '-F',
      '#{window_id}',
    ]);
    if (!out) {
      return false;
    }
    return out
      .split('\n')
      .map((line) => line.trim())
      .includes(windowId);
  }

  async resolveWindowIndexInSession(
    session: string,
    windowId: string,
  ): Promise<string | null> {
    if (!session || !windowId) {
      return null;
    }
    let out: string;
    try {
      out = await this.tmuxAsync([
        'list-windows',
        '-t',
        exactSessionTarget(session),
        '-F',
        '#{window_id}\t#{window_index}',
      ]);
    } catch {
      return null;
    }
    for (const line of out.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      const [id, windowIndex] = trimmed.split('\t');
      if (id === windowId && windowIndex !== undefined && windowIndex.length > 0) {
        return windowIndex;
      }
    }
    return null;
  }

  private configureSessionOptions(sessionName: string, windowId?: string): void {
    // Commands whose `-t` parses target-window/target-pane (`set-option`, `set-window-option`,
    // `set-hook`) require a trailing `:` after `=<session>` so tmux 3.8+ matches the exact
    // session name instead of searching for a window/session literally named `=<session>`.
    const sessionWindowTarget = exactSessionWindowTarget(sessionName);
    this.tryTmuxSync(['set-option', '-t', sessionWindowTarget, 'mouse', 'on']);
    this.tryTmuxSync([
      'set-option',
      '-t',
      sessionWindowTarget,
      'window-size',
      'latest',
    ]);
    this.tryTmuxSync([
      'set-window-option',
      '-t',
      sessionWindowTarget,
      'aggressive-resize',
      'on',
    ]);
    this.tryTmuxSync([
      'set-hook',
      '-t',
      sessionWindowTarget,
      'after-new-window',
      'set-option -w remain-on-exit on ; set-option -w aggressive-resize on ; set-option -w window-size latest',
    ]);
    if (windowId) {
      this.tryTmuxSync([
        'set-window-option',
        '-t',
        windowId,
        'remain-on-exit',
        'on',
      ]);
      this.tryTmuxSync([
        'set-window-option',
        '-t',
        windowId,
        'window-size',
        'latest',
      ]);
      this.tryTmuxSync([
        'set-window-option',
        '-t',
        windowId,
        'aggressive-resize',
        'on',
      ]);
    }
  }

  private getPromptsDir(): string {
    return path.join(path.dirname(this.store.statePath), 'prompts');
  }

  private writePromptFile(runId: string, prompt: string): string {
    const promptsDir = this.getPromptsDir();
    fs.mkdirSync(promptsDir, { recursive: true, mode: 0o700 });
    const promptFilePath = path.join(promptsDir, `${runId}.txt`);
    fs.writeFileSync(promptFilePath, prompt, {
      encoding: 'utf8',
      mode: 0o600,
    });
    return promptFilePath;
  }

  private cleanupPromptFile(filePath: string): void {
    try {
      if (filePath && fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // Ignore cleanup failures.
    }
  }

  private isTwoStageInteractiveProfile(profile: AgentProfile): boolean {
    if (profile.id === 'shell') {
      return false;
    }
    if (profile.interactiveArgsTemplate !== undefined) {
      return !profile.interactiveArgsTemplate.some((arg) => arg.includes('{{prompt}}'));
    }
    return false;
  }

  private buildStage1LaunchCommand(params: {
    profile: AgentProfile;
    workingDir: string;
    taskId: string;
    taskTitle: string;
    mcpHttpUrl: string;
    promptFilePath: string;
    agentOptions?: AgentLaunchOptions | null;
    resumeSessionId?: string | null;
    newSessionId?: string | null;
  }): { mode: 'two-stage' | 'shell' | 'direct'; commandLine: string } {
    if (params.profile.id === 'shell') {
      return { mode: 'shell', commandLine: '' };
    }

    const staticVars = {
      workdir: params.workingDir,
      task_id: params.taskId,
      task_title: params.taskTitle,
      mcp_url: params.mcpHttpUrl,
    };

    const resumeId = params.resumeSessionId?.trim() || null;
    const newSessionId = !resumeId ? params.newSessionId?.trim() || null : null;

    if (this.isTwoStageInteractiveProfile(params.profile)) {
      const optionArgs = buildCliOptionArgs(
        params.profile.id,
        params.agentOptions,
        true,
      ).map((arg) => quoteCommandToken(arg));
      const args = (params.profile.interactiveArgsTemplate ?? []).map((arg) =>
        renderShellTemplateArg(arg, staticVars),
      );
      const resumeArgs = resumeId
        ? buildInteractiveResumeArgs(params.profile.id, resumeId).map((arg) =>
            quoteCommandToken(arg),
          )
        : [];
      const newSessionArgs =
        newSessionId && params.profile.id === 'claude'
          ? ['--session-id', quoteCommandToken(newSessionId)]
          : [];
      return {
        mode: 'two-stage',
        commandLine: [
          quoteCommandToken(params.profile.command),
          ...optionArgs,
          ...args,
          ...resumeArgs,
          ...newSessionArgs,
        ].join(' '),
      };
    }

    const optionArgs = buildCliOptionArgs(
      params.profile.id,
      params.agentOptions,
      false,
    ).map((arg) => quoteCommandToken(arg));

    let template =
      params.profile.interactiveArgsTemplate &&
      params.profile.interactiveArgsTemplate.length > 0
        ? [...params.profile.interactiveArgsTemplate]
        : [...params.profile.argsTemplate];

    if (
      params.profile.id === 'antigravity' &&
      params.agentOptions?.permissionMode &&
      template.length >= 2 &&
      template[0] === '--mode'
    ) {
      template = template.slice(2);
    }

    const renderedArgs = template.map((arg) => renderShellTemplateArg(arg, staticVars));
    const cmdLine = [
      quoteCommandToken(params.profile.command),
      ...optionArgs,
      ...renderedArgs,
    ].join(' ');
    const usesPromptVar = template.some((arg) => arg.includes('{{prompt}}'));
    const fullLine = usesPromptVar
      ? `KNOTTY_PROMPT=$(cat ${shellSingleQuote(params.promptFilePath)}) && ${cmdLine}`
      : cmdLine;

    return { mode: 'direct', commandLine: fullLine };
  }

  private openTmuxWindow(params: {
    windowName: string;
    workingDir: string;
    envVars: Record<string, string>;
  }): { windowId: string; paneId: string; panePid: number | null; shellName: string } {
    const format = '#{window_id}\t#{pane_id}\t#{pane_pid}';
    const { shellPath, shellArgs, shellName } = resolveInteractiveShell(
      this.customShellPath,
    );
    const envArgs: string[] = [];
    for (const [key, value] of Object.entries(params.envVars)) {
      envArgs.push('-e', `${key}=${value}`);
    }
    const shellCmd = [shellPath, ...shellArgs];

    let rawOutput: string;
    if (!this.hasSession(this.sessionName)) {
      try {
        rawOutput = this.tmuxSync([
          'new-session',
          '-d',
          '-x',
          TMUX_PANE_COLS,
          '-y',
          TMUX_PANE_ROWS,
          '-P',
          '-F',
          format,
          '-s',
          this.sessionName,
          '-n',
          params.windowName,
          '-c',
          params.workingDir,
          ...envArgs,
          ...shellCmd,
        ]);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!/duplicate session/i.test(message)) {
          throw err;
        }
        // Another concurrent dispatch created the session just before us — add a window instead.
        this.configureSessionOptions(this.sessionName);
        rawOutput = this.tmuxSync([
          'new-window',
          '-P',
          '-F',
          format,
          '-t',
          exactSessionWindowTarget(this.sessionName),
          '-n',
          params.windowName,
          '-c',
          params.workingDir,
          ...envArgs,
          ...shellCmd,
        ]);
      }
    } else {
      this.configureSessionOptions(this.sessionName);
      rawOutput = this.tmuxSync([
        'new-window',
        '-P',
        '-F',
        format,
        '-t',
        exactSessionWindowTarget(this.sessionName),
        '-n',
        params.windowName,
        '-c',
        params.workingDir,
        ...envArgs,
        ...shellCmd,
      ]);
    }

    const firstLine = rawOutput.trim().split('\n')[0] ?? '';
    const [windowId, paneId, rawPid] = firstLine.split('\t');
    if (!windowId || !paneId) {
      throw new Error(`Unexpected tmux window metadata output: "${rawOutput.trim()}"`);
    }

    this.configureSessionOptions(this.sessionName, windowId);
    const parsedPid = rawPid ? Number.parseInt(rawPid, 10) : Number.NaN;
    return {
      windowId,
      paneId,
      panePid: Number.isInteger(parsedPid) && parsedPid > 0 ? parsedPid : null,
      shellName,
    };
  }

  private async pastePromptToPaneAsync(
    paneId: string,
    text: string,
    options: { enterDelayMs?: number; existingFilePath?: string } = {},
  ): Promise<void> {
    const normalized = text.replace(/\r\n/g, '\n').replace(/\n+$/, '');
    if (!normalized) {
      return;
    }

    const enterDelayMs = options.enterDelayMs ?? 150;
    const bufferName = `knotty-${crypto.randomUUID().slice(0, 12)}`;
    let tempFilePath: string | null = null;
    let sourceFilePath = options.existingFilePath;

    if (!sourceFilePath || !fs.existsSync(sourceFilePath)) {
      const promptsDir = this.getPromptsDir();
      fs.mkdirSync(promptsDir, { recursive: true, mode: 0o700 });
      tempFilePath = path.join(promptsDir, `${bufferName}.txt`);
      fs.writeFileSync(tempFilePath, normalized, { encoding: 'utf8', mode: 0o600 });
      sourceFilePath = tempFilePath;
    }

    try {
      await this.tmuxAsync(['load-buffer', '-b', bufferName, sourceFilePath]);
      await this.tmuxAsync([
        'paste-buffer',
        '-p',
        '-r',
        '-d',
        '-b',
        bufferName,
        '-t',
        paneId,
      ]);
    } finally {
      if (tempFilePath) {
        this.cleanupPromptFile(tempFilePath);
      }
    }

    if (enterDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, enterDelayMs));
    }
    await this.tmuxAsync(['send-keys', '-t', paneId, 'Enter']);
  }

  private pastePromptToPaneSync(
    paneId: string,
    text: string,
    enterDelayMs = 140,
  ): void {
    const normalized = text.replace(/\r\n/g, '\n').replace(/\n+$/, '');
    if (!normalized) {
      return;
    }

    const bufferName = `knotty-${crypto.randomUUID().slice(0, 12)}`;
    const promptsDir = this.getPromptsDir();
    fs.mkdirSync(promptsDir, { recursive: true, mode: 0o700 });
    const tempFilePath = path.join(promptsDir, `${bufferName}.txt`);
    fs.writeFileSync(tempFilePath, normalized, { encoding: 'utf8', mode: 0o600 });

    try {
      this.tmuxSync(['load-buffer', '-b', bufferName, tempFilePath]);
      this.tmuxSync([
        'paste-buffer',
        '-p',
        '-r',
        '-d',
        '-b',
        bufferName,
        '-t',
        paneId,
      ]);
    } finally {
      this.cleanupPromptFile(tempFilePath);
    }

    const enterTimer = setTimeout(() => {
      this.pendingEnterTimers.delete(enterTimer);
      this.tryTmuxSync(['send-keys', '-t', paneId, 'Enter']);
    }, enterDelayMs);
    enterTimer.unref?.();
    this.pendingEnterTimers.add(enterTimer);
  }

  private async waitForShellReady(active: ActiveTmuxRun): Promise<string> {
    const startMs = Date.now();
    const maxWaitMs = 2_500;
    let lastNonEmpty = '';
    let stableCount = 0;

    while (!active.cancelled && !active.finalized && Date.now() - startMs < maxWaitMs) {
      let screen = '';
      try {
        screen = await this.tmuxAsync(['capture-pane', '-p', '-t', active.paneId]);
      } catch {
        return lastNonEmpty;
      }

      const trimmedLines = stripAnsi(screen)
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((line) => line.replace(/\s+$/, ''))
        .filter((line) => line.trim().length > 0);

      if (trimmedLines.length > 0) {
        const current = trimmedLines.join('\n');
        const lastLine = trimmedLines[trimmedLines.length - 1]!;
        if (ANY_SHELL_PROMPT_END_RE.test(lastLine)) {
          return current;
        }
        if (current === lastNonEmpty) {
          stableCount++;
          if (stableCount >= 2 && Date.now() - startMs >= 260) {
            return current;
          }
        } else {
          lastNonEmpty = current;
          stableCount = 0;
        }
      } else if (Date.now() - startMs >= 750) {
        // Silent minimal shell (e.g. PS1="") — safe to proceed
        return '';
      }

      await new Promise((resolve) => setTimeout(resolve, 80));
    }

    return lastNonEmpty;
  }

  private async runStagedLaunch(
    active: ActiveTmuxRun,
    launchPlan: { mode: 'two-stage' | 'shell' | 'direct'; commandLine: string },
  ): Promise<void> {
    if (active.cancelled || active.finalized) {
      return;
    }

    const baselineScreen = await this.waitForShellReady(active);
    if (active.cancelled || active.finalized) {
      return;
    }

    // Mode 1: Shell profile — paste command directly into persistent login shell
    if (launchPlan.mode === 'shell') {
      try {
        active.stage1Sent = true;
        await this.pastePromptToPaneAsync(active.paneId, active.prompt, {
          enterDelayMs: 120,
          existingFilePath: active.promptFilePath,
        });
        active.promptInjected = true;
        this.cleanupPromptFile(active.promptFilePath);
        if (!active.cancelled && !active.finalized) {
          const curTask = this.store.getTask(active.taskId);
          if (curTask) {
            const patch: UpdateTaskInput = {
              initialPromptDispatched: true,
              agentActivity: 'working',
              agentActivityDetail: `Running command (${active.windowName})`,
              agentActivityUpdatedAt: new Date().toISOString(),
            };
            if (curTask.status !== 'completed') {
              patch.progressNote = `Running command in tmux (${active.windowName})`;
            }
            this.store.updateTask(active.taskId, patch);
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.store.appendLog({
          runId: active.runId,
          taskId: active.taskId,
          stream: 'system',
          text: `Failed to send shell command into tmux pane (${msg})`,
        });
      }
      return;
    }

    // Mode 2: Direct CLI profile (e.g. aider or custom script taking {{prompt}} in argv) inside persistent shell
    if (launchPlan.mode === 'direct') {
      try {
        active.stage1Sent = true;
        await this.tmuxAsync([
          'send-keys',
          '-t',
          active.paneId,
          '-l',
          '--',
          launchPlan.commandLine,
        ]);
        await this.tmuxAsync(['send-keys', '-t', active.paneId, 'Enter']);
        active.promptInjected = true;
        if (!active.cancelled && !active.finalized) {
          const curTask = this.store.getTask(active.taskId);
          if (curTask) {
            const patch: UpdateTaskInput = {
              initialPromptDispatched: true,
              agentActivity: 'working',
              agentActivityDetail: `Started ${active.profile.name}`,
              agentActivityUpdatedAt: new Date().toISOString(),
            };
            if (curTask.status !== 'completed') {
              patch.progressNote = `Running ${active.profile.name} in tmux (${active.windowName})`;
            }
            this.store.updateTask(active.taskId, patch);
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.store.appendLog({
          runId: active.runId,
          taskId: active.taskId,
          stream: 'system',
          text: `Failed to launch ${active.profile.name} in persistent tmux shell (${msg})`,
        });
      }
      return;
    }

    // Mode 3: Two-Stage Interactive Conversation Launch (codex / claude / agy / gemini / interactive CLIs)
    // Stage 1: Launch bare interactive CLI conversation (NO task prompt in argv!)
    try {
      await this.tmuxAsync([
        'send-keys',
        '-t',
        active.paneId,
        '-l',
        '--',
        launchPlan.commandLine,
      ]);
      await this.tmuxAsync(['send-keys', '-t', active.paneId, 'Enter']);
      active.stage1Sent = true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.store.appendLog({
        runId: active.runId,
        taskId: active.taskId,
        stream: 'system',
        text: `Stage 1 failed to start ${active.profile.name} conversation (${msg})`,
      });
      return;
    }

    this.store.appendLog({
      runId: active.runId,
      taskId: active.taskId,
      stream: 'system',
      text: active.isResumingExistingSession
        ? `Stage 1: launched ${active.profile.name} in resume mode (${launchPlan.commandLine}) — waiting for conversation ready${active.shouldInjectPrompt ? ' before sending follow-up instruction' : ''}`
        : `Stage 1: launched bare ${active.profile.name} conversation (${launchPlan.commandLine}) — waiting for UI ready before sending task`,
    });

    // Stage 2: Poll pane until interactive conversation is booted & ready (holding off on trust/login prompts)
    const stage2Start = Date.now();
    let deadline = stage2Start + this.stage2TimeoutMs;

    while (!active.cancelled && !active.finalized && !active.promptInjected) {
      await new Promise((resolve) => setTimeout(resolve, this.stage2PollIntervalMs));

      if (active.cancelled || active.finalized || active.promptInjected) {
        return;
      }

      const curTask = this.store.getTask(active.taskId);
      if (!curTask || curTask.status === 'completed') {
        return;
      }

      let metaOut: string;
      let paneText: string;
      try {
        metaOut = await this.tmuxAsync([
          'display-message',
          '-p',
          '-t',
          active.paneId,
          '#{pane_id}\t#{pane_dead}\t#{pane_current_command}',
        ]);
        const [resolvedPaneId, deadFlag] = metaOut.replace(/\r?\n$/, '').split('\t');
        if (resolvedPaneId !== active.paneId || deadFlag === '1') {
          return;
        }
        paneText = await this.tmuxAsync(['capture-pane', '-p', '-t', active.paneId]);
      } catch {
        return;
      }

      const [, deadFlag, paneCurrentCommand] = metaOut.replace(/\r?\n$/, '').split('\t');
      if (deadFlag === '1') {
        return;
      }

      const state = detectCliConversationState(paneText, {
        profileId: active.profile.id,
        launchCommandLine: launchPlan.commandLine,
        baselineText: baselineScreen,
        paneCurrentCommand,
        shellName: active.shellName,
      });

      if (state === 'exited') {
        this.store.appendLog({
          runId: active.runId,
          taskId: active.taskId,
          stream: 'system',
          text: `${active.profile.name} failed to launch in tmux shell; persistent shell kept open`,
        });
        const latestTask = this.store.getTask(active.taskId);
        if (latestTask && latestTask.status !== 'completed') {
          this.store.updateTask(active.taskId, {
            agentActivity: latestTask.initialPromptDispatched ? 'turn_completed' : 'idle',
            agentActivityDetail: `Failed to launch ${active.profile.name}`,
            agentActivityUpdatedAt: new Date().toISOString(),
            progressNote: `Failed to launch ${active.profile.name} (tmux kept open — launch manually and click Send Task)`,
          });
        }
        return;
      }

      if (state === 'waiting_approval') {
        // Give the user extra grace time while a trust/login confirmation modal is visible
        deadline = Math.max(deadline, stage2Start + this.stage2TimeoutMs * 2);
        if (!active.waitingApprovalNotified) {
          active.waitingApprovalNotified = true;
          this.store.appendLog({
            runId: active.runId,
            taskId: active.taskId,
            stream: 'system',
            text: `Detected trust/login prompt in ${active.profile.name}; holding task injection until approved`,
          });
          const latestTask = this.store.getTask(active.taskId);
          if (latestTask && latestTask.status !== 'completed') {
            this.store.updateTask(active.taskId, {
              agentActivity: 'needs_input',
              agentActivityDetail: 'Waiting for trust/login confirmation',
              agentActivityUpdatedAt: new Date().toISOString(),
              progressNote:
                'Waiting for trust/login confirmation (auto-sends when ready, or click Send Task)',
            });
          }
        }
      } else if (state === 'ready') {
        // Brief settle so interactive TUI finishes enabling raw input / bracketed paste
        await new Promise((resolve) => setTimeout(resolve, 150));
        if (active.cancelled || active.finalized || active.promptInjected) {
          return;
        }
        const taskBeforeInject = this.store.getTask(active.taskId);
        if (!taskBeforeInject || taskBeforeInject.status === 'completed') {
          return;
        }

        // CRITICAL: When resuming a historical conversation without an explicit follow-up
        // instruction (no followUpPrompt / promptOverride), NEVER re-send task.title or old description!
        if (!active.shouldInjectPrompt) {
          active.promptInjected = true;
          active.lastActivityPollAtMs = 0;
          this.cleanupPromptFile(active.promptFilePath);
          this.store.appendLog({
            runId: active.runId,
            taskId: active.taskId,
            stream: 'system',
            text: `Stage 2: resumed ${active.profile.name} session ${active.resumeSessionId ?? ''} cleanly (no follow-up prompt injected)`,
          });
          const taskAfterResume = this.store.getTask(active.taskId);
          if (taskAfterResume && taskAfterResume.status !== 'completed') {
            this.store.updateTask(active.taskId, {
              initialPromptDispatched: true,
              progressNote: `Running ${active.profile.name} in tmux (resumed session)`,
            });
          }
          return;
        }

        try {
          await this.pastePromptToPaneAsync(active.paneId, active.prompt, {
            enterDelayMs: 150,
            existingFilePath: active.promptFilePath,
          });
          active.promptInjected = true;
          active.lastActivityPollAtMs = 0;
          this.cleanupPromptFile(active.promptFilePath);
          this.store.appendLog({
            runId: active.runId,
            taskId: active.taskId,
            stream: 'system',
            text: active.isResumingExistingSession
              ? `Stage 2: injected follow-up instruction into resumed ${active.profile.name} conversation`
              : `Stage 2: injected task prompt into ${active.profile.name} conversation`,
          });
          const taskAfterInject = this.store.getTask(active.taskId);
          if (taskAfterInject) {
            const nowIso = new Date().toISOString();
            const patch: UpdateTaskInput = {
              initialPromptDispatched: true,
              agentActivity: 'working',
              agentActivityDetail: active.isResumingExistingSession
                ? `Sent follow-up to ${active.profile.name}`
                : `Sent task to ${active.profile.name}, waiting for response...`,
              agentActivityUpdatedAt: nowIso,
            };
            if (taskAfterInject.status !== 'completed') {
              patch.progressNote = active.isResumingExistingSession
                ? `Running ${active.profile.name} in tmux (resumed with follow-up)`
                : `Running ${active.profile.name} in tmux`;
            }
            this.store.updateTask(active.taskId, patch);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.store.appendLog({
            runId: active.runId,
            taskId: active.taskId,
            stream: 'system',
            text: `Stage 2 prompt injection failed (${msg}); use "Send Task" to retry`,
          });
        }
        return;
      }

      if (Date.now() >= deadline) {
        if (!active.waitingApprovalNotified) {
          const latestTask = this.store.getTask(active.taskId);
          if (latestTask && latestTask.status !== 'completed') {
            this.store.updateTask(active.taskId, {
              progressNote:
                active.isResumingExistingSession && !active.shouldInjectPrompt
                  ? `Running ${active.profile.name} in tmux (resumed session)`
                  : 'Timed out waiting for terminal ready (focus terminal to check, then click Send Task)',
            });
          }
        }
        this.store.appendLog({
          runId: active.runId,
          taskId: active.taskId,
          stream: 'system',
          text: `Stage 2 timed out waiting for ${active.profile.name} ready prompt; tmux window kept alive`,
        });
        return;
      }
    }
  }

  /**
   * Passively re-attaches polling monitors to any persisted task whose latest tmux window
   * still exists in this runner's tmux session. Performs ZERO new window creation,
   * ZERO Stage-1 command launch, and ZERO Stage-2 prompt injection.
   */
  reattachExistingLiveWindows(): number {
    if (!this.isAvailable) {
      return 0;
    }

    const windowsOut = this.tryTmuxSync([
      'list-windows',
      '-t',
      exactSessionTarget(this.sessionName),
      '-F',
      '#{window_id}\t#{window_name}',
    ]);
    if (!windowsOut) {
      return 0;
    }

    const liveWindows = new Map<string, string>();
    for (const line of windowsOut.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      const [winId, winName] = trimmed.split('\t');
      if (winId) {
        liveWindows.set(winId, winName ?? '');
      }
    }
    if (liveWindows.size === 0) {
      return 0;
    }

    const panesOut = this.tryTmuxSync([
      'list-panes',
      '-s',
      '-t',
      exactSessionTarget(this.sessionName),
      '-F',
      '#{window_id}\t#{pane_id}\t#{pane_pid}\t#{pane_dead}',
    ]);
    const paneByWindowId = new Map<
      string,
      { paneId: string; panePid: number | null; paneDead: boolean }
    >();
    if (panesOut) {
      for (const line of panesOut.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) {
          continue;
        }
        const [winId, paneId, rawPid, deadFlag] = trimmed.split('\t');
        if (!winId || !paneId || paneByWindowId.has(winId)) {
          continue;
        }
        const parsedPid = rawPid ? Number.parseInt(rawPid, 10) : Number.NaN;
        paneByWindowId.set(winId, {
          paneId,
          panePid: Number.isInteger(parsedPid) && parsedPid > 0 ? parsedPid : null,
          paneDead: deadFlag === '1',
        });
      }
    }

    const { shellName } = resolveInteractiveShell(this.customShellPath);
    let attachedCount = 0;

    for (const task of this.store.listTasks()) {
      if (this.activeRunIdByTaskId.has(task.id)) {
        continue;
      }

      const activeRun = task.activeRunId
        ? this.store.getRun(task.activeRunId)
        : undefined;
      const candidateRun = activeRun ?? this.store.listRuns({ taskId: task.id })[0];
      if (
        !candidateRun ||
        candidateRun.targetKind !== 'cli' ||
        candidateRun.tmuxSession !== this.sessionName ||
        !candidateRun.tmuxWindowId ||
        !liveWindows.has(candidateRun.tmuxWindowId)
      ) {
        continue;
      }

      const paneInfo = paneByWindowId.get(candidateRun.tmuxWindowId);
      const resolvedPaneId = paneInfo?.paneId ?? candidateRun.tmuxPaneId;
      if (!resolvedPaneId || paneInfo?.paneDead) {
        continue;
      }

      const profile =
        this.store.getAgentProfile(candidateRun.targetId) ??
        (task.agentTarget.kind === 'cli'
          ? this.store.getAgentProfile(task.agentTarget.profileId)
          : undefined);
      if (!profile) {
        continue;
      }

      this.attachPassiveMonitor(task, candidateRun, profile, {
        paneId: resolvedPaneId,
        panePid: paneInfo?.panePid ?? candidateRun.pid ?? null,
        windowName:
          liveWindows.get(candidateRun.tmuxWindowId) ||
          candidateRun.tmuxWindowName ||
          sanitizeTmuxWindowName(profile.id, task.title),
        shellName,
      });
      attachedCount++;
    }

    return attachedCount;
  }

  private attachPassiveMonitor(
    task: Task,
    run: AgentRun,
    profile: AgentProfile,
    meta: {
      paneId: string;
      panePid: number | null;
      windowName: string;
      shellName: string;
    },
  ): ActiveTmuxRun {
    const existing = this.activeByRunId.get(run.id);
    if (existing) {
      return existing;
    }

    const active: ActiveTmuxRun = {
      runId: run.id,
      taskId: task.id,
      profile,
      sessionName: run.tmuxSession ?? this.sessionName,
      windowId: run.tmuxWindowId!,
      windowName: meta.windowName,
      paneId: meta.paneId,
      panePid: meta.panePid,
      workingDir: run.workingDir ?? task.workingDir ?? process.cwd(),
      prompt: '',
      promptFilePath: '',
      resumeSessionId: task.resumeSessionId ?? run.resumeSessionId ?? null,
      isResumingExistingSession: false,
      shouldInjectPrompt: false,
      passive: true,
      stage1Sent: true,
      launchedAtMs: Date.parse(run.startedAt) || Date.now(),
      baselineSessionIds: null,
      sessionCaptureScheduleMs: [],
      sessionCaptureIndex: 0,
      lastActivityPollAtMs: 0,
      lastSessionHintAtMs: 0,
      cachedSessionHint: null,
      shellName: meta.shellName,
      paused: run.status === 'paused',
      pausedPids: [],
      pendingSteers: [],
      cancelled: false,
      finalized: false,
      polling: false,
      promptInjected: true,
      waitingApprovalNotified: false,
      initialTimer: null,
      pollTimer: null,
      lastCapturedLines: [],
      recentVolatileKeys: new Map(),
      nonVolatileLineCount: 0,
      outputTail: [],
    };

    this.activeByRunId.set(run.id, active);
    this.activeRunIdByTaskId.set(task.id, run.id);
    this.startPaneMonitor(active);
    return active;
  }

  private inspectLiveReusablePane(
    task: Task,
    profile: AgentProfile,
  ): {
    run: AgentRun;
    active?: ActiveTmuxRun;
    paneId: string;
    panePid: number | null;
    paneCurrentCommand: string;
  } | null {
    const existingActive = this.findActive(task.id);
    const candidateRun = existingActive
      ? this.store.getRun(existingActive.runId)
      : (task.activeRunId ? this.store.getRun(task.activeRunId) : undefined) ??
        this.store.listRuns({ taskId: task.id })[0];

    if (
      !candidateRun ||
      candidateRun.targetKind !== 'cli' ||
      candidateRun.targetId !== profile.id ||
      !candidateRun.tmuxSession ||
      !candidateRun.tmuxWindowId
    ) {
      return null;
    }

    if (!this.hasWindow(candidateRun.tmuxSession, candidateRun.tmuxWindowId)) {
      return null;
    }

    const paneTarget =
      existingActive?.paneId || candidateRun.tmuxPaneId || candidateRun.tmuxWindowId;
    const metaOut = this.tryTmuxSync([
      'display-message',
      '-p',
      '-t',
      paneTarget,
      '#{pane_id}\t#{pane_dead}\t#{pane_current_command}\t#{pane_pid}',
    ]);
    if (!metaOut) {
      return null;
    }

    const [resolvedPaneId, deadFlag, paneCurrentCommand = '', rawPid] = metaOut
      .replace(/\r?\n$/, '')
      .split('\t');
    if (!resolvedPaneId || deadFlag === '1') {
      return null;
    }

    const parsedPid = rawPid ? Number.parseInt(rawPid, 10) : Number.NaN;
    const panePid = Number.isInteger(parsedPid) && parsedPid > 0 ? parsedPid : null;

    if (profile.id !== 'shell') {
      const stillBooting = Boolean(
        existingActive && !existingActive.passive && !existingActive.promptInjected,
      );
      if (!stillBooting && isBareShellCommand(paneCurrentCommand)) {
        return null;
      }
    }

    return {
      run: candidateRun,
      active: existingActive,
      paneId: resolvedPaneId,
      panePid,
      paneCurrentCommand,
    };
  }

  dispatchTask(taskId: string, options: CliDispatchOptions = {}): CliControlResult {
    this.requireTmuxPath();

    const task = this.store.getTask(taskId);
    if (!task) {
      throw notFound(`Task not found: ${taskId}`, 'TASK_NOT_FOUND');
    }

    const target = options.agentTarget ?? task.agentTarget;
    if (target.kind !== 'cli') {
      throw badRequest(
        `Task ${taskId} target is not a local CLI agent (got '${target.kind}')`,
        'INVALID_AGENT_TARGET',
      );
    }

    const profile = this.store.getAgentProfile(target.profileId);
    if (!profile) {
      throw notFound(
        `Agent profile not found: ${target.profileId}`,
        'PROFILE_NOT_FOUND',
      );
    }

    const workingDir = resolveValidatedWorkingDir(
      task,
      this.store.getSettings().defaultWorkingDir,
      options.workingDir,
    );
    const effectiveOptions =
      options.agentOptions !== undefined
        ? options.agentOptions
        : (task.agentOptions ?? null);
    const freshSession = options.freshSession === true;
    const explicitFollowUp =
      options.followUpPrompt?.trim() || options.promptOverride?.trim() || '';

    // 1. Reuse Live Window: if `!freshSession` and this task already has a live tmux window
    // running the same target CLI (not dead and not exited back to a bare shell), reuse it
    // without spawning a duplicate tmux window or re-sending the initial prompt!
    if (!freshSession) {
      const liveReusable = this.inspectLiveReusablePane(task, profile);
      if (liveReusable) {
        const now = new Date().toISOString();
        const { shellName } = resolveInteractiveShell(this.customShellPath);
        const active =
          liveReusable.active ??
          this.attachPassiveMonitor(task, liveReusable.run, profile, {
            paneId: liveReusable.paneId,
            panePid: liveReusable.panePid,
            windowName:
              liveReusable.run.tmuxWindowName ??
              sanitizeTmuxWindowName(profile.id, task.title),
            shellName,
          });

        if (liveReusable.run.status !== 'running') {
          this.store.updateRun(liveReusable.run.id, {
            status: 'running',
            endedAt: null,
          });
        }

        if (explicitFollowUp.length > 0) {
          active.promptInjected = true;
          active.lastActivityPollAtMs = 0;
          this.cleanupPromptFile(active.promptFilePath);
          const formatted = formatPromptWithWorkflow(
            explicitFollowUp,
            effectiveOptions?.workflow,
          );
          this.store.appendLog({
            runId: liveReusable.run.id,
            taskId: task.id,
            stream: 'steer',
            text: explicitFollowUp,
          });
          this.pastePromptToPaneSync(liveReusable.paneId, formatted, 140);
          const updatedTask = this.store.updateTask(task.id, {
            agentTarget: target,
            ...(options.agentOptions !== undefined
              ? { agentOptions: options.agentOptions }
              : {}),
            workingDir,
            status: 'in_progress',
            activeRunId: liveReusable.run.id,
            completedAt: null,
            initialPromptDispatched: true,
            agentActivity: 'working',
            agentActivityDetail: `Sent follow-up: ${explicitFollowUp.slice(0, 80)}`,
            agentActivityUpdatedAt: now,
            progressNote: `Steered: ${explicitFollowUp.slice(0, 120)}`,
          });
          return {
            run: this.store.getRun(liveReusable.run.id)!,
            task: updatedTask,
          };
        }

        this.store.appendLog({
          runId: liveReusable.run.id,
          taskId: task.id,
          stream: 'system',
          text: `Reused live tmux window ${liveReusable.run.tmuxWindowName ?? liveReusable.run.tmuxWindowId} (${liveReusable.run.tmuxWindowId}) without duplicate dispatch`,
        });
        const updatedTask = this.store.updateTask(task.id, {
          agentTarget: target,
          ...(options.agentOptions !== undefined
            ? { agentOptions: options.agentOptions }
            : {}),
          workingDir,
          status: 'in_progress',
          activeRunId: liveReusable.run.id,
          completedAt: null,
          initialPromptDispatched: true,
        });
        return {
          run: this.store.getRun(liveReusable.run.id)!,
          task: updatedTask,
        };
      }
    }

    // If an old/stale run was still tracked (e.g. CLI exited back to bare shell, profile changed,
    // or user explicitly requested `freshSession: true`), detach tracking cleanly without killing the window.
    if (this.activeRunIdByTaskId.has(taskId)) {
      this.detachTask(taskId);
    }

    // 2. Determine whether to resume remembered session ID or launch a brand-new conversation
    const hasCompatibleRememberedSession = Boolean(
      !freshSession &&
        task.resumeSessionId?.trim() &&
        (task.sessionProfileId == null || task.sessionProfileId === profile.id),
    );
    const effectiveResumeSessionId = freshSession
      ? null
      : options.resumeSessionId !== undefined
        ? options.resumeSessionId?.trim() || null
        : hasCompatibleRememberedSession
          ? task.resumeSessionId!.trim()
          : null;

    // 3. Anti-duplicate prompt injection policy:
    // - When resuming a remembered/imported session:
    //   * If `followUpPrompt` or `promptOverride` is non-empty -> inject ONLY that follow-up!
    //   * If `!task.initialPromptDispatched && options.resumeSessionId === undefined && task.description.trim()` ->
    //     backward-compatible first dispatch for tasks created directly with `resumeSessionId + description`
    //     (injects ONLY description, NEVER title).
    //   * Otherwise -> silent resume (`shouldInjectPrompt = false`), NEVER re-inject title or old description!
    // - When launching fresh (`freshSession` or first-time dispatch) -> inject full task prompt.
    let shouldInjectPrompt: boolean;
    let rawPrompt: string;
    if (effectiveResumeSessionId) {
      if (explicitFollowUp.length > 0) {
        shouldInjectPrompt = true;
        rawPrompt = explicitFollowUp;
      } else if (
        !task.initialPromptDispatched &&
        options.resumeSessionId === undefined &&
        task.description.trim().length > 0
      ) {
        shouldInjectPrompt = true;
        rawPrompt = task.description.trim();
      } else {
        shouldInjectPrompt = false;
        rawPrompt = '';
      }
    } else {
      shouldInjectPrompt = true;
      rawPrompt = buildPromptForProfile(
        profile,
        task,
        explicitFollowUp || undefined,
      );
    }

    const prompt = shouldInjectPrompt
      ? formatPromptWithWorkflow(rawPrompt, effectiveOptions?.workflow)
      : '';
    const { daemonUrl, mcpHttpUrl } = this.getUrls();

    const runId = crypto.randomUUID();
    const now = new Date().toISOString();
    const launchedAtMs = Date.now();
    const windowName = sanitizeTmuxWindowName(profile.id, task.title);
    const promptFilePath = shouldInjectPrompt
      ? this.writePromptFile(runId, prompt)
      : '';

    const isTwoStage = this.isTwoStageInteractiveProfile(profile);
    // Pre-assign deterministic UUID for brand-new Claude Code interactive sessions (`--session-id <uuid>`)
    const generatedClaudeSessionId =
      !effectiveResumeSessionId && isTwoStage && profile.id === 'claude'
        ? crypto.randomUUID()
        : null;
    const boundSessionId = effectiveResumeSessionId ?? generatedClaudeSessionId;
    const boundSessionProfileId = boundSessionId ? profile.id : null;
    const boundSessionAt = boundSessionId
      ? effectiveResumeSessionId &&
        task.resumeSessionId === effectiveResumeSessionId &&
        task.sessionBoundAt
        ? task.sessionBoundAt
        : now
      : null;

    // Snapshot existing session files BEFORE launching Codex / Antigravity so pollPane can
    // auto-discover and bind the newly created session ID cleanly!
    const baselineSessionIds =
      !boundSessionId &&
      isTwoStage &&
      (profile.id === 'codex' || profile.id === 'antigravity')
        ? snapshotKnownSessionIds(profile.id, this.sessionCaptureOptions)
        : null;

    const launchPlan = this.buildStage1LaunchCommand({
      profile,
      workingDir,
      taskId: task.id,
      taskTitle: task.title,
      mcpHttpUrl,
      promptFilePath,
      agentOptions: effectiveOptions,
      resumeSessionId: effectiveResumeSessionId,
      newSessionId: generatedClaudeSessionId,
    });

    let windowMeta: {
      windowId: string;
      paneId: string;
      panePid: number | null;
      shellName: string;
    };
    try {
      windowMeta = this.openTmuxWindow({
        windowName,
        workingDir,
        envVars: {
          PATH: buildEnrichedPath(process.env.PATH),
          KNOTTY_TASK_ID: task.id,
          KNOTTY_TASK_TITLE: task.title,
          KNOTTY_WORKDIR: workingDir,
          KNOTTY_DAEMON_URL: daemonUrl,
          KNOTTY_MCP_URL: mcpHttpUrl,
          KNOTTY_RUN_ID: runId,
          ...(boundSessionId ? { KNOTTY_RESUME_SESSION_ID: boundSessionId } : {}),
        },
      });
    } catch (err) {
      this.cleanupPromptFile(promptFilePath);
      throw err;
    }

    const active: ActiveTmuxRun = {
      runId,
      taskId: task.id,
      profile,
      sessionName: this.sessionName,
      windowId: windowMeta.windowId,
      windowName,
      paneId: windowMeta.paneId,
      panePid: windowMeta.panePid,
      workingDir,
      prompt,
      promptFilePath,
      resumeSessionId: boundSessionId,
      isResumingExistingSession: Boolean(effectiveResumeSessionId),
      shouldInjectPrompt,
      passive: false,
      stage1Sent: false,
      launchedAtMs,
      baselineSessionIds,
      sessionCaptureScheduleMs: baselineSessionIds
        ? [...this.sessionCaptureScheduleMs]
        : [],
      sessionCaptureIndex: 0,
      lastActivityPollAtMs: 0,
      lastSessionHintAtMs: 0,
      cachedSessionHint: null,
      shellName: windowMeta.shellName,
      paused: false,
      pausedPids: [],
      pendingSteers: [],
      cancelled: false,
      finalized: false,
      polling: false,
      promptInjected: false,
      waitingApprovalNotified: false,
      initialTimer: null,
      pollTimer: null,
      lastCapturedLines: [],
      recentVolatileKeys: new Map(),
      nonVolatileLineCount: 0,
      outputTail: [],
    };

    this.activeByRunId.set(runId, active);
    this.activeRunIdByTaskId.set(task.id, runId);

    const run = this.store.addRun({
      id: runId,
      taskId: task.id,
      targetKind: 'cli',
      targetId: profile.id,
      workingDir,
      pid: windowMeta.panePid,
      status: 'running',
      startedAt: now,
      endedAt: null,
      exitCode: null,
      error: null,
      tmuxSession: this.sessionName,
      tmuxWindowId: windowMeta.windowId,
      tmuxWindowName: windowName,
      tmuxPaneId: windowMeta.paneId,
      resumeSessionId: boundSessionId,
      sessionProfileId: boundSessionProfileId,
      sessionBoundAt: boundSessionAt,
    });

    const initialNote =
      launchPlan.mode === 'two-stage'
        ? effectiveResumeSessionId
          ? `Running ${profile.name} in tmux (resuming session)...`
          : `Running ${profile.name} in tmux...`
        : `Running ${profile.name} in tmux (${windowName})...`;

    const taskPatch: UpdateTaskInput = {
      agentTarget: target,
      ...(options.agentOptions !== undefined
        ? { agentOptions: options.agentOptions }
        : {}),
      workingDir,
      status: 'in_progress',
      activeRunId: runId,
      completedAt: null,
      progressNote: initialNote,
      agentActivity: shouldInjectPrompt ? 'working' : 'idle',
      agentActivityDetail: shouldInjectPrompt ? initialNote : null,
      agentActivityUpdatedAt: now,
    };

    if (freshSession) {
      taskPatch.resumeSessionId = boundSessionId;
      taskPatch.sessionProfileId = boundSessionProfileId;
      taskPatch.sessionBoundAt = boundSessionAt;
      taskPatch.initialPromptDispatched = false;
    } else if (boundSessionId) {
      taskPatch.resumeSessionId = boundSessionId;
      taskPatch.sessionProfileId = boundSessionProfileId;
      taskPatch.sessionBoundAt = boundSessionAt;
      if (effectiveResumeSessionId && !shouldInjectPrompt) {
        taskPatch.initialPromptDispatched = true;
      }
    } else if (options.resumeSessionId !== undefined) {
      taskPatch.resumeSessionId = null;
      taskPatch.sessionProfileId = null;
      taskPatch.sessionBoundAt = null;
    }

    const updatedTask = this.store.updateTask(task.id, taskPatch);

    this.store.appendLog({
      runId,
      taskId: task.id,
      stream: 'system',
      text: `Opened persistent tmux shell ${this.sessionName}:${windowName} (${windowMeta.windowId}) in ${workingDir} for ${profile.name}`,
    });

    if (generatedClaudeSessionId) {
      this.store.appendLog({
        runId,
        taskId: task.id,
        stream: 'system',
        text: `Bound claude session ID: ${generatedClaudeSessionId}`,
      });
    }

    this.startPaneMonitor(active);
    void this.runStagedLaunch(active, launchPlan);

    return {
      run,
      task: updatedTask,
    };
  }

  private stopTimers(active: ActiveTmuxRun): void {
    if (active.initialTimer) {
      clearTimeout(active.initialTimer);
      active.initialTimer = null;
    }
    if (active.pollTimer) {
      clearInterval(active.pollTimer);
      active.pollTimer = null;
    }
  }

  private startPaneMonitor(active: ActiveTmuxRun): void {
    const tick = () => {
      void this.pollPane(active);
    };

    active.initialTimer = setTimeout(() => {
      active.initialTimer = null;
      tick();
    }, Math.min(180, this.pollIntervalMs));
    active.initialTimer.unref?.();

    active.pollTimer = setInterval(tick, this.pollIntervalMs);
    active.pollTimer.unref?.();
  }

  private async pollPane(active: ActiveTmuxRun): Promise<void> {
    if (active.finalized || active.cancelled || active.polling) {
      return;
    }
    active.polling = true;

    try {
      let metaOut: string;
      try {
        metaOut = await this.tmuxAsync([
          'display-message',
          '-p',
          '-t',
          active.paneId,
          '#{pane_id}\t#{pane_dead}\t#{pane_dead_status}\t#{pane_pid}\t#{pane_current_command}',
        ]);
      } catch {
        // Pane/window was closed externally.
        if (!active.finalized && !active.cancelled) {
          this.detachPaneRun(active, null, true);
        }
        return;
      }

      if (active.finalized || active.cancelled) {
        return;
      }

      const [resolvedPaneId, deadFlag, deadStatusRaw, pidRaw, paneCurrentCommand] = metaOut
        .replace(/\r?\n$/, '')
        .split('\t');
      // tmux 3.8+ returns exit 0 with empty fields when a target pane no longer exists
      if (resolvedPaneId !== active.paneId) {
        if (!active.finalized && !active.cancelled) {
          this.detachPaneRun(active, null, true);
        }
        return;
      }

      let capturedRaw = '';
      try {
        capturedRaw = await this.tmuxAsync([
          'capture-pane',
          '-p',
          '-J',
          '-t',
          active.paneId,
          '-S',
          '-120',
        ]);
      } catch {
        // Pane vanished between display-message and capture-pane.
        if (!active.finalized && !active.cancelled) {
          this.detachPaneRun(active, null, true);
        }
        return;
      }

      if (active.finalized || active.cancelled) {
        return;
      }

      const parsedPid = pidRaw ? Number.parseInt(pidRaw, 10) : Number.NaN;
      if (Number.isInteger(parsedPid) && parsedPid > 0) {
        active.panePid = parsedPid;
      }

      const currentLines = normalizeCapturedPane(capturedRaw);
      const addedLines = diffCapturedLines(active.lastCapturedLines, currentLines);
      active.lastCapturedLines = currentLines;

      for (const line of addedLines) {
        if (isVolatileStatusLine(line)) {
          const normKey = normalizeVolatileLine(line);
          const lastSeenAt = active.recentVolatileKeys.get(normKey);
          if (
            lastSeenAt !== undefined &&
            active.nonVolatileLineCount - lastSeenAt < 12
          ) {
            continue;
          }
          active.recentVolatileKeys.set(normKey, active.nonVolatileLineCount);
          if (active.recentVolatileKeys.size > 32) {
            const oldestKey = active.recentVolatileKeys.keys().next().value;
            if (oldestKey !== undefined) {
              active.recentVolatileKeys.delete(oldestKey);
            }
          }
        } else {
          active.nonVolatileLineCount += 1;
        }

        if (!line.startsWith('[Knotty] Finished (exit ')) {
          active.outputTail.push(line.trim());
          if (active.outputTail.length > MAX_OUTPUT_TAIL_LINES) {
            active.outputTail.shift();
          }
        }
        this.store.appendLog({
          runId: active.runId,
          taskId: active.taskId,
          stream: 'stdout',
          text: line,
        });
      }

      // Gently auto-discover & bind session ID for Codex / Antigravity after launch
      await this.maybeBindDiscoveredSessionId(active);

      if (active.finalized || active.cancelled) {
        return;
      }

      // Throttled inner-agent activity classification (updates store ONLY on change!)
      await this.maybeUpdateAgentActivity(
        active,
        capturedRaw,
        deadFlag === '1',
        paneCurrentCommand ?? null,
      );

      if (deadFlag === '1') {
        const parsedExit =
          deadStatusRaw !== undefined && deadStatusRaw.trim() !== ''
            ? Number.parseInt(deadStatusRaw.trim(), 10)
            : Number.NaN;
        const exitCode = Number.isInteger(parsedExit) ? parsedExit : null;
        this.detachPaneRun(active, exitCode, false);
      }
    } finally {
      active.polling = false;
    }
  }

  private async maybeBindDiscoveredSessionId(active: ActiveTmuxRun): Promise<void> {
    if (
      !active.stage1Sent ||
      active.resumeSessionId ||
      !active.baselineSessionIds ||
      active.sessionCaptureIndex >= active.sessionCaptureScheduleMs.length
    ) {
      return;
    }

    const elapsedMs = Date.now() - active.launchedAtMs;
    const nextDueMs = active.sessionCaptureScheduleMs[active.sessionCaptureIndex]!;
    if (elapsedMs < nextDueMs) {
      return;
    }
    active.sessionCaptureIndex += 1;

    const alreadyBoundIds = new Set<string>();
    for (const task of this.store.listTasks()) {
      if (task.id !== active.taskId && task.resumeSessionId) {
        alreadyBoundIds.add(task.resumeSessionId);
      }
    }
    for (const other of this.activeByRunId.values()) {
      if (other.runId !== active.runId && other.resumeSessionId) {
        alreadyBoundIds.add(other.resumeSessionId);
      }
    }

    let boundId: string | null = null;
    try {
      boundId = await detectNewlyCreatedSessionId(active.profile.id, {
        ...this.sessionCaptureOptions,
        baselineIds: active.baselineSessionIds,
        workingDir: active.workingDir,
        launchedAtMs: active.launchedAtMs,
        alreadyBoundIds,
        promptHint: active.prompt,
      });
    } catch {
      return;
    }

    if (!boundId || active.cancelled || active.finalized) {
      return;
    }

    const boundAt = new Date().toISOString();
    active.resumeSessionId = boundId;
    active.baselineSessionIds = null;

    try {
      this.store.updateRun(active.runId, {
        resumeSessionId: boundId,
        sessionProfileId: active.profile.id,
        sessionBoundAt: boundAt,
      });
    } catch {
      // Ignore if run was pruned.
    }

    const curTask = this.store.getTask(active.taskId);
    if (curTask && !curTask.resumeSessionId) {
      this.store.updateTask(active.taskId, {
        resumeSessionId: boundId,
        sessionProfileId: active.profile.id,
        sessionBoundAt: boundAt,
      });
    }

    this.store.appendLog({
      runId: active.runId,
      taskId: active.taskId,
      stream: 'system',
      text: `Bound ${active.profile.id} session ID: ${boundId}`,
    });
  }

  private async maybeUpdateAgentActivity(
    active: ActiveTmuxRun,
    capturedRaw: string,
    paneDead: boolean,
    paneCurrentCommand: string | null,
  ): Promise<void> {
    if (active.finalized || active.cancelled || active.paused) {
      return;
    }

    const nowMs = Date.now();
    // Avoid falsely classifying the initial shell prompt as `turn_completed` before Stage 1/2 boots.
    if (!active.passive && !active.promptInjected && !paneDead) {
      if (!active.stage1Sent || nowMs - active.launchedAtMs < 1_500) {
        return;
      }
    }

    if (
      !paneDead &&
      active.lastActivityPollAtMs > 0 &&
      nowMs - active.lastActivityPollAtMs < this.activityPollIntervalMs
    ) {
      return;
    }
    active.lastActivityPollAtMs = nowMs;

    const currentTask = this.store.getTask(active.taskId);
    if (!currentTask) {
      return;
    }

    let sessionFileHint = active.cachedSessionHint;
    if (
      active.resumeSessionId &&
      (active.lastSessionHintAtMs === 0 ||
        nowMs - active.lastSessionHintAtMs >= this.activityPollIntervalMs)
    ) {
      active.lastSessionHintAtMs = nowMs;
      try {
        sessionFileHint = await readSessionFileActivityHint(
          active.profile.id,
          active.resumeSessionId,
          this.sessionCaptureOptions,
        );
        active.cachedSessionHint = sessionFileHint;
      } catch {
        // Keep previous hint or null on transient filesystem errors.
      }
    }

    if (active.finalized || active.cancelled) {
      return;
    }

    const latestTask = this.store.getTask(active.taskId);
    if (!latestTask) {
      return;
    }

    const prevActivity: AgentActivityState = latestTask.agentActivity ?? 'idle';
    const prevDetail = latestTask.agentActivityDetail ?? null;
    const classification = classifyAgentActivity({
      profileId: active.profile.id,
      paneText: capturedRaw,
      paneDead,
      paneCurrentCommand,
      sessionFileHint,
      hasDispatchedPrompt: Boolean(
        latestTask.initialPromptDispatched || active.promptInjected,
      ),
      previousActivity: prevActivity,
    });

    const activityChanged = classification.activity !== prevActivity;
    const detailChanged = classification.detail !== prevDetail;
    if (!activityChanged && !detailChanged) {
      return;
    }

    const nowIso = new Date().toISOString();
    const patch: UpdateTaskInput = {
      agentActivity: classification.activity,
      agentActivityDetail: classification.detail,
      agentActivityUpdatedAt: nowIso,
    };

    const shouldRecordMilestone = Boolean(
      classification.milestoneSummary &&
        (activityChanged ||
          classification.activity === 'needs_input' ||
          classification.activity === 'turn_completed' ||
          classification.activity === 'working'),
    );
    if (shouldRecordMilestone && classification.milestoneSummary) {
      const nextMilestones = appendTaskProgressMilestone(
        latestTask.progressMilestones,
        {
          timestamp: nowIso,
          summary: classification.milestoneSummary,
          activity: classification.activity,
          source: sessionFileHint?.lastAssistantText ? 'session' : 'terminal',
        },
      );
      patch.progressMilestones = nextMilestones;
    }

    // NEVER overwrite `progress` or `progressNote` from terminal polling so higher-precision MCP updates stay intact!
    this.store.updateTask(active.taskId, patch);
  }

  /**
   * Decoupled pane detachment: when the user exits the shell or closes the tmux window,
   * stop polling and mark the run ended cleanly while leaving `task.status` completely untouched.
   */
  private detachPaneRun(
    active: ActiveTmuxRun,
    exitCode: number | null,
    closedExternally: boolean,
  ): void {
    if (active.finalized) {
      return;
    }
    active.finalized = true;
    this.stopTimers(active);
    this.cleanupPromptFile(active.promptFilePath);

    this.activeByRunId.delete(active.runId);
    if (this.activeRunIdByTaskId.get(active.taskId) === active.runId) {
      this.activeRunIdByTaskId.delete(active.taskId);
    }

    if (active.cancelled) {
      return;
    }

    const endedAt = new Date().toISOString();
    this.store.appendLog({
      runId: active.runId,
      taskId: active.taskId,
      stream: 'system',
      text: closedExternally
        ? `tmux window ${active.windowName} (${active.windowId}) closed — task status left untouched`
        : `tmux shell in ${active.windowName} (${active.windowId}) exited (code ${exitCode ?? 'unknown'}) — task status left untouched`,
    });
    this.store.updateRun(active.runId, {
      status: 'cancelled',
      endedAt,
      exitCode,
      error: null,
    });

    // Clear activeRunId pointer & settle activity only; NEVER alter task.status, task.progress, or task.completedAt
    const currentTask = this.store.getTask(active.taskId);
    if (currentTask) {
      const hasDispatched = Boolean(
        currentTask.initialPromptDispatched || active.promptInjected,
      );
      const nextActivity: AgentActivityState = hasDispatched
        ? 'turn_completed'
        : 'idle';
      const nextDetail = hasDispatched
        ? active.profile.id === 'shell'
          ? 'Terminal session exited'
          : 'CLI session exited — click Resume to continue'
        : null;
      const patch: UpdateTaskInput = {};
      if (currentTask.activeRunId === active.runId) {
        patch.activeRunId = null;
      }
      if (
        (currentTask.agentActivity ?? 'idle') !== nextActivity ||
        (currentTask.agentActivityDetail ?? null) !== nextDetail
      ) {
        patch.agentActivity = nextActivity;
        patch.agentActivityDetail = nextDetail;
        patch.agentActivityUpdatedAt = endedAt;
      }
      if (Object.keys(patch).length > 0) {
        this.store.updateTask(active.taskId, patch);
      }
    }
  }

  private collectActivePids(active: ActiveTmuxRun, includePanePid: boolean): number[] {
    const pidSet = new Set<number>();
    if (active.panePid) {
      for (const descendant of collectDescendantPids(active.panePid)) {
        pidSet.add(descendant);
      }
      if (includePanePid) {
        pidSet.add(active.panePid);
      }
    }
    for (const savedPid of active.pausedPids) {
      if (includePanePid || savedPid !== active.panePid) {
        pidSet.add(savedPid);
      }
    }
    return [...pidSet];
  }

  private signalChildPidsWithRetry(
    active: ActiveTmuxRun,
    signal: NodeJS.Signals,
    maxWaitMs = 1_500,
  ): number[] {
    const deadline = Date.now() + maxWaitMs;
    while (true) {
      const candidates = this.collectActivePids(active, false);
      const signalled: number[] = [];
      for (const pid of candidates) {
        if (!Number.isInteger(pid) || pid <= 0) {
          continue;
        }
        try {
          process.kill(pid, signal);
          signalled.push(pid);
        } catch {
          // Transient child (e.g. startup helper) may have exited between `ps` and `kill`.
        }
      }
      if (signalled.length > 0) {
        return signalled;
      }
      if (!active.panePid || Date.now() >= deadline) {
        return [];
      }
      // Verify pane wrapper is still alive before waiting further.
      try {
        process.kill(active.panePid, 0);
      } catch {
        return [];
      }
      sleepSyncMs(25);
    }
  }

  steer(runOrTaskId: string, instruction: string): CliControlResult {
    const trimmed = instruction.trim();
    if (!trimmed) {
      throw badRequest('Steering instruction must not be empty', 'EMPTY_STEER');
    }

    const active = this.findActive(runOrTaskId);
    if (!active) {
      throw notFound(
        `No active tmux run found for: ${runOrTaskId}`,
        'ACTIVE_RUN_NOT_FOUND',
      );
    }

    // Prevent pending Stage 2 auto-injection from double-sending after a manual steer / Send Task
    active.promptInjected = true;
    this.cleanupPromptFile(active.promptFilePath);

    this.store.appendLog({
      runId: active.runId,
      taskId: active.taskId,
      stream: 'steer',
      text: trimmed,
    });

    // While paused inside an interactive login shell, queue steering instructions so they
    // aren't executed as raw zsh shell commands while the agent job is suspended; resume() flushes them!
    if (active.paused) {
      active.pendingSteers.push(instruction);
    } else {
      try {
        this.pastePromptToPaneSync(active.paneId, instruction, 140);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.store.appendLog({
          runId: active.runId,
          taskId: active.taskId,
          stream: 'system',
          text: `Steering instruction recorded, but tmux paste-buffer failed (${msg})`,
        });
      }
    }

    const run = this.store.getRun(active.runId)!;
    active.lastActivityPollAtMs = 0;
    const task = this.store.updateTask(active.taskId, {
      initialPromptDispatched: true,
      agentActivity: 'working',
      agentActivityDetail: `Steered: ${trimmed.slice(0, 80)}`,
      agentActivityUpdatedAt: new Date().toISOString(),
      progressNote: `Steered: ${trimmed.slice(0, 120)}`,
    });

    return { run, task };
  }

  /**
   * Sends a prompt directly into a still-open tmux pane associated with a historical/detached run
   * (e.g. clicking "Send Task" after stopping tracking or restarting the daemon).
   */
  steerDetachedRun(run: AgentRun, instruction: string): CliControlResult {
    const trimmed = instruction.trim();
    if (!trimmed) {
      throw badRequest('Steering instruction must not be empty', 'EMPTY_STEER');
    }
    const session = run.tmuxSession;
    const windowId = run.tmuxWindowId;
    const paneTarget = run.tmuxPaneId || run.tmuxWindowId;
    if (!session || !windowId || !paneTarget || !this.hasWindow(session, windowId)) {
      throw conflict(
        `tmux window for run ${run.id} is no longer open`,
        'TMUX_WINDOW_CLOSED',
      );
    }

    this.store.appendLog({
      runId: run.id,
      taskId: run.taskId,
      stream: 'steer',
      text: trimmed,
    });

    this.pastePromptToPaneSync(paneTarget, instruction, 140);

    const task = this.store.updateTask(run.taskId, {
      progressNote: `Steered: ${trimmed.slice(0, 120)}`,
    });
    return { run, task };
  }

  pause(runOrTaskId: string): CliControlResult {
    const active = this.findActive(runOrTaskId);
    if (!active) {
      throw notFound(
        `No active tmux run found for: ${runOrTaskId}`,
        'ACTIVE_RUN_NOT_FOUND',
      );
    }

    if (!active.paused) {
      // Never SIGSTOP `pane_pid` itself: tmux monitors `pane_pid` via waitpid(WUNTRACED)
      // and immediately sends SIGCONT to the entire process group if `pane_pid` stops.
      // Stopping only the descendant child PIDs keeps the wrapper waiting while freezing the agent.
      const signalledPids = this.signalChildPidsWithRetry(active, 'SIGSTOP');
      if (signalledPids.length === 0) {
        throw conflict('Failed to send SIGSTOP to tmux pane child process', 'SIGNAL_FAILED');
      }
      active.paused = true;
      active.pausedPids = signalledPids;
      this.store.appendLog({
        runId: active.runId,
        taskId: active.taskId,
        stream: 'system',
        text: `Process paused (SIGSTOP -> ${signalledPids.join(', ')})`,
      });
    }

    const run = this.store.updateRun(active.runId, { status: 'paused' });
    const task = this.store.updateTask(active.taskId, {
      status: 'paused',
      progressNote: 'Paused by user',
    });

    return { run, task };
  }

  resume(runOrTaskId: string): CliControlResult {
    const active = this.findActive(runOrTaskId);
    if (!active) {
      throw notFound(
        `No active tmux run found for: ${runOrTaskId}`,
        'ACTIVE_RUN_NOT_FOUND',
      );
    }

    if (active.paused) {
      const childPids = this.collectActivePids(active, false);
      const reversed = [...childPids].reverse();

      // When running inside a job-controlled interactive shell (zsh/bash), SIGSTOP moves the
      // foreground agent into the shell's suspended job table; `fg` restores foreground TTY
      // ownership (tcsetpgrp) AND sends SIGCONT cleanly so stdin/TUI stays interactive!
      const currentCmd = this.tryTmuxSync([
        'display-message',
        '-p',
        '-t',
        active.paneId,
        '#{pane_current_command}',
      ])?.trim();

      let resumedViaFg = false;
      if (currentCmd && currentCmd === active.shellName) {
        const fgOut = this.tryTmuxSync(['send-keys', '-t', active.paneId, 'fg', 'Enter']);
        resumedViaFg = fgOut !== null;
      }

      const signalled = sendSignalToPids(reversed, 'SIGCONT');
      if (!resumedViaFg && signalled === 0) {
        throw conflict('Failed to send SIGCONT to tmux pane child process', 'SIGNAL_FAILED');
      }

      active.paused = false;
      active.pausedPids = [];

      const queuedSteers = active.pendingSteers.splice(0);
      if (queuedSteers.length > 0) {
        const flushTimer = setTimeout(() => {
          this.pendingEnterTimers.delete(flushTimer);
          if (active.cancelled || active.finalized || active.paused) {
            return;
          }
          for (const queued of queuedSteers) {
            try {
              this.pastePromptToPaneSync(active.paneId, queued, 120);
            } catch {
              // Ignore paste errors if pane closed.
            }
          }
        }, 160);
        flushTimer.unref?.();
        this.pendingEnterTimers.add(flushTimer);
      }

      this.store.appendLog({
        runId: active.runId,
        taskId: active.taskId,
        stream: 'system',
        text: resumedViaFg
          ? `Process resumed (fg + SIGCONT -> ${reversed.join(', ')})`
          : `Process resumed (SIGCONT -> ${reversed.join(', ')})`,
      });
    }

    const run = this.store.updateRun(active.runId, { status: 'running' });
    const task = this.store.updateTask(active.taskId, {
      status: 'in_progress',
      progressNote: `Running ${active.profile.name} in tmux (${active.windowName})`,
    });

    return { run, task };
  }

  /**
   * Detaches Knotty's tracking (polling + Stage-2 auto-injection) for a task without
   * killing or interrupting the user's tmux window or CLI process.
   */
  detachTask(runOrTaskId: string): void {
    const active = this.findActive(runOrTaskId);
    if (!active) {
      return;
    }

    active.cancelled = true;
    active.finalized = true;
    this.stopTimers(active);

    if (active.paused) {
      const currentCmd = this.tryTmuxSync([
        'display-message',
        '-p',
        '-t',
        active.paneId,
        '#{pane_current_command}',
      ])?.trim();
      if (currentCmd && currentCmd === active.shellName) {
        this.tryTmuxSync(['send-keys', '-t', active.paneId, 'fg', 'Enter']);
      }
      const childPids = this.collectActivePids(active, false);
      sendSignalToPids([...childPids].reverse(), 'SIGCONT');
      active.paused = false;
      active.pausedPids = [];
      active.pendingSteers = [];
    }

    this.cleanupPromptFile(active.promptFilePath);
    this.activeByRunId.delete(active.runId);
    if (this.activeRunIdByTaskId.get(active.taskId) === active.runId) {
      this.activeRunIdByTaskId.delete(active.taskId);
    }

    this.store.updateRun(active.runId, {
      status: 'cancelled',
      endedAt: new Date().toISOString(),
    });
  }

  cancel(runOrTaskId: string): CliControlResult {
    const active = this.findActive(runOrTaskId);
    if (!active) {
      throw notFound(
        `No active tmux run found for: ${runOrTaskId}`,
        'ACTIVE_RUN_NOT_FOUND',
      );
    }

    active.cancelled = true;
    active.finalized = true;
    this.stopTimers(active);

    const now = new Date().toISOString();

    // If previously SIGSTOP'd, unfreeze so we never leave a frozen process in the user's tmux pane.
    if (active.paused) {
      const currentCmd = this.tryTmuxSync([
        'display-message',
        '-p',
        '-t',
        active.paneId,
        '#{pane_current_command}',
      ])?.trim();
      if (currentCmd && currentCmd === active.shellName) {
        this.tryTmuxSync(['send-keys', '-t', active.paneId, 'fg', 'Enter']);
      }
      const childPids = this.collectActivePids(active, false);
      sendSignalToPids([...childPids].reverse(), 'SIGCONT');
      active.paused = false;
      active.pausedPids = [];
      active.pendingSteers = [];
    }

    this.store.appendLog({
      runId: active.runId,
      taskId: active.taskId,
      stream: 'system',
      text: `Stopped Knotty task tracking (tmux window ${active.windowName} (${active.windowId}) kept alive)`,
    });

    this.cleanupPromptFile(active.promptFilePath);
    this.activeByRunId.delete(active.runId);
    if (this.activeRunIdByTaskId.get(active.taskId) === active.runId) {
      this.activeRunIdByTaskId.delete(active.taskId);
    }

    const run = this.store.updateRun(active.runId, {
      status: 'cancelled',
      endedAt: now,
    });
    const task = this.store.updateTask(active.taskId, {
      status: 'pending',
      activeRunId: null,
      progressNote: 'Stopped task tracking (tmux window kept open)',
    });

    return { run, task };
  }

  async captureScreen(run?: AgentRun | null): Promise<TaskScreenResponse> {
    const unavailable = (): TaskScreenResponse => ({
      available: false,
      ansiScreen: '',
      plainScreen: '',
      cols: 0,
      rows: 0,
      paneDead: false,
      paneDeadStatus: null,
      session: run?.tmuxSession ?? null,
      windowId: run?.tmuxWindowId ?? null,
      windowName: run?.tmuxWindowName ?? null,
      paneId: run?.tmuxPaneId ?? null,
    });

    if (!run || !this.isAvailable) {
      return unavailable();
    }

    const target = run.tmuxPaneId || run.tmuxWindowId;
    if (!target) {
      return unavailable();
    }

    let metaOut: string;
    try {
      metaOut = await this.tmuxAsync([
        'display-message',
        '-p',
        '-t',
        target,
        '#{pane_width}\t#{pane_height}\t#{pane_dead}\t#{pane_dead_status}\t#{window_id}\t#{pane_id}\t#{session_name}\t#{window_name}',
      ]);
    } catch {
      return unavailable();
    }

    const [
      colsRaw,
      rowsRaw,
      deadRaw,
      deadStatusRaw,
      resolvedWindowId,
      resolvedPaneId,
      resolvedSession,
      resolvedWindowName,
    ] = metaOut.replace(/\r?\n$/, '').split('\t');

    if (!resolvedPaneId) {
      return unavailable();
    }

    const paneTarget = resolvedPaneId || target;
    let ansiRaw: string;
    try {
      ansiRaw = await this.tmuxAsync([
        'capture-pane',
        '-e',
        '-p',
        '-t',
        paneTarget,
      ]);
    } catch {
      return unavailable();
    }

    const parsedCols = colsRaw ? Number.parseInt(colsRaw, 10) : 0;
    const parsedRows = rowsRaw ? Number.parseInt(rowsRaw, 10) : 0;
    const paneDead = deadRaw === '1';
    const parsedDeadStatus =
      deadStatusRaw !== undefined && deadStatusRaw.trim() !== ''
        ? Number.parseInt(deadStatusRaw.trim(), 10)
        : Number.NaN;
    const { ansiScreen, plainScreen } = formatCapturedScreen(ansiRaw);

    return {
      available: true,
      ansiScreen,
      plainScreen,
      cols: Number.isInteger(parsedCols) && parsedCols > 0 ? parsedCols : 0,
      rows: Number.isInteger(parsedRows) && parsedRows > 0 ? parsedRows : 0,
      paneDead,
      paneDeadStatus: Number.isInteger(parsedDeadStatus) ? parsedDeadStatus : null,
      session: run.tmuxSession || resolvedSession || null,
      windowId: resolvedWindowId || run.tmuxWindowId || null,
      windowName: resolvedWindowName || run.tmuxWindowName || null,
      paneId: resolvedPaneId || run.tmuxPaneId || null,
    };
  }

  async focusWindow(run: AgentRun): Promise<TaskFocusResponse> {
    const session = run.tmuxSession;
    const windowId = run.tmuxWindowId;
    if (!session || !windowId) {
      throw conflict(
        `Run ${run.id} does not have an associated tmux window`,
        'NO_TMUX_WINDOW',
      );
    }

    const tmuxPath = this.requireTmuxPath();
    const windowIndex = await this.resolveWindowIndexInSession(session, windowId);
    if (windowIndex === null) {
      throw conflict(
        `tmux window ${windowId} in session "${session}" is no longer open`,
        'TMUX_WINDOW_CLOSED',
      );
    }

    const exactSession = exactSessionTarget(session);
    const windowTarget = exactSessionWindowTarget(session, windowIndex);

    this.configureSessionOptions(session, windowId);
    await this.tmuxAsync(['select-window', '-t', windowTarget]);

    let clientTtys: string[] = [];
    try {
      const clientsOut = await this.tmuxAsync([
        'list-clients',
        '-t',
        exactSession,
        '-F',
        '#{client_tty}',
      ]);
      clientTtys = clientsOut
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
    } catch {
      clientTtys = [];
    }

    const windowLabel = run.tmuxWindowName ? `${run.tmuxWindowName} (${windowId})` : windowId;

    if (this.focusTerminalImpl) {
      return this.focusTerminalImpl({
        tmuxPath,
        session,
        exactSession,
        windowId,
        windowIndex,
        windowTarget,
        windowName: run.tmuxWindowName ?? null,
        clientTtys,
      });
    }

    if (process.platform === 'darwin') {
      if (fs.existsSync(ITERM2_APP_PATH)) {
        try {
          const { stdout } = await execFileAsync('osascript', [
            '-e',
            ITERM2_FOCUS_APPLESCRIPT,
            '--',
            tmuxPath,
            exactSession,
            windowTarget,
            ...clientTtys,
          ]);
          const action = stdout.trim();
          if (action === 'reused') {
            await this.tmuxAsync(['select-window', '-t', windowTarget]).catch(() => {});
            for (const tty of clientTtys) {
              await this.tmuxAsync(['refresh-client', '-t', tty]).catch(() => {});
            }
          }
          return {
            focused: true,
            mechanism: 'iterm2',
            session,
            windowId,
            message:
              action === 'reused'
                ? `Focused existing iTerm2 session on tmux window ${windowLabel}`
                : `Opened iTerm2 attached to tmux session "${session}" at window ${windowLabel}`,
          };
        } catch {
          // Fall back to Terminal.app below.
        }
      }

      try {
        const { stdout } = await execFileAsync('osascript', [
          '-e',
          TERMINAL_FOCUS_APPLESCRIPT,
          '--',
          tmuxPath,
          exactSession,
          windowTarget,
          ...clientTtys,
        ]);
        const action = stdout.trim();
        if (action === 'reused') {
          await this.tmuxAsync(['select-window', '-t', windowTarget]).catch(() => {});
          for (const tty of clientTtys) {
            await this.tmuxAsync(['refresh-client', '-t', tty]).catch(() => {});
          }
        }
        return {
          focused: true,
          mechanism: 'terminal',
          session,
          windowId,
          message:
            action === 'reused'
              ? `Focused existing Terminal tab on tmux window ${windowLabel}`
              : `Opened Terminal attached to tmux session "${session}" at window ${windowLabel}`,
        };
      } catch {
        // Fall back to pure tmux window selection.
      }
    }

    return {
      focused: true,
      mechanism: 'tmux',
      session,
      windowId,
      message: `Selected tmux window ${windowLabel} in session "${session}"`,
    };
  }

  async focusAntigravityApp(): Promise<TaskFocusResponse> {
    if (this.openAppImpl) {
      await this.openAppImpl('Antigravity');
      return {
        focused: true,
        mechanism: 'antigravity',
        session: null,
        windowId: null,
        message: 'Activated Antigravity Desktop',
      };
    }

    if (process.platform === 'darwin') {
      try {
        await execFileAsync('open', ['-a', 'Antigravity']);
      } catch {
        if (fs.existsSync(ANTIGRAVITY_APP_PATH)) {
          await execFileAsync('open', [ANTIGRAVITY_APP_PATH]);
        } else {
          throw conflict(
            'Antigravity Desktop application (/Applications/Antigravity.app) is not installed',
            'APP_NOT_INSTALLED',
          );
        }
      }
    }

    return {
      focused: true,
      mechanism: 'antigravity',
      session: null,
      windowId: null,
      message: 'Activated Antigravity Desktop',
    };
  }

  /**
   * Test-only cleanup helper to destroy an isolated test tmux session.
   * Never invoked by production task cancellation, deletion, or daemon shutdown.
   */
  killSessionForTesting(sessionName: string = this.sessionName): boolean {
    return (
      this.tryTmuxSync(['kill-session', '-t', exactSessionTarget(sessionName)]) !==
      null
    );
  }

  async shutdown(): Promise<void> {
    const activeList = [...this.activeByRunId.values()];
    for (const active of activeList) {
      active.cancelled = true;
      active.finalized = true;
      this.stopTimers(active);
      this.cleanupPromptFile(active.promptFilePath);
    }
    this.activeByRunId.clear();
    this.activeRunIdByTaskId.clear();

    for (const timer of this.pendingEnterTimers) {
      clearTimeout(timer);
    }
    this.pendingEnterTimers.clear();
  }
}
