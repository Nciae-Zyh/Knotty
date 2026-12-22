import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  ExternalAgentSessionSchema,
  ExternalAgentSessionsResponseSchema,
  type ExternalAgentSession,
  type ExternalAgentSessionsResponse,
  type Task,
} from '@knotty/shared';
import type { SessionFileActivityHint } from './agent-activity.js';
import { buildEnrichedPath, findExecutable } from './detect-agents.js';

const execFileAsync = promisify(execFile);

export const DEFAULT_EXTERNAL_SESSION_LIMIT = 40;
export const MAX_EXTERNAL_SESSION_LIMIT = 100;
const DEFAULT_AGY_LIST_TIMEOUT_MS = 3_000;
const CODEX_ROLLOUT_HEAD_BYTES = 8 * 1024;
const DEFAULT_SESSION_TAIL_BYTES = 32 * 1024;
const AGY_ACTIVITY_CACHE_TTL_MS = 12_000;
const SESSION_WORKING_FRESHNESS_MS = 120_000;
const MAX_TITLE_CHARS = 96;
const MAX_PREVIEW_CHARS = 160;

const SUPPORTED_SESSION_PROFILES = new Set(['antigravity', 'codex', 'claude']);

const UUID_ROLLOUT_RE =
  /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
const UUID_DB_FILE_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.db$/i;

const AGY_LIST_ROW_RE =
  /^(\S+)\s+([0-9]+(?:\.[0-9]+)?\s*(?:[KMGT]?B))\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})\s+(active|idle)\s*(.*)$/i;

const BARE_SLASH_CMD_RE = /^\/[a-zA-Z0-9:_-]+$/;

export interface DiscoverExternalSessionsOptions {
  profileId?: string;
  query?: string;
  limit?: number;
  existingTasks?: readonly Pick<Task, 'id' | 'resumeSessionId'>[];
  codexIndexPath?: string;
  codexSessionsDir?: string;
  claudeHistoryPath?: string;
  agyCommand?: string;
  agyTimeoutMs?: number;
  runAgyListImpl?: () => Promise<string | null>;
}

function stripAnsiSimple(raw: string): string {
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-Z\\-_]/g, '');
}

function normalizeInlineText(raw: string, maxChars: number): string {
  const collapsed = raw.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (collapsed.length <= maxChars) {
    return collapsed;
  }
  return `${collapsed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function parseTimestampToIso(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw > 0 && raw < 1e12 ? raw * 1000 : raw;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return null;
    }
    const ms = Date.parse(trimmed);
    if (!Number.isNaN(ms)) {
      return new Date(ms).toISOString();
    }
  }
  return null;
}

function parseLocalDateTimeToIso(raw: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(
    raw.trim(),
  );
  if (!match) {
    return null;
  }
  const year = Number.parseInt(match[1]!, 10);
  const month = Number.parseInt(match[2]!, 10);
  const day = Number.parseInt(match[3]!, 10);
  const hour = Number.parseInt(match[4]!, 10);
  const minute = Number.parseInt(match[5]!, 10);
  const second = match[6] ? Number.parseInt(match[6], 10) : 0;

  const date = new Date(year, month - 1, day, hour, minute, second, 0);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function extractJsonStringField(text: string, fieldName: string): string | null {
  const re = new RegExp(`"${fieldName}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`);
  const match = re.exec(text);
  if (!match) {
    return null;
  }
  try {
    const parsed = JSON.parse(`"${match[1]}"`);
    return typeof parsed === 'string' && parsed.trim().length > 0
      ? parsed.trim()
      : null;
  } catch {
    return null;
  }
}

function isBoilerplateCodexText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) {
    return true;
  }
  return (
    trimmed.startsWith('<environment_context>') ||
    trimmed.startsWith('<INSTRUCTIONS>') ||
    trimmed.startsWith('# AGENTS.md') ||
    trimmed.startsWith('<user_instructions>') ||
    trimmed.startsWith('<permissions ')
  );
}

export function extractCodexRolloutHead(filePath: string): {
  workingDir: string | null;
  preview: string | null;
} {
  let fd: number | null = null;
  let head = '';
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.allocUnsafe(CODEX_ROLLOUT_HEAD_BYTES);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    head = buf.toString('utf8', 0, bytesRead);
  } catch {
    return { workingDir: null, preview: null };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close failure.
      }
    }
  }

  if (!head.trim()) {
    return { workingDir: null, preview: null };
  }

  const lines = head.split(/\r?\n/);
  const firstLine = lines[0] ?? '';

  let workingDir: string | null = null;
  try {
    const parsed = JSON.parse(firstLine) as {
      type?: unknown;
      payload?: { cwd?: unknown };
    };
    if (
      typeof parsed?.payload?.cwd === 'string' &&
      parsed.payload.cwd.trim().length > 0
    ) {
      workingDir = parsed.payload.cwd.trim();
    }
  } catch {
    // Real Codex `session_meta` lines embed a long `base_instructions` prompt (> 16KB),
    // truncating line 1 inside the 8KB read window while `"cwd"` appears in the first ~500 bytes.
    const baseInstrIdx = firstLine.indexOf('"base_instructions"');
    const searchSlice = baseInstrIdx > 0 ? firstLine.slice(0, baseInstrIdx) : firstLine;
    workingDir = extractJsonStringField(searchSlice, 'cwd');
  }

  let preview: string | null = null;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]?.trim();
    if (!line) {
      continue;
    }
    try {
      const entry = JSON.parse(line) as {
        type?: unknown;
        payload?: {
          type?: unknown;
          role?: unknown;
          message?: unknown;
          content?: unknown;
        };
      };
      if (
        entry.type === 'event_msg' &&
        entry.payload?.type === 'user_message' &&
        typeof entry.payload.message === 'string' &&
        !isBoilerplateCodexText(entry.payload.message)
      ) {
        preview = normalizeInlineText(entry.payload.message, MAX_PREVIEW_CHARS);
        break;
      }
      if (
        entry.type === 'response_item' &&
        entry.payload?.role === 'user' &&
        Array.isArray(entry.payload.content)
      ) {
        for (const block of entry.payload.content) {
          if (
            block &&
            typeof block === 'object' &&
            typeof (block as { text?: unknown }).text === 'string'
          ) {
            const candidate = (block as { text: string }).text;
            if (!isBoilerplateCodexText(candidate)) {
              preview = normalizeInlineText(candidate, MAX_PREVIEW_CHARS);
              break;
            }
          }
        }
        if (preview) {
          break;
        }
      }
    } catch {
      // Truncated trailing line within the 8KB window — stop scanning safely.
      break;
    }
  }

  return { workingDir, preview };
}

function collectCodexRolloutFiles(sessionsDir: string): {
  byUuid: Map<string, string>;
  allFiles: { basename: string; fullPath: string }[];
} {
  const byUuid = new Map<string, string>();
  const allFiles: { basename: string; fullPath: string }[] = [];

  if (!sessionsDir || !fs.existsSync(sessionsDir)) {
    return { byUuid, allFiles };
  }

  const walk = (dir: string, depth: number) => {
    if (depth > 6) {
      return;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath, depth + 1);
      } else if (
        entry.isFile() &&
        entry.name.startsWith('rollout-') &&
        entry.name.endsWith('.jsonl')
      ) {
        allFiles.push({ basename: entry.name, fullPath });
        const uuidMatch = UUID_ROLLOUT_RE.exec(entry.name);
        if (uuidMatch) {
          byUuid.set(uuidMatch[1]!.toLowerCase(), fullPath);
        }
      }
    }
  };

  walk(sessionsDir, 0);
  return { byUuid, allFiles };
}

export function discoverCodexSessions(options?: {
  codexIndexPath?: string;
  codexSessionsDir?: string;
}): ExternalAgentSession[] {
  const codexHome = path.join(os.homedir(), '.codex');
  const indexPath =
    options?.codexIndexPath ?? path.join(codexHome, 'session_index.jsonl');
  const sessionsDir =
    options?.codexSessionsDir ?? path.join(codexHome, 'sessions');

  let content: string;
  try {
    content = fs.readFileSync(indexPath, 'utf8');
  } catch {
    return [];
  }

  const deduped = new Map<
    string,
    { id: string; threadName: string; updatedAt: string; updatedMs: number }
  >();

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    try {
      const record = JSON.parse(line) as {
        id?: unknown;
        thread_name?: unknown;
        updated_at?: unknown;
      };
      if (typeof record.id !== 'string' || !record.id.trim()) {
        continue;
      }
      const id = record.id.trim();
      const updatedAt = parseTimestampToIso(record.updated_at);
      if (!updatedAt) {
        continue;
      }
      const updatedMs = Date.parse(updatedAt);
      const threadName =
        typeof record.thread_name === 'string' ? record.thread_name.trim() : '';

      const existing = deduped.get(id);
      if (!existing || updatedMs >= existing.updatedMs) {
        deduped.set(id, {
          id,
          threadName: threadName || existing?.threadName || '',
          updatedAt,
          updatedMs,
        });
      }
    } catch {
      // Ignore malformed JSONL line.
    }
  }

  if (deduped.size === 0) {
    return [];
  }

  const rollouts = collectCodexRolloutFiles(sessionsDir);
  const findRolloutPath = (sessionId: string): string | undefined => {
    const direct = rollouts.byUuid.get(sessionId.toLowerCase());
    if (direct) {
      return direct;
    }
    const suffix = `-${sessionId}.jsonl`;
    return rollouts.allFiles.find((file) => file.basename.endsWith(suffix))?.fullPath;
  };

  const sessions: ExternalAgentSession[] = [];
  for (const item of deduped.values()) {
    const rolloutPath = findRolloutPath(item.id);
    const rolloutMeta = rolloutPath
      ? extractCodexRolloutHead(rolloutPath)
      : { workingDir: null, preview: null };

    const title = item.threadName
      ? normalizeInlineText(item.threadName, MAX_TITLE_CHARS)
      : `Codex session (${item.id.slice(0, 8)})`;
    const preview =
      rolloutMeta.preview && rolloutMeta.preview !== title ? rolloutMeta.preview : null;

    sessions.push({
      id: item.id,
      profileId: 'codex',
      agentName: 'OpenAI Codex',
      title,
      preview,
      workingDir: rolloutMeta.workingDir,
      updatedAt: item.updatedAt,
      status: 'idle',
      sizeText: null,
      alreadyImportedTaskId: null,
    });
  }

  return sessions;
}

function isSubstantiveClaudeDisplay(display: string): boolean {
  const trimmed = display.trim();
  if (!trimmed) {
    return false;
  }
  return !BARE_SLASH_CMD_RE.test(trimmed);
}

export function discoverClaudeSessions(options?: {
  claudeHistoryPath?: string;
}): ExternalAgentSession[] {
  const historyPath =
    options?.claudeHistoryPath ?? path.join(os.homedir(), '.claude', 'history.jsonl');

  let content: string;
  try {
    content = fs.readFileSync(historyPath, 'utf8');
  } catch {
    return [];
  }

  interface ClaudeHistoryEntry {
    display: string;
    timestampMs: number;
    updatedAt: string;
    project: string | null;
    order: number;
  }

  const grouped = new Map<string, ClaudeHistoryEntry[]>();
  let order = 0;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    try {
      const record = JSON.parse(line) as {
        display?: unknown;
        timestamp?: unknown;
        project?: unknown;
        sessionId?: unknown;
      };
      if (typeof record.sessionId !== 'string' || !record.sessionId.trim()) {
        continue;
      }
      const sessionId = record.sessionId.trim();
      const updatedAt = parseTimestampToIso(record.timestamp);
      if (!updatedAt) {
        continue;
      }
      const timestampMs = Date.parse(updatedAt);
      const display = typeof record.display === 'string' ? record.display.trim() : '';
      const project =
        typeof record.project === 'string' && record.project.trim().length > 0
          ? record.project.trim()
          : null;

      let list = grouped.get(sessionId);
      if (!list) {
        list = [];
        grouped.set(sessionId, list);
      }
      list.push({
        display,
        timestampMs,
        updatedAt,
        project,
        order: order++,
      });
    } catch {
      // Ignore malformed JSONL line.
    }
  }

  const sessions: ExternalAgentSession[] = [];
  for (const [sessionId, entries] of grouped.entries()) {
    entries.sort((a, b) =>
      a.timestampMs !== b.timestampMs ? a.timestampMs - b.timestampMs : a.order - b.order,
    );

    const latestEntry = entries[entries.length - 1]!;
    const substantive = entries.filter((e) => isSubstantiveClaudeDisplay(e.display));
    const nonEmpty = entries.filter((e) => e.display.length > 0);

    const titleSource =
      substantive[0]?.display || nonEmpty[0]?.display || '';
    const title = titleSource
      ? normalizeInlineText(titleSource, MAX_TITLE_CHARS)
      : `Claude session (${sessionId.slice(0, 8)})`;

    const latestDisplayRaw =
      (substantive.length > 0
        ? substantive[substantive.length - 1]?.display
        : nonEmpty[nonEmpty.length - 1]?.display) || '';
    const previewCandidate = latestDisplayRaw
      ? normalizeInlineText(latestDisplayRaw, MAX_PREVIEW_CHARS)
      : null;
    const preview =
      previewCandidate && previewCandidate !== title ? previewCandidate : null;

    let workingDir: string | null = null;
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i]!.project) {
        workingDir = entries[i]!.project;
        break;
      }
    }

    sessions.push({
      id: sessionId,
      profileId: 'claude',
      agentName: 'Claude Code',
      title,
      preview,
      workingDir,
      updatedAt: latestEntry.updatedAt,
      status: 'idle',
      sizeText: null,
      alreadyImportedTaskId: null,
    });
  }

  return sessions;
}

export function parseAgyConversationsListOutput(
  stdout: string,
): ExternalAgentSession[] {
  const clean = stripAnsiSimple(stdout);
  const sessions: ExternalAgentSession[] = [];
  const seenIds = new Set<string>();

  for (const rawLine of clean.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    if (
      line.startsWith('Saved conversations:') ||
      line.startsWith('Showing ') ||
      /^ID\s+SIZE\s+MODIFIED\s+STATUS\s+TITLE/i.test(line)
    ) {
      continue;
    }

    const match = AGY_LIST_ROW_RE.exec(line);
    if (!match) {
      continue;
    }

    const id = match[1]!.trim();
    if (!id || seenIds.has(id)) {
      continue;
    }
    seenIds.add(id);

    const sizeText = match[2]!.replace(/\s+/g, ' ').trim();
    const modifiedRaw = match[3]!.trim();
    const updatedAt = parseLocalDateTimeToIso(modifiedRaw);
    if (!updatedAt) {
      continue;
    }
    const status = match[4]!.toLowerCase() === 'active' ? 'active' : 'idle';
    const rawTitle = match[5]!.trim();
    const isUntitled = !rawTitle || /^\(untitled\)$/i.test(rawTitle);
    const title = isUntitled
      ? `Untitled session (${id.slice(0, 8)})`
      : normalizeInlineText(rawTitle, MAX_TITLE_CHARS);

    sessions.push({
      id,
      profileId: 'antigravity',
      agentName: 'Antigravity (agy)',
      title,
      preview: null,
      workingDir: null,
      updatedAt,
      status,
      sizeText,
      alreadyImportedTaskId: null,
    });
  }

  return sessions;
}

async function defaultRunAgyConversationsList(
  agyCommand = 'agy',
  timeoutMs = DEFAULT_AGY_LIST_TIMEOUT_MS,
): Promise<string | null> {
  const enrichedPath = buildEnrichedPath(process.env.PATH);
  const resolvedBin = findExecutable(agyCommand, enrichedPath);
  if (!resolvedBin) {
    return null;
  }

  try {
    const { stdout } = await execFileAsync(
      resolvedBin,
      ['conversations', 'list', '--limit', '0', '--sort', 'age'],
      {
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        env: {
          ...process.env,
          PATH: enrichedPath,
        },
      },
    );
    return stdout;
  } catch {
    return null;
  }
}

export async function discoverAntigravitySessions(options?: {
  agyCommand?: string;
  agyTimeoutMs?: number;
  runAgyListImpl?: () => Promise<string | null>;
}): Promise<ExternalAgentSession[]> {
  try {
    const output = options?.runAgyListImpl
      ? await options.runAgyListImpl()
      : await defaultRunAgyConversationsList(
          options?.agyCommand,
          options?.agyTimeoutMs,
        );
    if (!output) {
      return [];
    }
    return parseAgyConversationsListOutput(output);
  } catch {
    return [];
  }
}

function matchesQuery(session: ExternalAgentSession, needle: string): boolean {
  if (!needle) {
    return true;
  }
  const fields = [
    session.title,
    session.preview,
    session.workingDir,
    session.id,
    session.agentName,
    session.profileId,
  ];
  return fields.some(
    (field) => typeof field === 'string' && field.toLowerCase().includes(needle),
  );
}

export async function discoverExternalAgentSessions(
  options: DiscoverExternalSessionsOptions = {},
): Promise<ExternalAgentSessionsResponse> {
  const rawProfile = options.profileId?.trim().toLowerCase();
  const filterProfile = !rawProfile || rawProfile === 'all' ? null : rawProfile;

  const rawLimit = options.limit ?? DEFAULT_EXTERNAL_SESSION_LIMIT;
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.max(1, Math.min(MAX_EXTERNAL_SESSION_LIMIT, Math.trunc(rawLimit)))
    : DEFAULT_EXTERNAL_SESSION_LIMIT;

  const queryNeedle = options.query?.trim().toLowerCase() ?? '';

  const importedBySessionId = new Map<string, string>();
  if (options.existingTasks) {
    for (const task of options.existingTasks) {
      const sid = task.resumeSessionId?.trim();
      if (sid && !importedBySessionId.has(sid)) {
        importedBySessionId.set(sid, task.id);
      }
    }
  }

  let allSessions: ExternalAgentSession[] = [];
  if (!filterProfile || SUPPORTED_SESSION_PROFILES.has(filterProfile)) {
    const includeAntigravity = !filterProfile || filterProfile === 'antigravity';
    const includeCodex = !filterProfile || filterProfile === 'codex';
    const includeClaude = !filterProfile || filterProfile === 'claude';

    const [agySessions, codexSessions, claudeSessions] = await Promise.all([
      includeAntigravity
        ? discoverAntigravitySessions({
            agyCommand: options.agyCommand,
            agyTimeoutMs: options.agyTimeoutMs,
            runAgyListImpl: options.runAgyListImpl,
          })
        : Promise.resolve([]),
      includeCodex
        ? Promise.resolve(
            discoverCodexSessions({
              codexIndexPath: options.codexIndexPath,
              codexSessionsDir: options.codexSessionsDir,
            }),
          )
        : Promise.resolve([]),
      includeClaude
        ? Promise.resolve(
            discoverClaudeSessions({
              claudeHistoryPath: options.claudeHistoryPath,
            }),
          )
        : Promise.resolve([]),
    ]);

    allSessions = [...agySessions, ...codexSessions, ...claudeSessions];
  }

  const annotated = allSessions
    .map((session) =>
      ExternalAgentSessionSchema.parse({
        ...session,
        alreadyImportedTaskId: importedBySessionId.get(session.id) ?? null,
      }),
    )
    .filter((session) => matchesQuery(session, queryNeedle));

  annotated.sort((a, b) => {
    const timeDiff = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    if (!Number.isNaN(timeDiff) && timeDiff !== 0) {
      return timeDiff;
    }
    if (a.status !== b.status) {
      return a.status === 'active' ? -1 : 1;
    }
    const aUntitled =
      a.title.startsWith('Untitled session') || a.title.startsWith('未命名对话');
    const bUntitled =
      b.title.startsWith('Untitled session') || b.title.startsWith('未命名对话');
    if (aUntitled !== bUntitled) {
      return aUntitled ? 1 : -1;
    }
    return a.id.localeCompare(b.id);
  });

  return ExternalAgentSessionsResponseSchema.parse({
    sessions: annotated.slice(0, limit),
    scannedAt: new Date().toISOString(),
  });
}

// -----------------------------------------------------------------------------
// Automatic Session ID Capture & Lightweight Session-File Activity Hints
// -----------------------------------------------------------------------------

export interface SessionCaptureOptions {
  codexSessionsDir?: string;
  agyConversationsDir?: string;
  claudeProjectsDir?: string;
  agyCommand?: string;
  agyTimeoutMs?: number;
  runAgyListImpl?: () => Promise<string | null>;
  nowMs?: number;
}

export interface DetectNewSessionParams extends SessionCaptureOptions {
  baselineIds: ReadonlySet<string>;
  workingDir?: string | null;
  launchedAtMs: number;
  alreadyBoundIds?: ReadonlySet<string>;
  promptHint?: string | null;
}

export interface ReadSessionActivityHintOptions extends SessionCaptureOptions {
  maxTailBytes?: number;
}

function getDefaultCodexSessionsDir(): string {
  return path.join(os.homedir(), '.codex', 'sessions');
}

function getDefaultAgyConversationsDir(): string {
  return path.join(os.homedir(), '.gemini', 'antigravity', 'conversations');
}

function getDefaultClaudeProjectsDir(): string {
  return path.join(os.homedir(), '.claude', 'projects');
}

function safeRealpath(dir: string): string {
  const trimmed = dir.trim();
  const normalized = trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, '') : trimmed;
  try {
    return fs.realpathSync(normalized);
  } catch {
    return path.resolve(normalized);
  }
}

function dirsMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) {
    return false;
  }
  const na = a.trim().replace(/[\\/]+$/, '');
  const nb = b.trim().replace(/[\\/]+$/, '');
  if (na === nb) {
    return true;
  }
  return safeRealpath(na) === safeRealpath(nb);
}

function getRecentCodexDateDirs(sessionsDir: string, nowMs: number): string[] {
  const dirs = new Set<string>();
  const offsets = [0, -86_400_000];
  for (const offset of offsets) {
    const d = new Date(nowMs + offset);
    // Local YYYY/MM/DD
    const ly = String(d.getFullYear());
    const lm = String(d.getMonth() + 1).padStart(2, '0');
    const ld = String(d.getDate()).padStart(2, '0');
    dirs.add(path.join(sessionsDir, ly, lm, ld));
    // UTC YYYY/MM/DD (guards midnight timezone boundary)
    const uy = String(d.getUTCFullYear());
    const um = String(d.getUTCMonth() + 1).padStart(2, '0');
    const ud = String(d.getUTCDate()).padStart(2, '0');
    dirs.add(path.join(sessionsDir, uy, um, ud));
  }
  // Also check top-level directory (supports flat test fixtures)
  dirs.add(sessionsDir);
  return [...dirs];
}

function listRecentCodexRollouts(
  sessionsDir: string,
  nowMs: number,
): Array<{ uuid: string; fullPath: string; mtimeMs: number }> {
  const results: Array<{ uuid: string; fullPath: string; mtimeMs: number }> = [];
  const seenPaths = new Set<string>();

  for (const dir of getRecentCodexDateDirs(sessionsDir, nowMs)) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (
        !entry.isFile() ||
        !entry.name.startsWith('rollout-') ||
        !entry.name.endsWith('.jsonl')
      ) {
        continue;
      }
      const match = UUID_ROLLOUT_RE.exec(entry.name);
      if (!match) {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (seenPaths.has(fullPath)) {
        continue;
      }
      seenPaths.add(fullPath);
      try {
        const stat = fs.statSync(fullPath);
        results.push({
          uuid: match[1]!,
          fullPath,
          mtimeMs: stat.mtimeMs,
        });
      } catch {
        // Ignore transient or vanished file.
      }
    }
  }

  return results;
}

function listAgyConversationDbs(
  conversationsDir: string,
): Array<{ uuid: string; fullPath: string; mtimeMs: number }> {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(conversationsDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const results: Array<{ uuid: string; fullPath: string; mtimeMs: number }> = [];
  for (const entry of entries) {
    if (!entry.isFile()) {
      continue;
    }
    const match = UUID_DB_FILE_RE.exec(entry.name);
    if (!match) {
      continue;
    }
    const fullPath = path.join(conversationsDir, entry.name);
    try {
      const stat = fs.statSync(fullPath);
      results.push({
        uuid: match[1]!,
        fullPath,
        mtimeMs: stat.mtimeMs,
      });
    } catch {
      // Ignore vanished file.
    }
  }
  return results;
}

export function snapshotKnownSessionIds(
  profileId: string,
  opts: SessionCaptureOptions = {},
): Set<string> {
  const normalized = profileId.trim().toLowerCase();
  const nowMs = opts.nowMs ?? Date.now();
  const known = new Set<string>();

  if (normalized === 'codex') {
    const sessionsDir = opts.codexSessionsDir ?? getDefaultCodexSessionsDir();
    for (const item of listRecentCodexRollouts(sessionsDir, nowMs)) {
      known.add(item.uuid.toLowerCase());
    }
    return known;
  }

  if (normalized === 'antigravity') {
    const convDir = opts.agyConversationsDir ?? getDefaultAgyConversationsDir();
    for (const item of listAgyConversationDbs(convDir)) {
      known.add(item.uuid.toLowerCase());
    }
    return known;
  }

  return known;
}

function computePromptOverlapScore(
  text: string | null | undefined,
  promptHint: string | null | undefined,
): number {
  if (!text || !promptHint) {
    return 0;
  }
  const haystack = text.toLowerCase();
  const tokens = promptHint
    .toLowerCase()
    .split(/[\s,.;:!?()[\]{}"'`/\\]+/)
    .filter((t) => t.length >= 2)
    .slice(0, 12);
  let score = 0;
  for (const token of tokens) {
    if (haystack.includes(token)) {
      score += 1;
    }
  }
  return score;
}

export async function detectNewlyCreatedSessionId(
  profileId: string,
  params: DetectNewSessionParams,
): Promise<string | null> {
  const normalized = profileId.trim().toLowerCase();
  const nowMs = params.nowMs ?? Date.now();
  const baselineLower = new Set<string>();
  for (const id of params.baselineIds) {
    baselineLower.add(id.trim().toLowerCase());
  }
  const alreadyBoundLower = new Set<string>();
  if (params.alreadyBoundIds) {
    for (const id of params.alreadyBoundIds) {
      alreadyBoundLower.add(id.trim().toLowerCase());
    }
  }
  const minMtimeMs = params.launchedAtMs - 3_000;

  if (normalized === 'codex') {
    const sessionsDir = params.codexSessionsDir ?? getDefaultCodexSessionsDir();
    const candidates = listRecentCodexRollouts(sessionsDir, nowMs).filter((item) => {
      const lower = item.uuid.toLowerCase();
      return (
        !baselineLower.has(lower) &&
        !alreadyBoundLower.has(lower) &&
        item.mtimeMs >= minMtimeMs
      );
    });

    const matched: Array<{
      uuid: string;
      mtimeMs: number;
      overlap: number;
    }> = [];

    for (const candidate of candidates) {
      const head = extractCodexRolloutHead(candidate.fullPath);
      if (params.workingDir) {
        if (!head.workingDir || !dirsMatch(head.workingDir, params.workingDir)) {
          continue;
        }
      }
      matched.push({
        uuid: candidate.uuid,
        mtimeMs: candidate.mtimeMs,
        overlap: computePromptOverlapScore(head.preview, params.promptHint),
      });
    }

    if (matched.length === 0) {
      return null;
    }
    matched.sort((a, b) => {
      if (a.overlap !== b.overlap) {
        return b.overlap - a.overlap;
      }
      const distA = Math.abs(a.mtimeMs - params.launchedAtMs);
      const distB = Math.abs(b.mtimeMs - params.launchedAtMs);
      return distA - distB;
    });
    return matched[0]!.uuid;
  }

  if (normalized === 'antigravity') {
    const convDir = params.agyConversationsDir ?? getDefaultAgyConversationsDir();
    const candidates = listAgyConversationDbs(convDir).filter((item) => {
      const lower = item.uuid.toLowerCase();
      return (
        !baselineLower.has(lower) &&
        !alreadyBoundLower.has(lower) &&
        item.mtimeMs >= minMtimeMs
      );
    });

    if (candidates.length === 0) {
      return null;
    }
    if (candidates.length === 1) {
      return candidates[0]!.uuid;
    }

    // Multiple `.db` files appeared simultaneously -> cross-check `agy conversations list`
    const agySessions = await discoverAntigravitySessions({
      agyCommand: params.agyCommand,
      agyTimeoutMs: params.agyTimeoutMs,
      runAgyListImpl: params.runAgyListImpl,
    });
    const byId = new Map(agySessions.map((s) => [s.id.toLowerCase(), s]));

    const ranked = candidates.map((item) => {
      const meta = byId.get(item.uuid.toLowerCase());
      return {
        uuid: item.uuid,
        mtimeMs: item.mtimeMs,
        overlap: computePromptOverlapScore(meta?.title, params.promptHint),
        isActive: meta?.status === 'active' ? 1 : 0,
      };
    });

    ranked.sort((a, b) => {
      if (a.overlap !== b.overlap) {
        return b.overlap - a.overlap;
      }
      if (a.isActive !== b.isActive) {
        return b.isActive - a.isActive;
      }
      const distA = Math.abs(a.mtimeMs - params.launchedAtMs);
      const distB = Math.abs(b.mtimeMs - params.launchedAtMs);
      return distA - distB;
    });
    return ranked[0]!.uuid;
  }

  return null;
}

function readFileTailUtf8(filePath: string, maxBytes: number): {
  text: string;
  mtimeMs: number;
} | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    const size = stat.size;
    if (size === 0) {
      return { text: '', mtimeMs: stat.mtimeMs };
    }
    const clampedMax = Math.max(1024, Math.min(maxBytes, DEFAULT_SESSION_TAIL_BYTES));
    const toRead = Math.min(size, clampedMax);
    const startOffset = size - toRead;
    const buf = Buffer.allocUnsafe(toRead);
    const bytesRead = fs.readSync(fd, buf, 0, toRead, startOffset);
    let text = buf.toString('utf8', 0, bytesRead);
    if (startOffset > 0) {
      const firstNewline = text.indexOf('\n');
      text = firstNewline >= 0 ? text.slice(firstNewline + 1) : '';
    }
    return { text, mtimeMs: stat.mtimeMs };
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error.
      }
    }
  }
}

function findCodexRolloutPathById(
  sessionId: string,
  sessionsDir: string,
  nowMs: number,
): string | null {
  const lower = sessionId.trim().toLowerCase();
  const recent = listRecentCodexRollouts(sessionsDir, nowMs);
  const direct = recent.find((item) => item.uuid.toLowerCase() === lower);
  if (direct) {
    return direct.fullPath;
  }
  const all = collectCodexRolloutFiles(sessionsDir);
  const exact = all.byUuid.get(lower);
  if (exact) {
    return exact;
  }
  const suffix = `-${sessionId.trim()}.jsonl`;
  return all.allFiles.find((f) => f.basename.endsWith(suffix))?.fullPath ?? null;
}

function findClaudeSessionFileById(
  sessionId: string,
  projectsDir: string,
): string | null {
  const targetFilename = `${sessionId.trim()}.jsonl`;
  if (!projectsDir || !fs.existsSync(projectsDir)) {
    return null;
  }

  const directPath = path.join(projectsDir, targetFilename);
  if (fs.existsSync(directPath)) {
    return directPath;
  }

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(projectsDir, { withFileTypes: true });
  } catch {
    return null;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const candidate = path.join(projectsDir, entry.name, targetFilename);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

const agyActivityCache = new Map<
  string,
  { fetchedAtMs: number; sessions: ExternalAgentSession[] }
>();

export function resetAgyActivityCacheForTesting(): void {
  agyActivityCache.clear();
}

function extractTextFromContentBlocks(content: unknown): string {
  if (typeof content === 'string') {
    return content.trim();
  }
  if (!Array.isArray(content)) {
    return '';
  }
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') {
      continue;
    }
    const rec = block as { type?: unknown; text?: unknown };
    if (
      (rec.type === 'text' || rec.type === 'output_text') &&
      typeof rec.text === 'string' &&
      rec.text.trim().length > 0
    ) {
      parts.push(rec.text.trim());
    }
  }
  return parts.join('\n').trim();
}

const CLAUDE_BOOKKEEPING_TYPES = new Set([
  'last-prompt',
  'ai-title',
  'mode',
  'permission-mode',
  'atis-latch',
  'cost-state',
  'queue-operation',
  'file-history-snapshot',
]);

export async function readSessionFileActivityHint(
  profileId: string,
  sessionId: string,
  opts: ReadSessionActivityHintOptions = {},
): Promise<SessionFileActivityHint | null> {
  const normalized = profileId.trim().toLowerCase();
  const cleanId = sessionId.trim();
  if (!cleanId) {
    return null;
  }
  const nowMs = opts.nowMs ?? Date.now();
  const maxTailBytes = opts.maxTailBytes ?? DEFAULT_SESSION_TAIL_BYTES;

  if (normalized === 'codex') {
    const sessionsDir = opts.codexSessionsDir ?? getDefaultCodexSessionsDir();
    const rolloutPath = findCodexRolloutPathById(cleanId, sessionsDir, nowMs);
    if (!rolloutPath) {
      return null;
    }
    const tail = readFileTailUtf8(rolloutPath, maxTailBytes);
    if (!tail) {
      return null;
    }

    let lastTaskCompleteIdx = -1;
    let lastWorkIdx = -1;
    let lastAssistantText: string | null = null;
    let lastWorkDetail: string | null = null;
    let lastEventTsMs: number | null = tail.mtimeMs;

    const lines = tail.text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]?.trim();
      if (!line) {
        continue;
      }
      let entry: {
        timestamp?: unknown;
        type?: unknown;
        payload?: Record<string, unknown>;
      };
      try {
        entry = JSON.parse(line) as typeof entry;
      } catch {
        continue;
      }

      if (typeof entry.timestamp === 'string') {
        const parsedTs = Date.parse(entry.timestamp);
        if (!Number.isNaN(parsedTs)) {
          lastEventTsMs = parsedTs;
        }
      }

      const payload = entry.payload;
      if (!payload || typeof payload !== 'object') {
        continue;
      }
      const pType = typeof payload.type === 'string' ? payload.type : '';

      if (entry.type === 'event_msg') {
        if (pType === 'task_complete') {
          lastTaskCompleteIdx = i;
          if (
            typeof payload.last_agent_message === 'string' &&
            payload.last_agent_message.trim().length > 0
          ) {
            lastAssistantText = payload.last_agent_message.trim();
          }
        } else if (
          pType === 'task_started' ||
          pType === 'agent_reasoning' ||
          pType === 'exec_command_begin' ||
          pType === 'user_message'
        ) {
          lastWorkIdx = i;
          if (pType === 'agent_reasoning' && typeof payload.text === 'string' && payload.text.trim()) {
            lastWorkDetail = normalizeInlineText(payload.text, 110);
          }
        }
      } else if (entry.type === 'response_item') {
        if (pType === 'message' && payload.role === 'assistant') {
          const text = extractTextFromContentBlocks(payload.content);
          if (text) {
            lastAssistantText = text;
          }
        } else if (pType === 'message' && payload.role === 'user') {
          const text = extractTextFromContentBlocks(payload.content);
          if (text && !isBoilerplateCodexText(text)) {
            lastWorkIdx = i;
          }
        } else if (
          pType === 'custom_tool_call' ||
          pType === 'function_call' ||
          pType === 'custom_tool_call_output' ||
          pType === 'function_call_output' ||
          pType === 'reasoning'
        ) {
          lastWorkIdx = i;
          if (typeof payload.name === 'string' && payload.name.trim()) {
            lastWorkDetail = `Tool: ${payload.name.trim()}`;
          }
        }
      }
    }

    let activity: SessionFileActivityHint['activity'] = null;
    if (lastTaskCompleteIdx >= 0 && lastTaskCompleteIdx >= lastWorkIdx) {
      activity = 'turn_completed';
    } else if (
      lastWorkIdx > lastTaskCompleteIdx &&
      nowMs - tail.mtimeMs <= SESSION_WORKING_FRESHNESS_MS
    ) {
      activity = 'working';
    }

    return {
      activity,
      lastAssistantText,
      detail: activity === 'working' ? lastWorkDetail : null,
      updatedAtMs: lastEventTsMs,
    };
  }

  if (normalized === 'claude') {
    const projectsDir = opts.claudeProjectsDir ?? getDefaultClaudeProjectsDir();
    const sessionPath = findClaudeSessionFileById(cleanId, projectsDir);
    if (!sessionPath) {
      return null;
    }
    const tail = readFileTailUtf8(sessionPath, maxTailBytes);
    if (!tail) {
      return null;
    }

    let lastKind: 'working' | 'turn_done' | null = null;
    let lastAssistantText: string | null = null;
    let lastToolName: string | null = null;
    let lastEventTsMs: number | null = tail.mtimeMs;

    for (const rawLine of tail.text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) {
        continue;
      }
      let entry: {
        timestamp?: unknown;
        type?: unknown;
        subtype?: unknown;
        message?: {
          role?: unknown;
          stop_reason?: unknown;
          content?: unknown;
        };
      };
      try {
        entry = JSON.parse(line) as typeof entry;
      } catch {
        continue;
      }

      if (typeof entry.timestamp === 'string') {
        const parsedTs = Date.parse(entry.timestamp);
        if (!Number.isNaN(parsedTs)) {
          lastEventTsMs = parsedTs;
        }
      }

      const entryType = typeof entry.type === 'string' ? entry.type : '';
      if (!entryType || CLAUDE_BOOKKEEPING_TYPES.has(entryType)) {
        continue;
      }

      if (entryType === 'assistant' && entry.message && typeof entry.message === 'object') {
        const text = extractTextFromContentBlocks(entry.message.content);
        if (text) {
          lastAssistantText = text;
        }
        if (Array.isArray(entry.message.content)) {
          for (const block of entry.message.content) {
            if (
              block &&
              typeof block === 'object' &&
              (block as { type?: unknown }).type === 'tool_use' &&
              typeof (block as { name?: unknown }).name === 'string'
            ) {
              lastToolName = (block as { name: string }).name;
            }
          }
        }
        if (entry.message.stop_reason === 'end_turn') {
          lastKind = 'turn_done';
        } else {
          lastKind = 'working';
        }
      } else if (
        entryType === 'system' &&
        (entry.subtype === 'turn_duration' || entry.subtype === 'stop_hook_summary')
      ) {
        lastKind = 'turn_done';
      } else if (entryType === 'user' || entryType === 'progress') {
        lastKind = 'working';
      }
    }

    let activity: SessionFileActivityHint['activity'] = null;
    if (lastKind === 'turn_done') {
      activity = 'turn_completed';
    } else if (
      lastKind === 'working' &&
      nowMs - tail.mtimeMs <= SESSION_WORKING_FRESHNESS_MS
    ) {
      activity = 'working';
    }

    return {
      activity,
      lastAssistantText,
      detail: activity === 'working' && lastToolName ? `Tool: ${lastToolName}` : null,
      updatedAtMs: lastEventTsMs,
    };
  }

  if (normalized === 'antigravity') {
    const cacheKey = opts.runAgyListImpl
      ? '__custom__'
      : (opts.agyCommand ?? 'agy');
    const cached = agyActivityCache.get(cacheKey);
    let sessions: ExternalAgentSession[];
    if (cached && nowMs - cached.fetchedAtMs < AGY_ACTIVITY_CACHE_TTL_MS) {
      sessions = cached.sessions;
    } else {
      sessions = await discoverAntigravitySessions({
        agyCommand: opts.agyCommand,
        agyTimeoutMs: opts.agyTimeoutMs,
        runAgyListImpl: opts.runAgyListImpl,
      });
      agyActivityCache.set(cacheKey, { fetchedAtMs: nowMs, sessions });
    }

    const found = sessions.find(
      (s) => s.id.toLowerCase() === cleanId.toLowerCase(),
    );
    if (!found) {
      return null;
    }
    const parsedTs = Date.parse(found.updatedAt);
    return {
      activity: found.status === 'active' ? 'working' : 'idle',
      lastAssistantText: null,
      detail: found.title,
      updatedAtMs: Number.isNaN(parsedTs) ? null : parsedTs,
    };
  }

  return null;
}
