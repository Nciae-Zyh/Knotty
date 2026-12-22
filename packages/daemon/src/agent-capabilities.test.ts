import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ANTIGRAVITY_DESKTOP_MCP_TARGET_ID } from '@knotty/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  AGY_DEFAULT_MODE_SETTINGS_JSON,
  AGY_TURBO_SANDBOX_SETTINGS_JSON,
  AGY_TURBO_SETTINGS_JSON,
  AgentCapabilitiesProvider,
  FALLBACK_AGY_MODELS,
  buildCliOptionArgs,
  parseAgyModelsCatalog,
  parseAgyModelsOutput,
  parseAgySettingsJson,
  parseClaudeSettingsJson,
  parseCodexConfigToml,
  parseCodexModelsCache,
  resolveAntigravityModelId,
} from './agent-capabilities.js';

describe('buildCliOptionArgs', () => {
  it('maps antigravity (agy) model families, effort without conflicts, fixed-effort models, true Turbo mode, and --sandbox safely', () => {
    // 1. Model family + explicit effort -> single suffixed --model (ZERO --effort conflict!)
    expect(
      buildCliOptionArgs(
        'antigravity',
        {
          model: 'gemini-2.5-pro',
          effort: 'xhigh',
          permissionMode: 'auto',
          workflow: '/swarm',
          extraFlags: ['--sandbox', '--sandbox'],
        },
        true,
      ),
    ).toEqual(['--model', 'gemini-2.5-pro-xhigh', '--mode', 'auto', '--sandbox']);

    // 2. Legacy suffixed model + different effort -> resolves cleanly without conflict!
    expect(
      buildCliOptionArgs(
        'antigravity',
        {
          model: 'gemini-2.5-pro-high',
          effort: 'xhigh',
        },
        true,
      ),
    ).toEqual(['--model', 'gemini-2.5-pro-xhigh']);

    // 3. Legacy suffixed model with no explicit effort -> preserves implicit suffix
    expect(
      buildCliOptionArgs('antigravity', { model: 'gemini-2.5-pro-xhigh' }, true),
    ).toEqual(['--model', 'gemini-2.5-pro-xhigh']);

    // 4. Family model with no explicit effort -> defaults honestly to high
    expect(
      buildCliOptionArgs('antigravity', { model: 'gemini-2.5-pro' }, true),
    ).toEqual(['--model', 'gemini-2.5-pro-high']);

    // 5. Effort clamped to model family's supported efforts (gemini-2.5-flash has no xhigh -> clamps to high!)
    expect(
      buildCliOptionArgs(
        'antigravity',
        { model: 'gemini-2.5-flash', effort: 'xhigh' },
        true,
      ),
    ).toEqual(['--model', 'gemini-2.5-flash-high']);

    // 6. Effort ONLY (no model selected) -> emits --effort xhigh cleanly
    expect(
      buildCliOptionArgs('antigravity', { effort: 'xhigh' }, true),
    ).toEqual(['--effort', 'xhigh']);

    // 7. Unsupported `none` effort is ignored (agy rejects --effort none)
    expect(
      buildCliOptionArgs('antigravity', { effort: 'none' }, true),
    ).toEqual([]);

    // 8. Fixed-effort models (supportedEfforts: []) NEVER emit --effort or suffix
    expect(
      buildCliOptionArgs(
        'antigravity',
        { model: 'gemini-2.5-flash-lite', effort: 'xhigh' },
        true,
      ),
    ).toEqual(['--model', 'gemini-2.5-flash-lite']);

    // 8b. Dynamically discovered catalog families resolve, clamp, and handle fixed-effort models without hardcoding
    const dynamicCatalog = parseAgyModelsCatalog(
      [
        'acme-model-v3-low\tAcme Model v3 (Low)',
        'acme-model-v3-medium\tAcme Model v3 (Medium)',
        'acme-model-v3-high\tAcme Model v3 (High)',
        'acme-fixed-router\tAcme Fixed Router',
      ].join('\n'),
    );
    expect(
      buildCliOptionArgs(
        'antigravity',
        { model: 'acme-model-v3', effort: 'xhigh' },
        true,
        dynamicCatalog.families,
      ),
    ).toEqual(['--model', 'acme-model-v3-high']);
    expect(
      buildCliOptionArgs(
        'antigravity',
        { model: 'acme-fixed-router', effort: 'xhigh' },
        true,
        dynamicCatalog.families,
      ),
    ).toEqual(['--model', 'acme-fixed-router']);
    expect(
      resolveAntigravityModelId('acme-model-v3', 'xhigh', dynamicCatalog.families),
    ).toBe('acme-model-v3-high');
    expect(
      resolveAntigravityModelId('acme-fixed-router', 'high', dynamicCatalog.families),
    ).toBe('acme-fixed-router');

    // 9. Execution modes: accept-edits, plan, default, and true Turbo (disables auto mode + sandbox)
    expect(
      buildCliOptionArgs('antigravity', { permissionMode: 'accept-edits' }, true),
    ).toEqual(['--mode', 'accept-edits']);
    expect(
      buildCliOptionArgs('antigravity', { permissionMode: 'plan' }, true),
    ).toEqual(['--mode', 'plan']);
    expect(
      buildCliOptionArgs('antigravity', { permissionMode: 'default' }, true),
    ).toEqual(['--settings', AGY_DEFAULT_MODE_SETTINGS_JSON]);
    expect(
      buildCliOptionArgs('antigravity', { permissionMode: 'turbo' }, true),
    ).toEqual(['--dangerously-skip-permissions', '--settings', AGY_TURBO_SETTINGS_JSON]);
    expect(
      buildCliOptionArgs(
        'antigravity',
        { permissionMode: 'turbo', extraFlags: ['--sandbox'] },
        true,
      ),
    ).toEqual([
      '--dangerously-skip-permissions',
      '--settings',
      AGY_TURBO_SANDBOX_SETTINGS_JSON,
      '--sandbox',
    ]);

    // 10. Rejects unknown values & shell injection attempts
    expect(
      buildCliOptionArgs(
        'antigravity',
        {
          model: 'bad; rm -rf /',
          effort: 'invalid-effort',
          permissionMode: 'evil-mode',
          extraFlags: ['--arbitrary-flag', '; whoami'],
        },
        true,
      ),
    ).toEqual([]);
  });

  it('maps codex model, reasoning effort, all approval modes, /goal feature flag, and extra toggles', () => {
    expect(
      buildCliOptionArgs(
        'codex',
        {
          model: 'gpt-5.4',
          effort: 'xhigh',
          permissionMode: 'auto',
          workflow: '/goal',
          extraFlags: ['--search', '--worktree', '--search'],
        },
        true,
      ),
    ).toEqual([
      '-m',
      'gpt-5.4',
      '-c',
      'model_reasoning_effort="xhigh"',
      '--approve-for-me',
      '--enable',
      'goals',
      '--search',
      '--worktree',
    ]);

    expect(
      buildCliOptionArgs('codex', { effort: 'persistent', permissionMode: 'full-auto' }, false),
    ).toEqual([
      '-c',
      'model_reasoning_effort="persistent"',
      '-a',
      'never',
      '-s',
      'workspace-write',
    ]);

    expect(buildCliOptionArgs('codex', { permissionMode: 'turbo' }, true)).toEqual([
      '--dangerously-bypass-approvals-and-sandbox',
    ]);

    expect(buildCliOptionArgs('codex', { permissionMode: 'on-request' }, true)).toEqual([
      '-a',
      'on-request',
      '-s',
      'workspace-write',
    ]);

    expect(buildCliOptionArgs('codex', { permissionMode: 'read-only' }, true)).toEqual([
      '-s',
      'read-only',
    ]);

    // Per-model effort clamping on Codex: gpt-5.3-codex clamps unsupported `persistent` to `xhigh`,
    // and `o3` clamps unsupported `xhigh` to `high` (avoiding Codex's silent fallback to `low`!).
    expect(
      buildCliOptionArgs('codex', { model: 'gpt-5.3-codex', effort: 'persistent' }, true),
    ).toEqual(['-m', 'gpt-5.3-codex', '-c', 'model_reasoning_effort="xhigh"']);
    expect(
      buildCliOptionArgs('codex', { model: 'o3', effort: 'xhigh' }, false),
    ).toEqual(['-m', 'o3', '-c', 'model_reasoning_effort="high"']);

    // Non-/goal workflows do not add --enable goals
    expect(buildCliOptionArgs('codex', { workflow: '/review' }, true)).toEqual([]);

    // Injection & invalid flags are rejected
    expect(
      buildCliOptionArgs(
        'codex',
        {
          model: '$(touch /tmp/pwned)',
          effort: 'xhigh"; rm -rf /',
          extraFlags: ['--dangerously-bypass-approvals-and-sandbox', '--bad'],
        },
        true,
      ),
    ).toEqual([]);
  });

  it('maps claude (with settings overrides for effort & turbo), gemini, aider, and shell safely', () => {
    expect(
      buildCliOptionArgs(
        'claude',
        {
          model: 'opus',
          effort: 'high',
          permissionMode: 'auto',
          extraFlags: ['--worktree'],
        },
        true,
      ),
    ).toEqual([
      '--model',
      'opus',
      '--effort',
      'high',
      '--permission-mode',
      'auto',
      '--settings',
      JSON.stringify({ env: { CLAUDE_CODE_EFFORT_LEVEL: 'high' } }),
      '--worktree',
    ]);

    // Combined effort + turbo merges both overrides into a single --settings JSON payload
    expect(
      buildCliOptionArgs(
        'claude',
        {
          model: 'haiku',
          effort: 'xhigh',
          permissionMode: 'turbo',
        },
        false,
      ),
    ).toEqual([
      '--model',
      'haiku',
      '--effort',
      'xhigh',
      '--dangerously-skip-permissions',
      '--settings',
      JSON.stringify({
        env: { CLAUDE_CODE_EFFORT_LEVEL: 'xhigh' },
        skipDangerousModePermissionPrompt: true,
      }),
    ]);

    expect(buildCliOptionArgs('claude', { permissionMode: 'acceptEdits' }, true)).toEqual([
      '--permission-mode',
      'acceptEdits',
    ]);
    expect(buildCliOptionArgs('claude', { permissionMode: 'accept-edits' }, true)).toEqual([
      '--permission-mode',
      'acceptEdits',
    ]);
    expect(buildCliOptionArgs('claude', { permissionMode: 'plan' }, true)).toEqual([
      '--permission-mode',
      'plan',
    ]);
    expect(buildCliOptionArgs('claude', { permissionMode: 'manual' }, true)).toEqual([
      '--permission-mode',
      'manual',
    ]);
    expect(buildCliOptionArgs('claude', { permissionMode: 'dontAsk' }, true)).toEqual([
      '--permission-mode',
      'dontAsk',
    ]);
    expect(buildCliOptionArgs('claude', { permissionMode: 'turbo' }, true)).toEqual([
      '--dangerously-skip-permissions',
      '--settings',
      JSON.stringify({ skipDangerousModePermissionPrompt: true }),
    ]);

    // Gemini CLI: zero fake effort flag; supports default, auto_edit, plan, and turbo (--yolo)
    expect(
      buildCliOptionArgs(
        'gemini',
        { model: 'gemini-2.5-pro', effort: 'high', permissionMode: 'default' },
        true,
      ),
    ).toEqual(['--model', 'gemini-2.5-pro', '--approval-mode', 'default']);
    expect(
      buildCliOptionArgs('gemini', { model: 'gemini-2.5-pro', permissionMode: 'auto_edit' }, true),
    ).toEqual(['--model', 'gemini-2.5-pro', '--approval-mode', 'auto_edit']);
    expect(
      buildCliOptionArgs('gemini', { model: 'gemini-2.5-pro', permissionMode: 'auto' }, true),
    ).toEqual(['--model', 'gemini-2.5-pro', '--approval-mode', 'auto_edit']);
    expect(
      buildCliOptionArgs('gemini', { model: 'gemini-2.5-flash', permissionMode: 'plan' }, false),
    ).toEqual(['--model', 'gemini-2.5-flash', '--approval-mode', 'plan']);
    expect(
      buildCliOptionArgs('gemini', { model: 'gemini-2.5-pro', permissionMode: 'turbo' }, false),
    ).toEqual(['--model', 'gemini-2.5-pro', '--yolo']);

    // Aider & Shell ignore bogus CLI options cleanly
    expect(buildCliOptionArgs('aider', { model: 'opus', effort: 'high', permissionMode: 'turbo' }, true)).toEqual(
      [],
    );
    expect(buildCliOptionArgs('shell', { model: 'opus', permissionMode: 'turbo' }, true)).toEqual(
      [],
    );
    expect(buildCliOptionArgs('antigravity', null, true)).toEqual([]);
  });

  it('resolves Antigravity Desktop MCP model + effort pairs into exact CreateConversation model IDs', () => {
    expect(resolveAntigravityModelId('gemini-2.5-pro', 'xhigh')).toBe('gemini-2.5-pro-xhigh');
    expect(resolveAntigravityModelId('gemini-2.5-pro', null)).toBe('gemini-2.5-pro-high');
    expect(resolveAntigravityModelId('gemini-2.5-flash', 'xhigh')).toBe('gemini-2.5-flash-high');
    expect(resolveAntigravityModelId('claude-opus-4-6', 'xhigh')).toBe('claude-opus-4-6-high');
    expect(resolveAntigravityModelId('gemini-2.5-flash-lite', 'xhigh')).toBe(
      'gemini-2.5-flash-lite',
    );
    expect(resolveAntigravityModelId('pro', 'xhigh')).toBe('pro');
    expect(resolveAntigravityModelId('flash', 'high')).toBe('flash');
    expect(resolveAntigravityModelId('flash_lite', 'low')).toBe('flash_lite');
    expect(resolveAntigravityModelId('gemini-2.5-pro-high', 'xhigh')).toBe('gemini-2.5-pro-xhigh');
    expect(resolveAntigravityModelId('gemini-2.5-pro-medium', null)).toBe('gemini-2.5-pro-medium');
    expect(resolveAntigravityModelId(null, 'xhigh')).toBeNull();
    expect(resolveAntigravityModelId('bad; rm -rf /', 'high')).toBeNull();
  });
});

describe('capability parsers & AgentCapabilitiesProvider', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knotty-cap-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('groups real agy models output by family, parses agy settings.json, and parses codex configs accurately', () => {
    const agyRaw = [
      '\r⠋ Fetching available models...\r⠙ Fetching available models...',
      'gemini-2.5-pro-high\tGemini 2.5 Pro (High)',
      'gemini-2.5-pro-xhigh\tGemini 2.5 Pro (XHigh)',
      'gemini-2.5-pro-medium\tGemini 2.5 Pro (Medium)',
      'gemini-2.5-pro-low\tGemini 2.5 Pro (Low)',
      'gemini-2.5-flash-medium  Gemini 2.5 Flash (Medium)',
      'gemini-2.5-flash-high  Gemini 2.5 Flash (High)',
      'gemini-2.5-flash-low  Gemini 2.5 Flash (Low)',
      'gemini-2.5-flash-lite\tGemini 2.5 Flash Lite',
      'claude-opus-4-6-low\tClaude Opus 4.6 (Low)',
      'claude-opus-4-6-medium\tClaude Opus 4.6 (Medium)',
      'claude-opus-4-6-high\tClaude Opus 4.6 (High)',
      'gemini-2.5-pro-xhigh\tDuplicate Ignored',
    ].join('\n');

    expect(parseAgyModelsOutput(agyRaw)).toEqual([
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
    ]);

    const catalog = parseAgyModelsCatalog(agyRaw);
    expect(catalog.families['gemini-2.5-pro']?.variants).toEqual({
      low: 'gemini-2.5-pro-low',
      medium: 'gemini-2.5-pro-medium',
      high: 'gemini-2.5-pro-high',
      xhigh: 'gemini-2.5-pro-xhigh',
    });
    expect(catalog.families['gemini-2.5-flash-lite']?.supportedEfforts).toEqual([]);

    // Parses ~/.gemini/antigravity-cli/settings.json saved by label or ID
    expect(
      parseAgySettingsJson(
        JSON.stringify({ model: 'Gemini 2.5 Pro (XHigh)', agentMode: '', toolPermission: 'always-proceed' }),
      ),
    ).toEqual({ model: 'gemini-2.5-pro', effort: 'xhigh', mode: 'turbo' });
    expect(
      parseAgySettingsJson(JSON.stringify({ model: 'gemini-2.5-flash-medium', agentMode: '' })),
    ).toEqual({ model: 'gemini-2.5-flash', effort: 'medium', mode: 'default' });
    expect(
      parseAgySettingsJson(JSON.stringify({ trustedWorkspaces: ['/Users/demo/workspace/web-app'] })),
    ).toEqual({});

    const toml = [
      'sandbox_mode = "danger-full-access"',
      'approval_policy = "on-request"',
      'model_reasoning_effort = "persistent"',
      'model = "gpt-5.4"',
      '',
      '[profiles.other]',
      'model = "should-be-ignored"',
    ].join('\n');
    expect(parseCodexConfigToml(toml)).toEqual({
      model: 'gpt-5.4',
      effort: 'persistent',
      sandboxMode: 'danger-full-access',
      approvalPolicy: 'on-request',
    });

    // Parses ~/.claude/settings.json non-secret keys (model / env.ANTHROPIC_MODEL / effort / mode)
    expect(
      parseClaudeSettingsJson(
        JSON.stringify({
          env: {
            ANTHROPIC_AUTH_TOKEN: 'secret-ignored',
            ANTHROPIC_MODEL: 'claude-opus-4-6',
            ANTHROPIC_CUSTOM_MODEL_OPTION: 'claude-opus-4-6',
            ANTHROPIC_CUSTOM_MODEL_OPTION_NAME: 'claude-opus-4-6 (200K context)',
            CLAUDE_CODE_EFFORT_LEVEL: 'max',
          },
          ultracode: true,
          permissions: { defaultMode: 'bypassPermissions' },
        }),
      ),
    ).toEqual({
      model: 'claude-opus-4-6',
      modelLabel: 'claude-opus-4-6 (200K context)',
      effort: 'max',
      mode: 'turbo',
    });
    expect(
      parseClaudeSettingsJson(
        JSON.stringify({
          model: 'sonnet',
          effortLevel: 'xhigh',
          permissions: { defaultMode: 'dontAsk' },
        }),
      ),
    ).toEqual({
      model: 'sonnet',
      effort: 'xhigh',
      mode: 'dontAsk',
    });

    const modelsCache = JSON.stringify({
      models: [
        {
          slug: 'gpt-5.3-codex',
          display_name: 'GPT-5.3 Codex',
          visibility: 'list',
          priority: 2,
          default_reasoning_level: 'low',
          supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }],
        },
        {
          slug: 'hidden-model',
          display_name: 'Hidden',
          visibility: 'hide',
          priority: 0,
          supported_reasoning_levels: [{ effort: 'medium' }],
        },
        {
          slug: 'gpt-5.4',
          display_name: 'GPT-5.4',
          visibility: 'list',
          priority: 1,
          default_reasoning_level: 'medium',
          supported_reasoning_levels: [
            { effort: 'low' },
            { effort: 'xhigh' },
            { effort: 'persistent' },
          ],
        },
      ],
    });
    expect(parseCodexModelsCache(modelsCache)).toEqual({
      models: [
        {
          value: 'gpt-5.4',
          label: 'GPT-5.4',
          supportedEfforts: ['low', 'xhigh', 'persistent'],
        },
        {
          value: 'gpt-5.3-codex',
          label: 'GPT-5.3 Codex',
          supportedEfforts: ['low', 'high'],
        },
      ],
      defaultEffort: 'medium',
    });
  });

  it('discovers live host capabilities, caches with TTL, dynamically registers discovered models, and falls back fast without hanging when agy probe is slow', async () => {
    const agyDir = path.join(tmpDir, '.gemini', 'antigravity-cli');
    const codexDir = path.join(tmpDir, '.codex');
    const claudeDir = path.join(tmpDir, '.claude');
    fs.mkdirSync(agyDir, { recursive: true });
    fs.mkdirSync(codexDir, { recursive: true });
    fs.mkdirSync(claudeDir, { recursive: true });

    fs.writeFileSync(
      path.join(agyDir, 'settings.json'),
      JSON.stringify({ trustedWorkspaces: ['/tmp'] }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(codexDir, 'config.toml'),
      'model = "gpt-5.4"\nmodel_reasoning_effort = "xhigh"\nsandbox_mode = "workspace-write"\napproval_policy = "never"\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(codexDir, 'models_cache.json'),
      JSON.stringify({
        models: [
          {
            slug: 'gpt-5.4',
            display_name: 'GPT-5.4',
            visibility: 'list',
            priority: 1,
            supported_reasoning_levels: ['low', 'medium', 'high', 'xhigh', 'persistent'],
          },
          {
            slug: 'custom-codex-lite',
            display_name: 'Custom Codex Lite',
            visibility: 'list',
            priority: 2,
            supported_reasoning_levels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
          },
        ],
      }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(claudeDir, 'settings.json'),
      JSON.stringify({
        env: {
          ANTHROPIC_MODEL: 'claude-sonnet-4-6',
          ANTHROPIC_CUSTOM_MODEL_OPTION: 'claude-sonnet-4-6',
          ANTHROPIC_CUSTOM_MODEL_OPTION_NAME: 'claude-sonnet-4-6 (200K)',
          CLAUDE_CODE_EFFORT_LEVEL: 'max',
        },
        permissions: { defaultMode: 'bypassPermissions' },
      }),
      'utf8',
    );

    let nowMs = 1_700_000_000_000;
    let agyProbeCalls = 0;

    const provider = new AgentCapabilitiesProvider({
      cacheTtlMs: 60_000,
      agyFastWaitMs: 50,
      agyHomeDir: agyDir,
      codexHomeDir: codexDir,
      claudeHomeDir: claudeDir,
      nowImpl: () => nowMs,
      discoverAgyModelsImpl: async () => {
        agyProbeCalls++;
        return [
          {
            value: 'gemini-2.5-pro',
            label: 'Gemini 2.5 Pro',
            supportedEfforts: ['low', 'medium', 'high', 'xhigh'],
          },
          {
            value: 'custom-live-router',
            label: 'Custom Live Router',
            supportedEfforts: [],
          },
        ];
      },
    });

    const first = await provider.getCapabilities();
    expect(agyProbeCalls).toBe(1);
    expect(Object.keys(first.capabilities).sort()).toEqual(
      ['antigravity', 'claude', 'codex', 'gemini', ANTIGRAVITY_DESKTOP_MCP_TARGET_ID].sort(),
    );
    expect(first.capabilities.antigravity?.models).toHaveLength(2);
    expect(first.capabilities.antigravity?.defaultModel).toBe('gemini-2.5-pro');
    expect(first.capabilities.antigravity?.defaultEffort).toBe('high');
    expect(first.capabilities.antigravity?.defaultMode).toBe('auto');
    expect(first.capabilities.antigravity?.efforts.map((e) => e.value)).toEqual([
      'low',
      'medium',
      'high',
      'xhigh',
    ]);
    expect(first.capabilities.antigravity?.modes.map((m) => m.value)).toEqual([
      'auto',
      'accept-edits',
      'plan',
      'default',
      'turbo',
    ]);
    expect(first.capabilities.antigravity?.workflows.map((w) => w.value)).toContain('/swarm');

    // Dynamically discovered fixed-effort Antigravity model and Codex cache model work immediately!
    expect(resolveAntigravityModelId('custom-live-router', 'xhigh')).toBe('custom-live-router');
    expect(
      buildCliOptionArgs('codex', { model: 'custom-codex-lite', effort: 'persistent' }, true),
    ).toEqual(['-m', 'custom-codex-lite', '-c', 'model_reasoning_effort="ultra"']);

    expect(first.capabilities.codex?.defaultModel).toBe('gpt-5.4');
    expect(first.capabilities.codex?.defaultEffort).toBe('xhigh');
    expect(first.capabilities.codex?.defaultMode).toBe('full-auto');
    expect(first.capabilities.codex?.workflows.map((w) => w.value)).toContain('/goal');

    // Claude discovers real env.ANTHROPIC_MODEL, env.CLAUDE_CODE_EFFORT_LEVEL, and bypassPermissions
    expect(first.capabilities.claude?.defaultModel).toBe('claude-sonnet-4-6');
    expect(first.capabilities.claude?.models[0]).toMatchObject({
      value: 'claude-sonnet-4-6',
      label: 'claude-sonnet-4-6 (200K)',
    });
    expect(first.capabilities.claude?.defaultEffort).toBe('max');
    expect(first.capabilities.claude?.defaultMode).toBe('turbo');
    expect(first.capabilities.claude?.modes.map((m) => m.value)).toEqual([
      'auto',
      'acceptEdits',
      'plan',
      'manual',
      'dontAsk',
      'turbo',
    ]);
    expect(first.capabilities.claude?.workflows.map((w) => w.value)).toEqual([
      '/plan',
      '/review',
      '/security-review',
    ]);

    // Gemini advertises ZERO dead effort controls and ZERO fake workflows
    expect(first.capabilities.gemini?.efforts).toEqual([]);
    expect(first.capabilities.gemini?.defaultEffort).toBeNull();
    expect(first.capabilities.gemini?.modes.map((m) => m.value)).toEqual([
      'default',
      'auto_edit',
      'plan',
      'turbo',
    ]);
    expect(first.capabilities.gemini?.defaultMode).toBe('default');
    expect(first.capabilities.gemini?.workflows).toEqual([]);

    // Antigravity Desktop MCP advertises ZERO fake modes/toggles & includes tier aliases
    const mcpSpec = first.capabilities[ANTIGRAVITY_DESKTOP_MCP_TARGET_ID];
    expect(mcpSpec?.modes).toEqual([]);
    expect(mcpSpec?.defaultMode).toBeNull();
    expect(mcpSpec?.toggles).toEqual([]);
    expect(mcpSpec?.models.map((m) => m.value)).toEqual([
      'gemini-2.5-pro',
      'custom-live-router',
      'pro',
      'flash',
      'flash_lite',
    ]);
    expect(mcpSpec?.workflows.map((w) => w.value)).toContain('/goal');

    // Within 60s TTL -> cached, no second probe
    nowMs += 30_000;
    const second = await provider.getCapabilities();
    expect(agyProbeCalls).toBe(1);
    expect(second.updatedAt).toBe(first.updatedAt);

    // Past 60s TTL -> refreshes
    nowMs += 35_000;
    const third = await provider.getCapabilities();
    expect(agyProbeCalls).toBe(2);
    expect(third.updatedAt).not.toBe(first.updatedAt);

    // Slow hanging agy probe returns built-in fallback rapidly without blocking
    const slowProvider = new AgentCapabilitiesProvider({
      agyFastWaitMs: 40,
      agyHomeDir: path.join(tmpDir, 'missing-agy'),
      codexHomeDir: path.join(tmpDir, 'missing-codex'),
      claudeHomeDir: path.join(tmpDir, 'missing-claude'),
      discoverAgyModelsImpl: () =>
        new Promise((resolve) => {
          const t = setTimeout(() => resolve([]), 5_000);
          t.unref?.();
        }),
    });
    const started = Date.now();
    const fallbackRes = await slowProvider.getCapabilities();
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(fallbackRes.capabilities.antigravity?.models.length).toBe(FALLBACK_AGY_MODELS.length);
    expect(fallbackRes.capabilities.antigravity?.defaultModel).toBe('gemini-2.5-pro');
    expect(fallbackRes.capabilities.antigravity?.defaultEffort).toBe('high');
    // Clean-machine fallback defaults (no local config files)
    expect(fallbackRes.capabilities.codex?.defaultMode).toBe('on-request');
    expect(fallbackRes.capabilities.claude?.defaultModel).toBe('opus');
    expect(fallbackRes.capabilities.claude?.defaultEffort).toBe('medium');
    expect(fallbackRes.capabilities.claude?.defaultMode).toBe('auto');
    expect(
      fallbackRes.capabilities[ANTIGRAVITY_DESKTOP_MCP_TARGET_ID]?.models.some(
        (m) => m.value === 'gemini-2.5-flash-lite',
      ),
    ).toBe(true);
  });
});
