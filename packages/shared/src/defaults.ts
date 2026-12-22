import type { AgentProfile } from './types/agent.js';
import type { AppearanceSettings } from './types/settings.js';
import type { AppStateSnapshot } from './types/snapshot.js';

export const DEFAULT_APPEARANCE_SETTINGS: Readonly<AppearanceSettings> = Object.freeze({
  cordOpacity: 0.85,
  panelOpacity: 0.88,
  hoverOpacityBoost: true,
  hoverOpacityTarget: 0.96,
  dockEdge: 'right',
  cordX: null,
  cordY: 28,
  soundEnabled: true,
  knotLayout: 'settled-bottom',
  theme: 'light',
  globalShortcut: 'CommandOrControl+Shift+K',
  defaultWorkingDir: '',
  executionMode: 'tmux',
  panelWidthMode: 'wide',
  language: 'en',
});

export function createDefaultAppearanceSettings(
  defaultWorkingDir = '',
): AppearanceSettings {
  return {
    ...DEFAULT_APPEARANCE_SETTINGS,
    defaultWorkingDir,
  };
}

export const BUILT_IN_AGENT_PROFILES: readonly AgentProfile[] = Object.freeze([
  {
    id: 'antigravity',
    name: 'Antigravity (agy)',
    command: 'agy',
    argsTemplate: ['--mode', 'auto', '-p', '{{prompt}}'],
    interactiveArgsTemplate: [],
    description:
      'Google Antigravity CLI (shares account, MCP, and conversations with Antigravity Desktop)',
    supportsStdin: false,
    builtIn: true,
  },
  {
    id: 'claude',
    name: 'Claude Code',
    command: 'claude',
    argsTemplate: ['-p', '{{prompt}}'],
    interactiveArgsTemplate: [],
    description: 'Anthropic Claude Code CLI (interactive tmux TUI or non-interactive print mode)',
    supportsStdin: false,
    builtIn: true,
  },
  {
    id: 'codex',
    name: 'OpenAI Codex',
    command: 'codex',
    argsTemplate: ['exec', '--skip-git-repo-check', '{{prompt}}'],
    interactiveArgsTemplate: [],
    description: 'OpenAI Codex CLI (interactive tmux TUI or non-interactive exec mode)',
    supportsStdin: false,
    builtIn: true,
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    command: 'gemini',
    argsTemplate: ['-p', '{{prompt}}'],
    interactiveArgsTemplate: [],
    description: 'Google Gemini CLI (interactive tmux TUI or non-interactive prompt mode)',
    supportsStdin: false,
    builtIn: true,
  },
  {
    id: 'aider',
    name: 'Aider',
    command: 'aider',
    argsTemplate: ['--yes-always', '--message', '{{prompt}}'],
    interactiveArgsTemplate: [],
    description: 'Aider AI pair programming CLI (interactive tmux session or non-interactive message mode)',
    supportsStdin: false,
    builtIn: true,
  },
  {
    id: 'shell',
    name: 'Shell Command',
    command: '/bin/sh',
    argsTemplate: ['-lc', '{{prompt}}'],
    description:
      'Direct POSIX shell command runner (works out-of-the-box for shell tasks & testing)',
    supportsStdin: true,
    builtIn: true,
  },
]);

export function createDefaultAgentProfiles(): AgentProfile[] {
  return BUILT_IN_AGENT_PROFILES.map((profile) => ({
    ...profile,
    argsTemplate: [...profile.argsTemplate],
    ...(profile.interactiveArgsTemplate
      ? { interactiveArgsTemplate: [...profile.interactiveArgsTemplate] }
      : {}),
  }));
}

export function createEmptyAppStateSnapshot(defaultWorkingDir = ''): AppStateSnapshot {
  return {
    tasks: [],
    workspaces: [],
    settings: createDefaultAppearanceSettings(defaultWorkingDir),
    agentProfiles: createDefaultAgentProfiles(),
    runs: [],
    connectedAgents: [],
    commands: [],
  };
}
