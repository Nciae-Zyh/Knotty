import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  ANTIGRAVITY_DESKTOP_MCP_TARGET_ID,
  AgentCapabilitiesResponseSchema,
  type AgentCapabilitiesResponse,
  type AgentCapabilitySpec,
  type AgentLaunchOptions,
  type AgentModelOption,
  type AgentOptionChoice,
} from '@knotty/shared';
import { buildEnrichedPath, findExecutable } from './detect-agents.js';

const execFileAsync = promisify(execFile);

export const AGENT_CAPABILITIES_CACHE_TTL_MS = 60_000;
const DEFAULT_AGY_FAST_WAIT_MS = 1_500;
const DEFAULT_AGY_HARD_TIMEOUT_MS = 4_500;

const SAFE_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,127}$/;

const AGY_EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
const AGY_ALLOWED_EFFORTS = new Set<string>(AGY_EFFORT_ORDER);
const AGY_EFFORT_SUFFIX_RE = /^(.+)-(low|medium|high|xhigh|max)$/i;
const AGY_LABEL_EFFORT_SUFFIX_RE = /\s+\((Low|Medium|High|XHigh|Max)\)$/i;

export const AGY_TURBO_SETTINGS_JSON = JSON.stringify({
  toolPermission: 'always-proceed',
  allowNonWorkspaceAccess: true,
  enableTerminalSandbox: false,
  artifactReviewPolicy: 'always-proceed',
  agentMode: '',
});

export const AGY_TURBO_SANDBOX_SETTINGS_JSON = JSON.stringify({
  toolPermission: 'always-proceed',
  allowNonWorkspaceAccess: true,
  artifactReviewPolicy: 'always-proceed',
  agentMode: '',
});

export const AGY_DEFAULT_MODE_SETTINGS_JSON = JSON.stringify({
  agentMode: '',
});

const CODEX_ALLOWED_EFFORTS = new Set([
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'persistent',
]);
const CLAUDE_ALLOWED_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

const AGY_ALLOWED_EXTRA_FLAGS = new Set(['--sandbox']);
const CODEX_ALLOWED_EXTRA_FLAGS = new Set(['--search', '--worktree']);
const CLAUDE_ALLOWED_EXTRA_FLAGS = new Set(['--worktree']);

export const FALLBACK_AGY_MODELS: readonly AgentModelOption[] = Object.freeze([
  {
    value: 'gemini-2.5-pro',
    label: 'Gemini 2.5 Pro',
    supportedEfforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    value: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    supportedEfforts: ['low', 'medium', 'high'],
  },
  {
    value: 'gemini-2.5-flash-lite',
    label: 'Gemini 2.5 Flash Lite',
    supportedEfforts: [],
  },
  {
    value: 'claude-opus-4-6',
    label: 'Claude Opus 4.6',
    supportedEfforts: ['low', 'medium', 'high'],
  },
  {
    value: 'claude-sonnet-4-6',
    label: 'Claude Sonnet 4.6',
    supportedEfforts: ['low', 'medium', 'high'],
  },
]);

export const FALLBACK_CODEX_MODELS: readonly AgentModelOption[] = Object.freeze([
  {
    value: 'gpt-5.4',
    label: 'GPT-5.4',
    supportedEfforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    value: 'gpt-5.3-codex',
    label: 'GPT-5.3 Codex',
    supportedEfforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    value: 'gpt-5.2-codex',
    label: 'GPT-5.2 Codex',
    supportedEfforts: ['low', 'medium', 'high'],
  },
  {
    value: 'o3',
    label: 'o3',
    supportedEfforts: ['low', 'medium', 'high'],
  },
  {
    value: 'o4-mini',
    label: 'o4-mini',
    supportedEfforts: ['low', 'medium', 'high'],
  },
]);

const AGY_EFFORT_METADATA: Record<string, AgentOptionChoice> = {
  low: { value: 'low', label: 'Low', description: 'Lightweight fast reasoning' },
  medium: { value: 'medium', label: 'Medium', description: 'Balanced reasoning and speed' },
  high: { value: 'high', label: 'High', description: 'Deep reasoning' },
  xhigh: { value: 'xhigh', label: 'XHigh', description: 'Extra-high reasoning depth' },
  max: { value: 'max', label: 'Max', description: 'Maximum reasoning depth' },
};

const AGY_MODE_CHOICES: readonly AgentOptionChoice[] = Object.freeze([
  {
    value: 'auto',
    label: 'Auto',
    description: 'Automatically approve workspace edits and safe commands (--mode auto)',
  },
  {
    value: 'accept-edits',
    label: 'Accept Edits',
    description: 'Automatically approve workspace file edits (--mode accept-edits)',
  },
  {
    value: 'plan',
    label: 'Plan Mode',
    description: 'Research and draft a plan without editing files (--mode plan)',
  },
  {
    value: 'default',
    label: 'Ask Before Acting',
    description: 'Prompt before editing files or running commands (--settings agentMode="")',
  },
  {
    value: 'turbo',
    label: 'Turbo (Full Access)',
    description:
      'Skip all permission prompts and disable sandbox restrictions (--dangerously-skip-permissions + always-proceed)',
    badge: 'Turbo',
  },
]);

const AGY_WORKFLOW_CHOICES: readonly AgentOptionChoice[] = Object.freeze([
  { value: '/swarm', label: '/swarm', description: 'Parallel multi-agent swarm collaboration', badge: 'Swarm' },
  { value: '/goal', label: '/goal', description: 'Goal-driven autonomous iteration', badge: 'Goal' },
  { value: '/plan', label: '/plan', description: 'Draft a detailed implementation plan first' },
  { value: '/boost', label: '/boost', description: 'Boost deep reasoning execution' },
  { value: '/grill-me', label: '/grill-me', description: 'Deep questioning and plan stress-test' },
  { value: '/teamwork', label: '/teamwork', description: 'Multi-role collaborative workflow' },
]);

const AGY_TOGGLE_CHOICES: readonly AgentOptionChoice[] = Object.freeze([
  { value: '--sandbox', label: 'Terminal Sandbox', description: 'Enable restricted terminal sandbox (--sandbox)' },
]);

const CODEX_EFFORT_METADATA: Record<string, AgentOptionChoice> = {
  none: { value: 'none', label: 'None', description: 'No extra reasoning' },
  minimal: { value: 'minimal', label: 'Minimal', description: 'Minimal reasoning' },
  low: { value: 'low', label: 'Low', description: 'Fast lightweight reasoning' },
  medium: { value: 'medium', label: 'Medium', description: 'Balanced speed and reasoning depth' },
  high: { value: 'high', label: 'High', description: 'Deep reasoning for complex tasks' },
  xhigh: { value: 'xhigh', label: 'XHigh', description: 'Extra-high reasoning depth' },
  max: { value: 'max', label: 'Max', description: 'Maximum reasoning depth' },
  ultra: { value: 'ultra', label: 'Ultra', description: 'Maximum reasoning with delegation', badge: 'Ultra' },
  persistent: {
    value: 'persistent',
    label: 'Persistent',
    description: 'Sustained autonomous execution for long tasks',
    badge: 'Long',
  },
};

const CODEX_ALL_EFFORT_ORDER = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'persistent',
] as const;

const CODEX_EFFORT_ORDER = [
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'persistent',
] as const;

const CODEX_MODE_CHOICES: readonly AgentOptionChoice[] = Object.freeze([
  {
    value: 'auto',
    label: 'Auto Approve',
    description: 'Auto-review approvals inside workspace sandbox (--approve-for-me)',
  },
  {
    value: 'full-auto',
    label: 'Workspace Full Auto',
    description: 'Writable workspace without manual prompts (-a never -s workspace-write)',
  },
  {
    value: 'turbo',
    label: 'Turbo (Full Access)',
    description: 'Bypass all approvals and sandbox limits (--dangerously-bypass-approvals-and-sandbox)',
    badge: 'Turbo',
  },
  {
    value: 'on-request',
    label: 'On Request',
    description: 'Ask for approval when needed (-a on-request -s workspace-write)',
  },
  {
    value: 'read-only',
    label: 'Read-Only Review',
    description: 'Allow read-only commands without modifying workspace (-s read-only)',
  },
]);

const CODEX_WORKFLOW_CHOICES: readonly AgentOptionChoice[] = Object.freeze([
  {
    value: '/goal',
    label: '/goal',
    description: 'Run with persistent goal tracking (enables --enable goals and prefixes /goal)',
    badge: 'Goal',
  },
  { value: '/plan', label: '/plan', description: 'Enter planning mode to design before editing' },
  { value: '/review', label: '/review', description: 'Review current code changes' },
]);

const CODEX_TOGGLE_CHOICES: readonly AgentOptionChoice[] = Object.freeze([
  { value: '--search', label: 'Web Search', description: 'Enable live web search tool (--search)' },
  {
    value: '--worktree',
    label: 'Isolated Git Worktree',
    description: 'Run inside a new isolated Git worktree (--worktree)',
  },
]);

const CLAUDE_MODELS: readonly AgentModelOption[] = Object.freeze([
  {
    value: 'opus',
    label: 'Claude Opus',
    supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  },
  {
    value: 'sonnet',
    label: 'Claude Sonnet',
    supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  },
  {
    value: 'haiku',
    label: 'Claude Haiku',
    supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  },
]);

const CLAUDE_EFFORT_CHOICES: readonly AgentOptionChoice[] = Object.freeze([
  { value: 'low', label: 'Low', description: 'Fast response' },
  { value: 'medium', label: 'Medium', description: 'Balanced reasoning' },
  { value: 'high', label: 'High', description: 'Deep reasoning' },
  { value: 'xhigh', label: 'XHigh', description: 'Extra-high reasoning' },
  { value: 'max', label: 'Max', description: 'Maximum reasoning depth' },
]);

const CLAUDE_MODE_CHOICES: readonly AgentOptionChoice[] = Object.freeze([
  { value: 'auto', label: 'Auto Mode', description: 'Automatic permission approval (--permission-mode auto)' },
  {
    value: 'acceptEdits',
    label: 'Accept Edits',
    description: 'Automatically approve file edits (--permission-mode acceptEdits)',
  },
  { value: 'plan', label: 'Plan Mode', description: 'Read-only analysis and planning (--permission-mode plan)' },
  {
    value: 'manual',
    label: 'Manual Approval',
    description: 'Approve tool calls step by step (--permission-mode manual)',
  },
  {
    value: 'dontAsk',
    label: "Don't Ask",
    description: 'Reject unapproved actions without prompting (--permission-mode dontAsk)',
  },
  {
    value: 'turbo',
    label: 'Turbo (Skip Prompts)',
    description: 'Bypass all permission checks and startup prompts (--dangerously-skip-permissions)',
    badge: 'Turbo',
  },
]);

const CLAUDE_WORKFLOW_CHOICES: readonly AgentOptionChoice[] = Object.freeze([
  { value: '/plan', label: '/plan', description: 'Start in plan mode to draft a detailed plan first' },
  { value: '/review', label: '/review', description: 'Review current code changes or PR defects (/code-review)' },
  { value: '/security-review', label: '/security-review', description: 'Run a security review on branch changes' },
]);

const CLAUDE_TOGGLE_CHOICES: readonly AgentOptionChoice[] = Object.freeze([
  {
    value: '--worktree',
    label: 'Isolated Git Worktree',
    description: 'Run inside a new isolated Git worktree (--worktree)',
  },
]);

const GEMINI_MODELS: readonly AgentModelOption[] = Object.freeze([
  { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
]);

const GEMINI_MODE_CHOICES: readonly AgentOptionChoice[] = Object.freeze([
  {
    value: 'default',
    label: 'Ask Before Acting',
    description: 'Prompt before editing files or running commands (--approval-mode default)',
  },
  {
    value: 'auto_edit',
    label: 'Accept Edits',
    description: 'Automatically approve file edit tools (--approval-mode auto_edit)',
  },
  {
    value: 'plan',
    label: 'Plan Mode',
    description: 'Read-only planning and architecture analysis (--approval-mode plan)',
  },
  {
    value: 'turbo',
    label: 'Turbo (YOLO)',
    description: 'Skip all approvals and execute directly (--yolo)',
    badge: 'Turbo',
  },
]);

const MCP_ANTIGRAVITY_ALIAS_MODELS: readonly AgentModelOption[] = Object.freeze([
  { value: 'pro', label: 'Pro (Auto)', supportedEfforts: [] },
  { value: 'flash', label: 'Flash (Fast)', supportedEfforts: [] },
  { value: 'flash_lite', label: 'Flash Lite', supportedEfforts: [] },
]);

const MCP_ANTIGRAVITY_ALIAS_IDS = new Set(
  MCP_ANTIGRAVITY_ALIAS_MODELS.map((m) => m.value.toLowerCase()),
);

export interface ParsedAgyModelFamily {
  value: string;
  label: string;
  supportedEfforts: string[];
  variants: Record<string, string>;
}

export interface ParsedAgyModelsCatalog {
  models: AgentModelOption[];
  families: Record<string, ParsedAgyModelFamily>;
}

export interface ParsedAgySettings {
  model?: string;
  effort?: string;
  mode?: string;
}

function buildFallbackAgyFamiliesMap(): Map<string, ParsedAgyModelFamily> {
  const map = new Map<string, ParsedAgyModelFamily>();
  for (const m of FALLBACK_AGY_MODELS) {
    const supported = m.supportedEfforts ? [...m.supportedEfforts] : [];
    const variants: Record<string, string> = {};
    for (const eff of supported) {
      variants[eff] = `${m.value}-${eff}`;
    }
    map.set(m.value, {
      value: m.value,
      label: m.label,
      supportedEfforts: supported,
      variants,
    });
  }
  return map;
}

const knownAgyFamilies = buildFallbackAgyFamiliesMap();

const knownCodexModelEfforts = new Map<string, readonly string[]>(
  FALLBACK_CODEX_MODELS.filter((m) => Array.isArray(m.supportedEfforts) && m.supportedEfforts.length > 0).map(
    (m) => [m.value.toLowerCase(), [...m.supportedEfforts!]],
  ),
);

function registerCodexModels(models: readonly AgentModelOption[]): void {
  for (const model of models) {
    if (Array.isArray(model.supportedEfforts) && model.supportedEfforts.length > 0) {
      knownCodexModelEfforts.set(model.value.toLowerCase(), [...model.supportedEfforts]);
    }
  }
}

function clampCodexEffortForModel(effort: string, model: string | null): string {
  if (!model) {
    return effort;
  }
  const supported = knownCodexModelEfforts.get(model.toLowerCase());
  if (!supported || supported.length === 0 || supported.includes(effort)) {
    return effort;
  }
  const desiredIdx = CODEX_ALL_EFFORT_ORDER.indexOf(
    effort as (typeof CODEX_ALL_EFFORT_ORDER)[number],
  );
  if (desiredIdx === -1) {
    return supported[supported.length - 1]!;
  }
  let best = supported[0]!;
  let bestDist = Number.MAX_SAFE_INTEGER;
  for (const candidate of supported) {
    const idx = CODEX_ALL_EFFORT_ORDER.indexOf(
      candidate as (typeof CODEX_ALL_EFFORT_ORDER)[number],
    );
    const dist = idx === -1 ? Number.MAX_SAFE_INTEGER : Math.abs(idx - desiredIdx);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}

type AgyFamiliesLookup =
  | ReadonlyMap<string, ParsedAgyModelFamily>
  | Record<string, ParsedAgyModelFamily>;

function registerAgyFamilies(families: Record<string, ParsedAgyModelFamily>): void {
  for (const family of Object.values(families)) {
    knownAgyFamilies.set(family.value, {
      value: family.value,
      label: family.label,
      supportedEfforts: [...family.supportedEfforts],
      variants: { ...family.variants },
    });
  }
}

function registerAgyModels(models: readonly AgentModelOption[]): void {
  for (const model of models) {
    const supported = model.supportedEfforts ? [...model.supportedEfforts] : [];
    const variants: Record<string, string> = {};
    for (const eff of supported) {
      variants[eff] = `${model.value}-${eff}`;
    }
    knownAgyFamilies.set(model.value, {
      value: model.value,
      label: model.label,
      supportedEfforts: supported,
      variants,
    });
  }
}

function isReadonlyFamilyMap(
  families: AgyFamiliesLookup,
): families is ReadonlyMap<string, ParsedAgyModelFamily> {
  return (
    families instanceof Map ||
    (typeof (families as ReadonlyMap<string, ParsedAgyModelFamily>).get === 'function' &&
      typeof (families as ReadonlyMap<string, ParsedAgyModelFamily>).values === 'function')
  );
}

function lookupAgyFamily(
  modelId: string,
  families?: AgyFamiliesLookup,
): ParsedAgyModelFamily | undefined {
  if (families) {
    if (isReadonlyFamilyMap(families)) {
      const direct = families.get(modelId);
      if (direct) {
        return direct;
      }
      const lower = modelId.toLowerCase();
      for (const family of families.values()) {
        if (family.value.toLowerCase() === lower) {
          return family;
        }
      }
      return undefined;
    }
    const direct = families[modelId];
    if (direct) {
      return direct;
    }
    const lower = modelId.toLowerCase();
    for (const family of Object.values(families)) {
      if (family.value.toLowerCase() === lower) {
        return family;
      }
    }
    return undefined;
  }

  const direct = knownAgyFamilies.get(modelId);
  if (direct) {
    return direct;
  }
  const lower = modelId.toLowerCase();
  for (const family of knownAgyFamilies.values()) {
    if (family.value.toLowerCase() === lower) {
      return family;
    }
  }
  return undefined;
}

/**
 * Resolves an Antigravity Desktop MCP (`mcp-client:antigravity`) model + effort pair
 * into the exact concrete model ID accepted by `ConversationService/CreateConversation`:
 * - Known/discovered model families (e.g. `gemini-2.5-pro` + `xhigh`) -> `gemini-2.5-pro-xhigh` (clamped if needed)
 * - Fixed-effort models (discovered with `supportedEfforts: []`, e.g. `gemini-2.5-flash-lite`) -> unchanged
 * - Tier aliases (`pro`, `flash`, `flash_lite`) -> unchanged
 * - Explicit/legacy suffixed IDs (`gemini-2.5-pro-high` + `xhigh`) -> `gemini-2.5-pro-xhigh`
 * - Returns `null` when the model ID is empty or unsafe.
 */
export function resolveAntigravityModelId(
  model: string | null | undefined,
  effort: string | null | undefined,
  families?: AgyFamiliesLookup,
): string | null {
  const cleanModel = model?.trim() || null;
  if (!isSafeModelId(cleanModel)) {
    return null;
  }

  if (MCP_ANTIGRAVITY_ALIAS_IDS.has(cleanModel.toLowerCase())) {
    return cleanModel.toLowerCase();
  }

  const normalizedEffort = effort?.trim().toLowerCase() || null;
  const validEffort =
    normalizedEffort && AGY_ALLOWED_EFFORTS.has(normalizedEffort) ? normalizedEffort : null;

  const exactFamily = lookupAgyFamily(cleanModel, families);
  if (exactFamily) {
    if (exactFamily.supportedEfforts.length === 0) {
      return exactFamily.value;
    }
    const defaultEff = exactFamily.supportedEfforts.includes('high')
      ? 'high'
      : exactFamily.supportedEfforts[exactFamily.supportedEfforts.length - 1]!;
    const resolvedEffort = clampAgyEffort(validEffort ?? defaultEff, exactFamily.supportedEfforts);
    return exactFamily.variants[resolvedEffort] ?? `${exactFamily.value}-${resolvedEffort}`;
  }

  const suffixMatch = AGY_EFFORT_SUFFIX_RE.exec(cleanModel);
  if (suffixMatch) {
    const baseFamilyId = suffixMatch[1]!;
    const implicitEffort = suffixMatch[2]!.toLowerCase();
    const baseFamily = lookupAgyFamily(baseFamilyId, families);
    if (baseFamily) {
      if (baseFamily.supportedEfforts.length === 0) {
        return baseFamily.value;
      }
      const resolvedEffort = clampAgyEffort(
        validEffort ?? implicitEffort,
        baseFamily.supportedEfforts,
      );
      return baseFamily.variants[resolvedEffort] ?? `${baseFamily.value}-${resolvedEffort}`;
    }
    return `${baseFamilyId}-${validEffort ?? implicitEffort}`;
  }

  return cleanModel;
}

function clampAgyEffort(desired: string, supported: readonly string[]): string {
  if (supported.includes(desired)) {
    return desired;
  }
  const desiredIdx = AGY_EFFORT_ORDER.indexOf(
    desired as (typeof AGY_EFFORT_ORDER)[number],
  );
  if (desiredIdx === -1) {
    return supported.includes('high') ? 'high' : supported[supported.length - 1]!;
  }
  let best = supported[0]!;
  let bestDist = Number.MAX_SAFE_INTEGER;
  for (const candidate of supported) {
    const idx = AGY_EFFORT_ORDER.indexOf(
      candidate as (typeof AGY_EFFORT_ORDER)[number],
    );
    const dist = idx === -1 ? Number.MAX_SAFE_INTEGER : Math.abs(idx - desiredIdx);
    if (dist < bestDist) {
      bestDist = dist;
      best = candidate;
    }
  }
  return best;
}

function resolveAgyModelAndEffortArgs(
  model: string | null,
  effort: string | null,
  families?: AgyFamiliesLookup,
): string[] {
  const validEffort = effort && AGY_ALLOWED_EFFORTS.has(effort) ? effort : null;

  if (!isSafeModelId(model)) {
    return validEffort ? ['--effort', validEffort] : [];
  }

  // Exact match against a known/discovered family first (covers fixed-effort models with supportedEfforts: [])
  const exactFamily = lookupAgyFamily(model, families);
  if (exactFamily) {
    if (exactFamily.supportedEfforts.length === 0) {
      return ['--model', exactFamily.value];
    }
    const defaultEff = exactFamily.supportedEfforts.includes('high')
      ? 'high'
      : exactFamily.supportedEfforts[exactFamily.supportedEfforts.length - 1]!;
    const resolvedEffort = clampAgyEffort(validEffort ?? defaultEff, exactFamily.supportedEfforts);
    const variantId = exactFamily.variants[resolvedEffort] ?? `${exactFamily.value}-${resolvedEffort}`;
    return ['--model', variantId];
  }

  // Handle legacy or explicit suffixed model IDs (e.g. gemini-2.5-pro-high + effort: xhigh)
  const suffixMatch = AGY_EFFORT_SUFFIX_RE.exec(model);
  if (suffixMatch) {
    const baseFamilyId = suffixMatch[1]!;
    const implicitEffort = suffixMatch[2]!.toLowerCase();
    const baseFamily = lookupAgyFamily(baseFamilyId, families);
    if (baseFamily) {
      if (baseFamily.supportedEfforts.length === 0) {
        return ['--model', baseFamily.value];
      }
      const resolvedEffort = clampAgyEffort(
        validEffort ?? implicitEffort,
        baseFamily.supportedEfforts,
      );
      const variantId =
        baseFamily.variants[resolvedEffort] ?? `${baseFamily.value}-${resolvedEffort}`;
      return ['--model', variantId];
    }
    // Unknown family with effort suffix: swap suffix cleanly instead of emitting conflicting --effort
    const resolvedEffort = validEffort ?? implicitEffort;
    return ['--model', `${baseFamilyId}-${resolvedEffort}`];
  }

  // Unknown custom/future model without effort suffix
  if (validEffort) {
    return ['--model', model, '--effort', validEffort];
  }
  return ['--model', model];
}

function buildAgyEffortsList(models: readonly AgentModelOption[]): AgentOptionChoice[] {
  const present = new Set<string>();
  for (const model of models) {
    for (const eff of model.supportedEfforts ?? []) {
      if (AGY_ALLOWED_EFFORTS.has(eff)) {
        present.add(eff);
      }
    }
  }
  const orderedKeys =
    present.size > 0
      ? AGY_EFFORT_ORDER.filter((k) => present.has(k))
      : (['low', 'medium', 'high', 'xhigh'] as const);

  return orderedKeys.map(
    (key) =>
      AGY_EFFORT_METADATA[key] ?? {
        value: key,
        label: key.charAt(0).toUpperCase() + key.slice(1),
      },
  );
}

function stripAnsiSimple(raw: string): string {
  return raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-Z\\-_]/g, '');
}

function isSafeModelId(value: string | null | undefined): value is string {
  if (!value) {
    return false;
  }
  return SAFE_MODEL_RE.test(value.trim());
}

/**
 * Pure helper mapping structured per-task AgentLaunchOptions to exact, verified,
 * shell-safe CLI arguments for each built-in CLI profile.
 *
 * Unknown or unsafe values are ignored rather than risking invalid flags or
 * shell injection.
 */
export function buildCliOptionArgs(
  profileId: string,
  options: AgentLaunchOptions | null | undefined,
  _isInteractive = true,
  agyFamilies?: AgyFamiliesLookup,
): string[] {
  if (!options) {
    return [];
  }

  const id = profileId.trim().toLowerCase();
  const model = options.model?.trim() || null;
  const effort = options.effort?.trim().toLowerCase() || null;
  const mode = options.permissionMode?.trim() || null;
  const modeLower = mode?.toLowerCase() || null;
  const workflowLower = options.workflow?.trim().toLowerCase() || null;
  const rawExtraFlags = Array.isArray(options.extraFlags) ? options.extraFlags : [];
  const args: string[] = [];

  if (id === 'antigravity') {
    const seen = new Set<string>();
    const validExtraFlags: string[] = [];
    for (const rawFlag of rawExtraFlags) {
      const flag = rawFlag.trim();
      if (AGY_ALLOWED_EXTRA_FLAGS.has(flag) && !seen.has(flag)) {
        seen.add(flag);
        validExtraFlags.push(flag);
      }
    }
    const hasSandboxFlag = seen.has('--sandbox');

    args.push(...resolveAgyModelAndEffortArgs(model, effort, agyFamilies));

    if (modeLower) {
      if (modeLower === 'auto') {
        args.push('--mode', 'auto');
      } else if (modeLower === 'accept-edits' || modeLower === 'acceptedits') {
        args.push('--mode', 'accept-edits');
      } else if (modeLower === 'plan') {
        args.push('--mode', 'plan');
      } else if (modeLower === 'default' || modeLower === 'ask' || modeLower === 'manual') {
        args.push('--settings', AGY_DEFAULT_MODE_SETTINGS_JSON);
      } else if (
        modeLower === 'turbo' ||
        modeLower === 'bypasspermissions' ||
        modeLower === 'bypass-permissions'
      ) {
        args.push(
          '--dangerously-skip-permissions',
          '--settings',
          hasSandboxFlag ? AGY_TURBO_SANDBOX_SETTINGS_JSON : AGY_TURBO_SETTINGS_JSON,
        );
      }
    }

    args.push(...validExtraFlags);
    return args;
  }

  if (id === 'codex') {
    if (isSafeModelId(model)) {
      args.push('-m', model);
    }
    if (effort && CODEX_ALLOWED_EFFORTS.has(effort)) {
      const safeEffort = clampCodexEffortForModel(effort, isSafeModelId(model) ? model : null);
      args.push('-c', `model_reasoning_effort="${safeEffort}"`);
    }
    if (modeLower) {
      if (modeLower === 'auto') {
        args.push('--approve-for-me');
      } else if (modeLower === 'full-auto' || modeLower === 'full_auto') {
        args.push('-a', 'never', '-s', 'workspace-write');
      } else if (modeLower === 'turbo') {
        args.push('--dangerously-bypass-approvals-and-sandbox');
      } else if (modeLower === 'on-request' || modeLower === 'on_request') {
        args.push('-a', 'on-request', '-s', 'workspace-write');
      } else if (modeLower === 'read-only' || modeLower === 'read_only') {
        args.push('-s', 'read-only');
      }
    }
    // Codex native Goals feature: ensure `goals` feature flag is enabled when `/goal` workflow is selected.
    if (workflowLower === '/goal') {
      args.push('--enable', 'goals');
    }
    const seen = new Set<string>();
    for (const rawFlag of rawExtraFlags) {
      const flag = rawFlag.trim();
      if (CODEX_ALLOWED_EXTRA_FLAGS.has(flag) && !seen.has(flag)) {
        seen.add(flag);
        args.push(flag);
      }
    }
    return args;
  }

  if (id === 'claude') {
    if (isSafeModelId(model)) {
      args.push('--model', model);
    }

    const claudeSettingsOverride: Record<string, unknown> = {};
    if (effort && CLAUDE_ALLOWED_EFFORTS.has(effort)) {
      args.push('--effort', effort);
      // Empirically verified on Claude Code 2.1.x: env.CLAUDE_CODE_EFFORT_LEVEL in
      // ~/.claude/settings.json overrides bare `--effort`. Pass the same level via
      // `--settings` env override so per-task effort always takes effect!
      claudeSettingsOverride.env = { CLAUDE_CODE_EFFORT_LEVEL: effort };
    }
    if (modeLower) {
      if (modeLower === 'auto') {
        args.push('--permission-mode', 'auto');
      } else if (modeLower === 'acceptedits' || modeLower === 'accept-edits') {
        args.push('--permission-mode', 'acceptEdits');
      } else if (modeLower === 'plan') {
        args.push('--permission-mode', 'plan');
      } else if (modeLower === 'manual') {
        args.push('--permission-mode', 'manual');
      } else if (modeLower === 'dontask' || modeLower === 'dont-ask') {
        args.push('--permission-mode', 'dontAsk');
      } else if (
        modeLower === 'turbo' ||
        modeLower === 'bypasspermissions' ||
        modeLower === 'bypass-permissions'
      ) {
        args.push('--dangerously-skip-permissions');
        // Prevent interactive "WARNING: Bypass Permissions mode / ❯ No, exit" modal on
        // machines without skipDangerousModePermissionPrompt=true in ~/.claude/settings.json.
        claudeSettingsOverride.skipDangerousModePermissionPrompt = true;
      }
    }
    if (Object.keys(claudeSettingsOverride).length > 0) {
      args.push('--settings', JSON.stringify(claudeSettingsOverride));
    }
    const seen = new Set<string>();
    for (const rawFlag of rawExtraFlags) {
      const flag = rawFlag.trim();
      if (CLAUDE_ALLOWED_EXTRA_FLAGS.has(flag) && !seen.has(flag)) {
        seen.add(flag);
        args.push(flag);
      }
    }
    return args;
  }

  if (id === 'gemini') {
    if (isSafeModelId(model)) {
      args.push('--model', model);
    }
    if (modeLower) {
      if (modeLower === 'default') {
        args.push('--approval-mode', 'default');
      } else if (
        modeLower === 'auto_edit' ||
        modeLower === 'auto-edit' ||
        modeLower === 'auto'
      ) {
        args.push('--approval-mode', 'auto_edit');
      } else if (modeLower === 'plan') {
        args.push('--approval-mode', 'plan');
      } else if (modeLower === 'turbo' || modeLower === 'yolo') {
        args.push('--yolo');
      }
    }
    return args;
  }

  return [];
}

/**
 * Parses `agy models` stdout (`<id>\t<Display Name>` or `<id>  <Display Name>`)
 * into clean Model Families while filtering ANSI escape codes and spinner frames.
 *
 * Effort-suffixed variants (e.g. `gemini-2.5-pro-high` / `Gemini 2.5 Pro (High)`) are
 * grouped under their base family (`gemini-2.5-pro` / `Gemini 2.5 Pro`) with canonical
 * `supportedEfforts` (`low`, `medium`, `high`, `xhigh`, `max`) and an exact variant
 * lookup map. Fixed models without an effort suffix (e.g. `Gemini 2.5 Flash Lite`)
 * receive `supportedEfforts: []` (fixed effort, not adjustable).
 */
export function parseAgyModelsCatalog(rawOutput: string): ParsedAgyModelsCatalog {
  const clean = stripAnsiSimple(rawOutput);
  const lines = clean.split(/[\r\n]+/);
  const seenRawIds = new Set<string>();
  const familyOrder: string[] = [];
  const familyMap = new Map<
    string,
    {
      value: string;
      label: string;
      efforts: Set<string>;
      variants: Record<string, string>;
    }
  >();

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /fetching available models/i.test(line)) {
      continue;
    }
    const match = /^([A-Za-z0-9][A-Za-z0-9._:-]*)(?:\t+|\s{2,})(.+)$/.exec(line);
    if (!match) {
      continue;
    }
    const rawId = match[1]!.trim();
    const rawLabel = match[2]!.trim();
    if (!rawId || !rawLabel || seenRawIds.has(rawId)) {
      continue;
    }
    seenRawIds.add(rawId);

    const idSuffixMatch = AGY_EFFORT_SUFFIX_RE.exec(rawId);
    const labelSuffixMatch = AGY_LABEL_EFFORT_SUFFIX_RE.exec(rawLabel);

    if (
      idSuffixMatch &&
      labelSuffixMatch &&
      idSuffixMatch[2]!.toLowerCase() === labelSuffixMatch[1]!.toLowerCase()
    ) {
      const familyId = idSuffixMatch[1]!;
      const effort = idSuffixMatch[2]!.toLowerCase();
      const familyLabel = rawLabel.replace(AGY_LABEL_EFFORT_SUFFIX_RE, '').trim();
      let entry = familyMap.get(familyId);
      if (!entry) {
        entry = {
          value: familyId,
          label: familyLabel || familyId,
          efforts: new Set<string>(),
          variants: {},
        };
        familyMap.set(familyId, entry);
        familyOrder.push(familyId);
      }
      entry.efforts.add(effort);
      entry.variants[effort] = rawId;
    } else {
      let entry = familyMap.get(rawId);
      if (!entry) {
        entry = {
          value: rawId,
          label: rawLabel,
          efforts: new Set<string>(),
          variants: {},
        };
        familyMap.set(rawId, entry);
        familyOrder.push(rawId);
      }
    }
  }

  const models: AgentModelOption[] = [];
  const families: Record<string, ParsedAgyModelFamily> = {};

  for (const familyId of familyOrder) {
    const entry = familyMap.get(familyId)!;
    const supportedEfforts = AGY_EFFORT_ORDER.filter((e) => entry.efforts.has(e));
    models.push({
      value: entry.value,
      label: entry.label,
      supportedEfforts: [...supportedEfforts],
    });
    families[entry.value] = {
      value: entry.value,
      label: entry.label,
      supportedEfforts: [...supportedEfforts],
      variants: { ...entry.variants },
    };
  }

  return { models, families };
}

/**
 * Convenience wrapper returning grouped `AgentModelOption[]` from `agy models` stdout.
 */
export function parseAgyModelsOutput(rawOutput: string): AgentModelOption[] {
  return parseAgyModelsCatalog(rawOutput).models;
}

/**
 * Parses `~/.gemini/antigravity-cli/settings.json` to detect user-configured default
 * model family, effort, and execution mode without failing on malformed JSON.
 */
export function parseAgySettingsJson(
  rawJson: string,
  models: readonly AgentModelOption[] = FALLBACK_AGY_MODELS,
): ParsedAgySettings {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }

  const rec = parsed as Record<string, unknown>;
  const result: ParsedAgySettings = {};

  if (typeof rec.model === 'string' && rec.model.trim()) {
    const rawModel = rec.model.trim();
    const rawLower = rawModel.toLowerCase();

    // 1. Direct match by family ID or family label
    const directFamily = models.find(
      (m) => m.value.toLowerCase() === rawLower || m.label.toLowerCase() === rawLower,
    );
    if (directFamily) {
      result.model = directFamily.value;
    } else {
      // 2. Suffixed ID match (e.g. "gemini-2.5-pro-xhigh")
      const idSuffix = AGY_EFFORT_SUFFIX_RE.exec(rawModel);
      if (idSuffix) {
        const base = idSuffix[1]!.toLowerCase();
        const eff = idSuffix[2]!.toLowerCase();
        const matched = models.find((m) => m.value.toLowerCase() === base);
        if (matched) {
          result.model = matched.value;
          if (matched.supportedEfforts?.includes(eff)) {
            result.effort = eff;
          }
        }
      } else {
        // 3. Suffixed display label match (e.g. "Gemini 2.5 Pro (XHigh)", how agy /model saves it)
        const labelSuffix = AGY_LABEL_EFFORT_SUFFIX_RE.exec(rawModel);
        if (labelSuffix) {
          const baseLabel = rawModel.replace(AGY_LABEL_EFFORT_SUFFIX_RE, '').trim().toLowerCase();
          const eff = labelSuffix[1]!.toLowerCase();
          const matched = models.find((m) => m.label.toLowerCase() === baseLabel);
          if (matched) {
            result.model = matched.value;
            if (matched.supportedEfforts?.includes(eff)) {
              result.effort = eff;
            }
          }
        }
      }
    }
  }

  const rawAgentMode = typeof rec.agentMode === 'string' ? rec.agentMode.trim().toLowerCase() : undefined;
  const rawToolPerm =
    typeof rec.toolPermission === 'string' ? rec.toolPermission.trim().toLowerCase() : undefined;

  if (rawAgentMode !== undefined) {
    if (rawAgentMode === '') {
      result.mode = rawToolPerm === 'always-proceed' ? 'turbo' : 'default';
    } else if (rawAgentMode === 'auto') {
      result.mode = 'auto';
    } else if (rawAgentMode === 'accept-edits') {
      result.mode = 'accept-edits';
    } else if (rawAgentMode === 'plan') {
      result.mode = 'plan';
    }
  }

  return result;
}

export interface ParsedCodexConfig {
  model?: string;
  effort?: string;
  sandboxMode?: string;
  approvalPolicy?: string;
}

/**
 * Reads top-level `model`, `model_reasoning_effort`, `sandbox_mode`, and `approval_policy` keys
 * from `~/.codex/config.toml` without touching any secret keys or nested sections.
 */
export function parseCodexConfigToml(rawToml: string): ParsedCodexConfig {
  const result: ParsedCodexConfig = {};
  const lines = rawToml.replace(/\r\n/g, '\n').split('\n');

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    // Stop once we enter the first TOML [table] section.
    if (trimmed.startsWith('[')) {
      break;
    }
    const match =
      /^(model|model_reasoning_effort|sandbox_mode|approval_policy)\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(
        trimmed,
      );
    if (!match) {
      continue;
    }
    const key = match[1]!;
    const value = (match[2] ?? match[3] ?? '').trim();
    if (!value) {
      continue;
    }
    if (key === 'model') {
      result.model = value;
    } else if (key === 'model_reasoning_effort') {
      result.effort = value;
    } else if (key === 'sandbox_mode') {
      result.sandboxMode = value;
    } else if (key === 'approval_policy') {
      result.approvalPolicy = value;
    }
  }

  return result;
}

export interface ParsedClaudeSettings {
  model?: string;
  modelLabel?: string;
  effort?: string;
  mode?: string;
}

/**
 * Parses non-secret model, effort, and permission keys from `~/.claude/settings.json`
 * (`model`, `effortLevel`, `ultracode`, `permissions.defaultMode`, and non-secret
 * `env.ANTHROPIC_MODEL` / `env.ANTHROPIC_CUSTOM_MODEL_OPTION*` / `env.CLAUDE_CODE_EFFORT_LEVEL`).
 * Never reads or returns auth tokens, API keys, or URLs.
 */
export function parseClaudeSettingsJson(rawJson: string): ParsedClaudeSettings {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }

  const raw = parsed as Record<string, unknown>;
  const envObj =
    raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env)
      ? (raw.env as Record<string, unknown>)
      : null;

  const result: ParsedClaudeSettings = {};

  const topModel = typeof raw.model === 'string' ? raw.model.trim() : '';
  const envModel =
    envObj && typeof envObj.ANTHROPIC_MODEL === 'string' ? envObj.ANTHROPIC_MODEL.trim() : '';
  const customOpt =
    envObj && typeof envObj.ANTHROPIC_CUSTOM_MODEL_OPTION === 'string'
      ? envObj.ANTHROPIC_CUSTOM_MODEL_OPTION.trim()
      : '';
  const customOptName =
    envObj && typeof envObj.ANTHROPIC_CUSTOM_MODEL_OPTION_NAME === 'string'
      ? envObj.ANTHROPIC_CUSTOM_MODEL_OPTION_NAME.trim()
      : '';

  const resolvedModel = topModel || envModel || '';
  if (resolvedModel && isSafeModelId(resolvedModel)) {
    result.model = resolvedModel;
    if (customOpt && customOpt === resolvedModel && customOptName) {
      result.modelLabel = customOptName;
    }
  }

  const topEffort =
    typeof raw.effortLevel === 'string' ? raw.effortLevel.trim().toLowerCase() : '';
  const envEffort =
    envObj && typeof envObj.CLAUDE_CODE_EFFORT_LEVEL === 'string'
      ? envObj.CLAUDE_CODE_EFFORT_LEVEL.trim().toLowerCase()
      : '';

  if (topEffort && CLAUDE_ALLOWED_EFFORTS.has(topEffort)) {
    result.effort = topEffort;
  } else if (envEffort && CLAUDE_ALLOWED_EFFORTS.has(envEffort)) {
    result.effort = envEffort;
  } else if (raw.ultracode === true) {
    result.effort = 'max';
  }

  const perms = raw.permissions;
  if (perms && typeof perms === 'object' && !Array.isArray(perms)) {
    const permMode = (perms as Record<string, unknown>).defaultMode;
    if (typeof permMode === 'string' && permMode.trim()) {
      result.mode = mapClaudeDefaultMode(permMode);
    }
  }

  return result;
}

export interface ParsedCodexModelsCache {
  models: AgentModelOption[];
  defaultEffort?: string;
}

export function parseCodexModelsCache(rawJson: string): ParsedCodexModelsCache {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { models: [] };
  }

  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { models?: unknown }).models)
      ? ((parsed as { models: unknown[] }).models)
      : [];

  interface RawCodexEntry {
    slug: string;
    label: string;
    visibility?: string;
    priority?: number;
    defaultEffort?: string;
    supportedEfforts?: string[];
    index: number;
  }

  const entries: RawCodexEntry[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object') {
      continue;
    }
    const rec = item as Record<string, unknown>;
    const slug = typeof rec.slug === 'string' ? rec.slug.trim() : '';
    if (!slug || !isSafeModelId(slug)) {
      continue;
    }
    const label =
      typeof rec.display_name === 'string' && rec.display_name.trim()
        ? rec.display_name.trim()
        : slug;
    const visibility = typeof rec.visibility === 'string' ? rec.visibility.trim().toLowerCase() : undefined;
    const priority = typeof rec.priority === 'number' && Number.isFinite(rec.priority) ? rec.priority : undefined;
    const defaultEffort =
      typeof rec.default_reasoning_level === 'string' && rec.default_reasoning_level.trim()
        ? rec.default_reasoning_level.trim().toLowerCase()
        : undefined;

    let supportedEfforts: string[] | undefined;
    if (Array.isArray(rec.supported_reasoning_levels)) {
      const seenEfforts = new Set<string>();
      const collected: string[] = [];
      for (const level of rec.supported_reasoning_levels) {
        const eff =
          typeof level === 'string'
            ? level.trim().toLowerCase()
            : level && typeof level === 'object' && typeof (level as { effort?: unknown }).effort === 'string'
              ? (level as { effort: string }).effort.trim().toLowerCase()
              : '';
        if (eff && !seenEfforts.has(eff)) {
          seenEfforts.add(eff);
          collected.push(eff);
        }
      }
      if (collected.length > 0) {
        supportedEfforts = collected;
      }
    }

    entries.push({
      slug,
      label,
      visibility,
      priority,
      defaultEffort,
      supportedEfforts,
      index: i,
    });
  }

  const visible = entries.filter((entry) => entry.visibility !== 'hide');
  const chosen = visible.length > 0 ? visible : entries;
  chosen.sort((a, b) => {
    const pa = a.priority ?? Number.MAX_SAFE_INTEGER;
    const pb = b.priority ?? Number.MAX_SAFE_INTEGER;
    if (pa !== pb) {
      return pa - pb;
    }
    return a.index - b.index;
  });

  const seenSlugs = new Set<string>();
  const models: AgentModelOption[] = [];
  for (const entry of chosen) {
    if (seenSlugs.has(entry.slug)) {
      continue;
    }
    seenSlugs.add(entry.slug);
    models.push({
      value: entry.slug,
      label: entry.label,
      ...(entry.supportedEfforts ? { supportedEfforts: entry.supportedEfforts } : {}),
    });
  }

  return {
    models,
    defaultEffort: chosen[0]?.defaultEffort,
  };
}

function mapCodexDefaultMode(sandboxMode?: string, approvalPolicy?: string): string {
  const sb = sandboxMode?.trim().toLowerCase();
  const ap = approvalPolicy?.trim().toLowerCase();
  if (sb === 'danger-full-access') {
    return 'turbo';
  }
  if (sb === 'read-only') {
    return 'read-only';
  }
  if (ap === 'never') {
    return 'full-auto';
  }
  if (ap === 'on-request') {
    return 'on-request';
  }
  return 'on-request';
}

function mapClaudeDefaultMode(rawMode?: string): string {
  const normalized = rawMode?.trim().toLowerCase();
  if (normalized === 'bypasspermissions') {
    return 'turbo';
  }
  if (normalized === 'acceptedits') {
    return 'acceptEdits';
  }
  if (normalized === 'plan') {
    return 'plan';
  }
  if (normalized === 'manual') {
    return 'manual';
  }
  if (normalized === 'dontask') {
    return 'dontAsk';
  }
  return 'auto';
}

function buildCodexEffortsList(models: readonly AgentModelOption[]): AgentOptionChoice[] {
  const present = new Set<string>();
  for (const model of models) {
    for (const effort of model.supportedEfforts ?? []) {
      present.add(effort);
    }
  }
  const orderedKeys =
    present.size > 0
      ? [
          ...CODEX_EFFORT_ORDER.filter((k) => present.has(k)),
          ...[...present].filter(
            (k) => !(CODEX_EFFORT_ORDER as readonly string[]).includes(k),
          ),
        ]
      : [...CODEX_EFFORT_ORDER];

  return orderedKeys.map(
    (key) =>
      CODEX_EFFORT_METADATA[key] ?? {
        value: key,
        label: key.charAt(0).toUpperCase() + key.slice(1),
      },
  );
}

export interface AgentCapabilitiesProviderOptions {
  cacheTtlMs?: number;
  agyFastWaitMs?: number;
  agyHardTimeoutMs?: number;
  agyHomeDir?: string;
  codexHomeDir?: string;
  claudeHomeDir?: string;
  discoverAgyModelsImpl?: () => Promise<AgentModelOption[]>;
  nowImpl?: () => number;
}

export class AgentCapabilitiesProvider {
  private readonly cacheTtlMs: number;
  private readonly agyFastWaitMs: number;
  private readonly agyHardTimeoutMs: number;
  private readonly agyHomeDir: string;
  private readonly codexHomeDir: string;
  private readonly claudeHomeDir: string;
  private readonly discoverAgyModelsImpl?: () => Promise<AgentModelOption[]>;
  private readonly nowImpl: () => number;

  private cachedResponse: AgentCapabilitiesResponse | null = null;
  private cachedAtMs = 0;
  private lastKnownAgyModels: AgentModelOption[] | null = null;
  private agyInFlight: Promise<AgentModelOption[]> | null = null;

  constructor(options: AgentCapabilitiesProviderOptions = {}) {
    this.cacheTtlMs = options.cacheTtlMs ?? AGENT_CAPABILITIES_CACHE_TTL_MS;
    this.agyFastWaitMs = options.agyFastWaitMs ?? DEFAULT_AGY_FAST_WAIT_MS;
    this.agyHardTimeoutMs = options.agyHardTimeoutMs ?? DEFAULT_AGY_HARD_TIMEOUT_MS;
    this.agyHomeDir =
      options.agyHomeDir ?? path.join(os.homedir(), '.gemini', 'antigravity-cli');
    this.codexHomeDir = options.codexHomeDir ?? path.join(os.homedir(), '.codex');
    this.claudeHomeDir = options.claudeHomeDir ?? path.join(os.homedir(), '.claude');
    this.discoverAgyModelsImpl = options.discoverAgyModelsImpl;
    this.nowImpl = options.nowImpl ?? (() => Date.now());
  }

  clearCache(): void {
    this.cachedResponse = null;
    this.cachedAtMs = 0;
    this.lastKnownAgyModels = null;
  }

  private async runAgyModelsProbe(): Promise<AgentModelOption[]> {
    if (this.discoverAgyModelsImpl) {
      const list = await this.discoverAgyModelsImpl();
      if (list.length > 0) {
        registerAgyModels(list);
        this.lastKnownAgyModels = list;
      }
      return list;
    }

    const envPath = buildEnrichedPath(process.env.PATH);
    const agyBin = findExecutable('agy', envPath);
    if (!agyBin) {
      return [];
    }

    const { stdout } = await execFileAsync(agyBin, ['models'], {
      encoding: 'utf8',
      timeout: this.agyHardTimeoutMs,
      maxBuffer: 512 * 1024,
      env: {
        ...process.env,
        PATH: envPath,
      },
    });

    const catalog = parseAgyModelsCatalog(stdout);
    if (catalog.models.length > 0) {
      registerAgyFamilies(catalog.families);
      this.lastKnownAgyModels = catalog.models;
    }
    return catalog.models;
  }

  private discoverAgySettings(models: readonly AgentModelOption[]): ParsedAgySettings {
    const settingsPath = path.join(this.agyHomeDir, 'settings.json');
    try {
      if (fs.existsSync(settingsPath)) {
        return parseAgySettingsJson(fs.readFileSync(settingsPath, 'utf8'), models);
      }
    } catch {
      // Fall back safely to agy's documented defaults.
    }
    return {};
  }

  private async discoverAgyModelsWithFastFallback(): Promise<AgentModelOption[]> {
    if (!this.agyInFlight) {
      const probe = this.runAgyModelsProbe()
        .catch(() => [] as AgentModelOption[])
        .finally(() => {
          if (this.agyInFlight === probe) {
            this.agyInFlight = null;
          }
        });
      this.agyInFlight = probe;
    }

    const inFlight = this.agyInFlight;
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const timedOutSymbol = Symbol('agy-timeout');
      const result = await Promise.race([
        inFlight,
        new Promise<typeof timedOutSymbol>((resolve) => {
          timer = setTimeout(() => resolve(timedOutSymbol), this.agyFastWaitMs);
          timer.unref?.();
        }),
      ]);

      if (result !== timedOutSymbol && result.length > 0) {
        return result;
      }
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }

    if (this.lastKnownAgyModels && this.lastKnownAgyModels.length > 0) {
      return this.lastKnownAgyModels;
    }
    return FALLBACK_AGY_MODELS.map((m) => ({
      ...m,
      ...(m.supportedEfforts ? { supportedEfforts: [...m.supportedEfforts] } : {}),
    }));
  }

  private discoverCodexSpec(): AgentCapabilitySpec {
    let parsedCache: ParsedCodexModelsCache = { models: [] };
    const modelsCachePath = path.join(this.codexHomeDir, 'models_cache.json');
    try {
      if (fs.existsSync(modelsCachePath)) {
        parsedCache = parseCodexModelsCache(fs.readFileSync(modelsCachePath, 'utf8'));
      }
    } catch {
      // Fall back safely to built-in Codex models.
    }

    let parsedConfig: ParsedCodexConfig = {};
    const configTomlPath = path.join(this.codexHomeDir, 'config.toml');
    try {
      if (fs.existsSync(configTomlPath)) {
        parsedConfig = parseCodexConfigToml(fs.readFileSync(configTomlPath, 'utf8'));
      }
    } catch {
      // Fall back safely to default Codex config.
    }

    const models =
      parsedCache.models.length > 0
        ? parsedCache.models.map((m) => ({
            ...m,
            ...(m.supportedEfforts ? { supportedEfforts: [...m.supportedEfforts] } : {}),
          }))
        : FALLBACK_CODEX_MODELS.map((m) => ({
            ...m,
            ...(m.supportedEfforts ? { supportedEfforts: [...m.supportedEfforts] } : {}),
          }));

    if (parsedCache.models.length > 0) {
      registerCodexModels(parsedCache.models);
    }

    const defaultModel =
      parsedConfig.model && isSafeModelId(parsedConfig.model)
        ? parsedConfig.model
        : (models[0]?.value ?? FALLBACK_CODEX_MODELS[0]!.value);

    if (
      defaultModel &&
      !models.some((m) => m.value.toLowerCase() === defaultModel.toLowerCase())
    ) {
      models.unshift({ value: defaultModel, label: defaultModel });
    }

    const defaultEffort =
      parsedConfig.effort && CODEX_ALLOWED_EFFORTS.has(parsedConfig.effort.toLowerCase())
        ? parsedConfig.effort.toLowerCase()
        : (parsedCache.defaultEffort ?? 'medium');

    return {
      targetId: 'codex',
      models,
      defaultModel,
      efforts: buildCodexEffortsList(models),
      defaultEffort,
      modes: CODEX_MODE_CHOICES.map((m) => ({ ...m })),
      defaultMode: mapCodexDefaultMode(parsedConfig.sandboxMode, parsedConfig.approvalPolicy),
      workflows: CODEX_WORKFLOW_CHOICES.map((w) => ({ ...w })),
      toggles: CODEX_TOGGLE_CHOICES.map((t) => ({ ...t })),
    };
  }

  private discoverClaudeSpec(): AgentCapabilitySpec {
    let parsedSettings: ParsedClaudeSettings = {};
    const settingsPath = path.join(this.claudeHomeDir, 'settings.json');
    try {
      if (fs.existsSync(settingsPath)) {
        parsedSettings = parseClaudeSettingsJson(fs.readFileSync(settingsPath, 'utf8'));
      }
    } catch {
      // Fall back safely to built-in Claude defaults.
    }

    const models = CLAUDE_MODELS.map((m) => ({
      ...m,
      ...(m.supportedEfforts ? { supportedEfforts: [...m.supportedEfforts] } : {}),
    }));

    const defaultModel = parsedSettings.model ?? 'opus';
    if (!models.some((m) => m.value.toLowerCase() === defaultModel.toLowerCase())) {
      models.unshift({
        value: defaultModel,
        label: parsedSettings.modelLabel ?? defaultModel,
        supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      });
    }

    return {
      targetId: 'claude',
      models,
      defaultModel,
      efforts: CLAUDE_EFFORT_CHOICES.map((e) => ({ ...e })),
      defaultEffort: parsedSettings.effort ?? 'medium',
      modes: CLAUDE_MODE_CHOICES.map((m) => ({ ...m })),
      defaultMode: parsedSettings.mode ?? 'auto',
      workflows: CLAUDE_WORKFLOW_CHOICES.map((w) => ({ ...w })),
      toggles: CLAUDE_TOGGLE_CHOICES.map((t) => ({ ...t })),
    };
  }

  private buildGeminiSpec(): AgentCapabilitySpec {
    return {
      targetId: 'gemini',
      models: GEMINI_MODELS.map((m) => ({ ...m })),
      defaultModel: 'gemini-2.5-pro',
      efforts: [],
      defaultEffort: null,
      modes: GEMINI_MODE_CHOICES.map((m) => ({ ...m })),
      defaultMode: 'default',
      workflows: [],
      toggles: [],
    };
  }

  private buildMcpAntigravitySpec(
    agyModels: readonly AgentModelOption[],
    agyEfforts: readonly AgentOptionChoice[],
    defaultAgyModel: string,
    defaultAgyEffort: string,
  ): AgentCapabilitySpec {
    const models: AgentModelOption[] = agyModels.map((m) => ({
      ...m,
      ...(m.supportedEfforts ? { supportedEfforts: [...m.supportedEfforts] } : {}),
    }));
    const existing = new Set(models.map((m) => m.value.toLowerCase()));
    for (const alias of MCP_ANTIGRAVITY_ALIAS_MODELS) {
      if (!existing.has(alias.value.toLowerCase())) {
        models.push({
          ...alias,
          ...(alias.supportedEfforts ? { supportedEfforts: [...alias.supportedEfforts] } : {}),
        });
      }
    }

    return {
      targetId: ANTIGRAVITY_DESKTOP_MCP_TARGET_ID,
      models,
      defaultModel: defaultAgyModel,
      efforts: agyEfforts.map((e) => ({ ...e })),
      defaultEffort: defaultAgyEffort,
      modes: [],
      defaultMode: null,
      workflows: AGY_WORKFLOW_CHOICES.map((w) => ({ ...w })),
      toggles: [],
    };
  }

  async getCapabilities(
    options: { forceRefresh?: boolean } = {},
  ): Promise<AgentCapabilitiesResponse> {
    const nowMs = this.nowImpl();
    if (
      !options.forceRefresh &&
      this.cachedResponse &&
      nowMs - this.cachedAtMs < this.cacheTtlMs
    ) {
      return this.cachedResponse;
    }

    const agyModels = await this.discoverAgyModelsWithFastFallback();
    const agySettings = this.discoverAgySettings(agyModels);
    const defaultAgyModel =
      agySettings.model ??
      agyModels[0]?.value ??
      FALLBACK_AGY_MODELS[0]!.value;
    const agyEfforts = buildAgyEffortsList(agyModels);
    const defaultAgyEffort = agySettings.effort ?? 'high';
    const defaultAgyMode = agySettings.mode ?? 'auto';

    const antigravitySpec: AgentCapabilitySpec = {
      targetId: 'antigravity',
      models: agyModels.map((m) => ({
        ...m,
        ...(m.supportedEfforts ? { supportedEfforts: [...m.supportedEfforts] } : {}),
      })),
      defaultModel: defaultAgyModel,
      efforts: agyEfforts,
      defaultEffort: defaultAgyEffort,
      modes: AGY_MODE_CHOICES.map((m) => ({ ...m })),
      defaultMode: defaultAgyMode,
      workflows: AGY_WORKFLOW_CHOICES.map((w) => ({ ...w })),
      toggles: AGY_TOGGLE_CHOICES.map((t) => ({ ...t })),
    };

    const codexSpec = this.discoverCodexSpec();
    const claudeSpec = this.discoverClaudeSpec();
    const geminiSpec = this.buildGeminiSpec();
    const mcpAntigravitySpec = this.buildMcpAntigravitySpec(
      agyModels,
      agyEfforts,
      defaultAgyModel,
      defaultAgyEffort,
    );

    const response = AgentCapabilitiesResponseSchema.parse({
      capabilities: {
        antigravity: antigravitySpec,
        codex: codexSpec,
        claude: claudeSpec,
        gemini: geminiSpec,
        [ANTIGRAVITY_DESKTOP_MCP_TARGET_ID]: mcpAntigravitySpec,
      },
      updatedAt: new Date(nowMs).toISOString(),
    });

    this.cachedResponse = response;
    this.cachedAtMs = nowMs;
    return response;
  }
}

const defaultProvider = new AgentCapabilitiesProvider();

export function createAgentCapabilitiesProvider(
  options?: AgentCapabilitiesProviderOptions,
): AgentCapabilitiesProvider {
  return new AgentCapabilitiesProvider(options);
}

export function getAgentCapabilities(
  options?: { forceRefresh?: boolean },
): Promise<AgentCapabilitiesResponse> {
  return defaultProvider.getCapabilities(options);
}
