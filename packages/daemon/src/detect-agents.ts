import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BUILT_IN_AGENT_PROFILES,
  type AgentProfile,
} from '@knotty/shared';

function isExecutableFile(candidatePath: string): boolean {
  try {
    const stat = fs.statSync(candidatePath);
    if (!stat.isFile()) {
      return false;
    }
    if (process.platform === 'win32') {
      return true;
    }
    fs.accessSync(candidatePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Builds an enriched PATH string that preserves the current PATH order while appending
 * common macOS/Unix tool directories (~/.local/bin, Homebrew, Node bin dir) so CLI agents
 * and tmux are discoverable even when the daemon is launched from a GUI app bundle.
 */
export function buildEnrichedPath(basePath: string | undefined = process.env.PATH): string {
  const existing = (basePath ?? '').split(path.delimiter).filter(Boolean);
  const extras =
    process.platform === 'win32'
      ? [path.dirname(process.execPath)]
      : [
          path.dirname(process.execPath),
          path.join(os.homedir(), '.local', 'bin'),
          '/opt/homebrew/bin',
          '/usr/local/bin',
          '/usr/bin',
          '/bin',
          '/usr/sbin',
          '/sbin',
        ];

  const seen = new Set<string>();
  const combined: string[] = [];
  for (const dir of [...existing, ...extras]) {
    if (dir && !seen.has(dir)) {
      seen.add(dir);
      combined.push(dir);
    }
  }
  return combined.join(path.delimiter);
}

/**
 * Resolves a CLI command (either an explicit path or a binary name on PATH)
 * to its executable path on disk, or null if unavailable.
 */
export function findExecutable(
  command: string,
  envPath: string | undefined = process.env.PATH,
): string | null {
  const trimmed = command.trim();
  if (!trimmed) {
    return null;
  }

  // Explicit path (absolute or relative)
  if (trimmed.includes('/') || trimmed.includes('\\')) {
    return isExecutableFile(trimmed) ? trimmed : null;
  }

  if (!envPath) {
    return null;
  }

  const dirs = envPath.split(path.delimiter).filter(Boolean);
  const extensions =
    process.platform === 'win32'
      ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
      : [''];

  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = path.join(dir, ext ? `${trimmed}${ext}` : trimmed);
      if (isExecutableFile(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}

/**
 * Checks whether a CLI command (either an explicit path or a binary name on PATH)
 * exists and is executable on the current host.
 */
export function isCommandAvailable(
  command: string,
  envPath: string | undefined = process.env.PATH,
): boolean {
  return findExecutable(command, envPath) !== null;
}

/**
 * Annotates agent profiles with a fresh runtime `detected` status based on PATH lookup.
 */
export function detectInstalledAgents(
  profiles: readonly AgentProfile[] = BUILT_IN_AGENT_PROFILES,
  envPath: string | undefined = process.env.PATH,
): AgentProfile[] {
  return profiles.map((profile) => ({
    ...profile,
    argsTemplate: [...profile.argsTemplate],
    ...(profile.interactiveArgsTemplate
      ? { interactiveArgsTemplate: [...profile.interactiveArgsTemplate] }
      : {}),
    detected: isCommandAvailable(profile.command, envPath),
  }));
}
