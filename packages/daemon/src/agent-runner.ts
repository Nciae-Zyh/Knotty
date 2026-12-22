import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_DAEMON_URL,
  buildMcpHttpUrl,
  formatPromptWithWorkflow,
  renderArgsTemplate,
  type AgentLaunchOptions,
  type AgentProfile,
  type AgentRun,
  type AgentTarget,
  type Task,
} from '@knotty/shared';
import { buildCliOptionArgs } from './agent-capabilities.js';
import { buildEnrichedPath } from './detect-agents.js';
import { badRequest, conflict, notFound } from './errors.js';
import type { KnottyStore } from './store.js';

export interface AgentRunnerUrls {
  daemonUrl: string;
  mcpHttpUrl: string;
}

export interface AgentRunnerOptions {
  store: KnottyStore;
  getUrls?: () => AgentRunnerUrls;
  killGraceMs?: number;
}

export interface CliDispatchOptions {
  agentTarget?: Extract<AgentTarget, { kind: 'cli' }>;
  agentOptions?: AgentLaunchOptions | null;
  workingDir?: string | null;
  promptOverride?: string;
  followUpPrompt?: string;
  resumeSessionId?: string | null;
  freshSession?: boolean;
}

export interface CliControlResult {
  run: AgentRun;
  task: Task;
}

interface ActiveCliProcess {
  runId: string;
  taskId: string;
  profile: AgentProfile;
  child: ChildProcess;
  detached: boolean;
  paused: boolean;
  cancelled: boolean;
  finalized: boolean;
  killTimer: ReturnType<typeof setTimeout> | null;
  stderrTail: string[];
  exitPromise: Promise<void>;
  resolveExit: () => void;
}

const MAX_STDERR_TAIL_LINES = 8;

function sendSignalToProcess(
  active: ActiveCliProcess,
  signal: NodeJS.Signals,
): boolean {
  const pid = active.child.pid;
  if (!pid) {
    return false;
  }

  if (active.detached && process.platform !== 'win32') {
    try {
      process.kill(-pid, signal);
      return true;
    } catch {
      // Fallback to direct child signal if process group already gone.
    }
  }

  try {
    return active.child.kill(signal);
  } catch {
    return false;
  }
}

export function expandHomeDir(inputPath: string): string {
  if (inputPath === '~') {
    return os.homedir();
  }
  if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return inputPath;
}

export function resolveValidatedWorkingDir(
  task: Task,
  defaultWorkingDir: string,
  workingDirOverride?: string | null,
): string {
  const candidate =
    workingDirOverride?.trim() ||
    task.workingDir?.trim() ||
    defaultWorkingDir.trim() ||
    process.cwd();

  const resolved = path.resolve(expandHomeDir(candidate));
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw badRequest(
      `Working directory does not exist: ${resolved}`,
      'INVALID_WORKDIR',
    );
  }

  if (!stat.isDirectory()) {
    throw badRequest(
      `Working directory path is not a directory: ${resolved}`,
      'INVALID_WORKDIR',
    );
  }

  return resolved;
}

export function buildPromptForProfile(
  profile: AgentProfile,
  task: Task,
  promptOverride?: string,
): string {
  if (promptOverride !== undefined && promptOverride.trim().length > 0) {
    return promptOverride;
  }
  const desc = task.description.trim();
  if (profile.id === 'shell') {
    return desc.length > 0 ? desc : task.title;
  }
  return desc.length > 0 ? `${task.title}\n\n${desc}` : task.title;
}

export class AgentRunner {
  private readonly store: KnottyStore;
  private readonly getUrls: () => AgentRunnerUrls;
  private readonly killGraceMs: number;

  private activeByRunId = new Map<string, ActiveCliProcess>();
  private activeRunIdByTaskId = new Map<string, string>();

  constructor(options: AgentRunnerOptions) {
    this.store = options.store;
    this.getUrls =
      options.getUrls ??
      (() => ({
        daemonUrl: DEFAULT_DAEMON_URL,
        mcpHttpUrl: buildMcpHttpUrl(DEFAULT_DAEMON_URL),
      }));
    this.killGraceMs = options.killGraceMs ?? 2_000;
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

  private findActive(runOrTaskId: string): ActiveCliProcess | undefined {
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

  private resolveWorkingDir(
    task: Task,
    workingDirOverride?: string | null,
  ): string {
    return resolveValidatedWorkingDir(
      task,
      this.store.getSettings().defaultWorkingDir,
      workingDirOverride,
    );
  }

  dispatchTask(taskId: string, options: CliDispatchOptions = {}): CliControlResult {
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

    if (this.activeRunIdByTaskId.has(taskId)) {
      throw conflict(
        `Task ${taskId} already has an active CLI run`,
        'RUN_ALREADY_ACTIVE',
      );
    }

    const profile = this.store.getAgentProfile(target.profileId);
    if (!profile) {
      throw notFound(
        `Agent profile not found: ${target.profileId}`,
        'PROFILE_NOT_FOUND',
      );
    }

    const workingDir = this.resolveWorkingDir(task, options.workingDir);
    const effectiveOptions =
      options.agentOptions !== undefined
        ? options.agentOptions
        : (task.agentOptions ?? null);
    const freshSession = options.freshSession === true;
    const explicitFollowUp =
      options.followUpPrompt?.trim() || options.promptOverride?.trim() || '';
    const effectiveResumeSessionId = freshSession
      ? null
      : options.resumeSessionId !== undefined
        ? options.resumeSessionId?.trim() || null
        : task.resumeSessionId?.trim() &&
            (task.sessionProfileId == null || task.sessionProfileId === profile.id)
          ? task.resumeSessionId.trim()
          : null;

    const rawPrompt = effectiveResumeSessionId
      ? explicitFollowUp ||
        task.description.trim() ||
        task.title
      : buildPromptForProfile(
          profile,
          task,
          explicitFollowUp || undefined,
        );
    const prompt = formatPromptWithWorkflow(rawPrompt, effectiveOptions?.workflow);
    const { daemonUrl, mcpHttpUrl } = this.getUrls();

    const optionArgs = buildCliOptionArgs(profile.id, effectiveOptions, false);
    let argsTemplate = [...profile.argsTemplate];
    // Avoid duplicate `--mode` flag when antigravity has an explicit permissionMode override.
    if (
      profile.id === 'antigravity' &&
      effectiveOptions?.permissionMode &&
      argsTemplate.length >= 2 &&
      argsTemplate[0] === '--mode'
    ) {
      argsTemplate = argsTemplate.slice(2);
    }

    const renderedTemplateArgs = renderArgsTemplate(argsTemplate, {
      prompt,
      workdir: workingDir,
      task_id: task.id,
      task_title: task.title,
      mcp_url: mcpHttpUrl,
    });

    let args: string[];
    if (effectiveResumeSessionId) {
      const normalizedProfileId = profile.id.trim().toLowerCase();
      if (normalizedProfileId === 'codex') {
        // Empirically verified on codex-cli 0.179.0: global flags (-m, -c, --approve-for-me, -a, -s)
        // MUST precede `exec resume --skip-git-repo-check <SESSION_ID> <PROMPT>`.
        args = [
          ...optionArgs,
          'exec',
          'resume',
          '--skip-git-repo-check',
          effectiveResumeSessionId,
          prompt,
        ];
      } else if (
        normalizedProfileId === 'claude' ||
        normalizedProfileId === 'antigravity'
      ) {
        // Empirically verified: `claude [opts] --resume <id> -p <prompt>` &
        // `agy [opts] --resume <id> [--mode auto] -p <prompt>`.
        args = [
          ...optionArgs,
          '--resume',
          effectiveResumeSessionId,
          ...renderedTemplateArgs,
        ];
      } else {
        args = [...optionArgs, ...renderedTemplateArgs];
      }
    } else {
      args = [...optionArgs, ...renderedTemplateArgs];
    }

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: buildEnrichedPath(process.env.PATH),
      KNOTTY_TASK_ID: task.id,
      KNOTTY_TASK_TITLE: task.title,
      KNOTTY_WORKDIR: workingDir,
      KNOTTY_DAEMON_URL: daemonUrl,
      KNOTTY_MCP_URL: mcpHttpUrl,
      ...(effectiveResumeSessionId
        ? { KNOTTY_RESUME_SESSION_ID: effectiveResumeSessionId }
        : {}),
    };

    const runId = crypto.randomUUID();
    const now = new Date().toISOString();
    const detached = process.platform !== 'win32';

    const child = spawn(profile.command, args, {
      cwd: workingDir,
      env,
      // Non-interactive CLIs (codex exec, claude -p, agy -p, gemini -p) wait for EOF
      // if stdin is an open non-TTY pipe. Close stdin ('ignore' = /dev/null) unless
      // the profile explicitly declares supportsStdin: true.
      stdio: [profile.supportsStdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      detached,
    });

    // Guard against unhandled EPIPE errors when writing to a closing stdin.
    child.stdin?.on('error', () => {
      // Handled gracefully in steer() or on process exit.
    });

    let resolveExit!: () => void;
    const exitPromise = new Promise<void>((resolve) => {
      resolveExit = resolve;
    });

    const active: ActiveCliProcess = {
      runId,
      taskId: task.id,
      profile,
      child,
      detached,
      paused: false,
      cancelled: false,
      finalized: false,
      killTimer: null,
      stderrTail: [],
      exitPromise,
      resolveExit,
    };

    this.activeByRunId.set(runId, active);
    this.activeRunIdByTaskId.set(task.id, runId);

    const run = this.store.addRun({
      id: runId,
      taskId: task.id,
      targetKind: 'cli',
      targetId: profile.id,
      workingDir,
      pid: child.pid ?? null,
      status: 'running',
      startedAt: now,
      endedAt: null,
      exitCode: null,
      error: null,
      tmuxSession: null,
      tmuxWindowId: null,
      tmuxWindowName: null,
      tmuxPaneId: null,
      resumeSessionId: effectiveResumeSessionId,
      sessionProfileId: effectiveResumeSessionId ? profile.id : null,
      sessionBoundAt: effectiveResumeSessionId
        ? (task.sessionBoundAt ?? now)
        : null,
    });

    const updatedTask = this.store.updateTask(task.id, {
      agentTarget: target,
      ...(options.agentOptions !== undefined
        ? { agentOptions: options.agentOptions }
        : {}),
      ...(freshSession
        ? {
            resumeSessionId: null,
            sessionProfileId: null,
            sessionBoundAt: null,
          }
        : effectiveResumeSessionId
          ? {
              resumeSessionId: effectiveResumeSessionId,
              sessionProfileId: profile.id,
              sessionBoundAt: task.sessionBoundAt ?? now,
            }
          : options.resumeSessionId !== undefined
            ? {
                resumeSessionId: null,
                sessionProfileId: null,
                sessionBoundAt: null,
              }
            : {}),
      initialPromptDispatched: true,
      agentActivity: 'working',
      agentActivityDetail: effectiveResumeSessionId
        ? `Resuming ${profile.name} session in ${path.basename(workingDir) || workingDir}`
        : `Running ${profile.name} in ${path.basename(workingDir) || workingDir}`,
      agentActivityUpdatedAt: now,
      workingDir,
      status: 'in_progress',
      activeRunId: runId,
      completedAt: null,
      progressNote: effectiveResumeSessionId
        ? `Resuming ${profile.name} session in ${path.basename(workingDir) || workingDir}`
        : `Running ${profile.name} in ${path.basename(workingDir) || workingDir}`,
    });

    const optionHint =
      optionArgs.length > 0 ? ` [${optionArgs.join(' ')}]` : '';
    this.store.appendLog({
      runId,
      taskId: task.id,
      stream: 'system',
      text: `Started ${profile.name} (${profile.command}${optionHint}) in ${workingDir}`,
    });

    let stdoutBuffer = '';
    let stderrBuffer = '';

    const flushLines = (
      buffer: string,
      stream: 'stdout' | 'stderr',
      flushRemaining: boolean,
    ): string => {
      const normalized = buffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      const parts = normalized.split('\n');
      const remainder = flushRemaining ? '' : (parts.pop() ?? '');

      for (const line of parts) {
        if (flushRemaining && line.length === 0) {
          continue;
        }
        if (stream === 'stderr' && line.trim().length > 0) {
          active.stderrTail.push(line.trim());
          if (active.stderrTail.length > MAX_STDERR_TAIL_LINES) {
            active.stderrTail.shift();
          }
        }
        this.store.appendLog({
          runId,
          taskId: task.id,
          stream,
          text: line,
        });
      }

      return remainder;
    };

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdoutBuffer = flushLines(stdoutBuffer + chunk, 'stdout', false);
    });

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderrBuffer = flushLines(stderrBuffer + chunk, 'stderr', false);
    });

    const cleanupActive = () => {
      if (active.killTimer) {
        clearTimeout(active.killTimer);
        active.killTimer = null;
      }
      this.activeByRunId.delete(runId);
      if (this.activeRunIdByTaskId.get(task.id) === runId) {
        this.activeRunIdByTaskId.delete(task.id);
      }
      active.resolveExit();
    };

    const finalize = (
      exitCode: number | null,
      signal: NodeJS.Signals | null,
      spawnError?: Error,
    ) => {
      if (active.finalized) {
        return;
      }
      active.finalized = true;

      if (stdoutBuffer.length > 0) {
        stdoutBuffer = flushLines(stdoutBuffer, 'stdout', true);
      }
      if (stderrBuffer.length > 0) {
        stderrBuffer = flushLines(stderrBuffer, 'stderr', true);
      }

      cleanupActive();
      const endedAt = new Date().toISOString();
      const currentTask = this.store.getTask(task.id);

      if (spawnError) {
        const message = `Failed to spawn ${profile.command}: ${spawnError.message}`;
        this.store.appendLog({
          runId,
          taskId: task.id,
          stream: 'stderr',
          text: message,
        });
        this.store.updateRun(runId, {
          status: 'failed',
          endedAt,
          exitCode: null,
          error: message,
        });
        if (currentTask) {
          this.store.updateTask(task.id, {
            status: 'failed',
            activeRunId: currentTask.activeRunId === runId ? null : currentTask.activeRunId,
            agentActivity: 'turn_completed',
            agentActivityDetail: message,
            agentActivityUpdatedAt: endedAt,
            progressNote: message,
          });
        }
        return;
      }

      if (active.cancelled) {
        this.store.appendLog({
          runId,
          taskId: task.id,
          stream: 'system',
          text: `Process terminated after cancel (code=${exitCode ?? 'null'}, signal=${signal ?? 'none'})`,
        });
        this.store.updateRun(runId, {
          status: 'cancelled',
          endedAt,
          exitCode,
          error: null,
        });
        if (currentTask && currentTask.activeRunId === runId) {
          this.store.updateTask(task.id, {
            status: 'pending',
            activeRunId: null,
            agentActivity: 'idle',
            agentActivityDetail: null,
            agentActivityUpdatedAt: endedAt,
            progressNote: 'Cancelled by user',
          });
        }
        return;
      }

      if (exitCode === 0) {
        this.store.appendLog({
          runId,
          taskId: task.id,
          stream: 'system',
          text: `${profile.name} exited with code 0 — knot tied`,
        });
        this.store.updateRun(runId, {
          status: 'completed',
          endedAt,
          exitCode: 0,
          error: null,
        });
        if (currentTask) {
          const keepCustomNote =
            currentTask.progressNote &&
            !currentTask.progressNote.startsWith('Running ');
          const finalNote = keepCustomNote
            ? currentTask.progressNote
            : `Completed by ${profile.name}`;
          this.store.updateTask(task.id, {
            status: 'completed',
            progress: 100,
            completedAt: endedAt,
            activeRunId: currentTask.activeRunId === runId ? null : currentTask.activeRunId,
            agentActivity: 'turn_completed',
            agentActivityDetail: finalNote,
            agentActivityUpdatedAt: endedAt,
            progressNote: finalNote,
          });
        }
        return;
      }

      const stderrSummary =
        active.stderrTail.length > 0
          ? active.stderrTail.slice(-2).join(' | ').slice(0, 240)
          : null;
      const exitDetail =
        exitCode !== null
          ? `Exited with code ${exitCode}`
          : `Terminated by signal ${signal ?? 'unknown'}`;
      const errorSummary = stderrSummary ? `${exitDetail}: ${stderrSummary}` : exitDetail;

      this.store.appendLog({
        runId,
        taskId: task.id,
        stream: 'system',
        text: `${profile.name} failed (${errorSummary})`,
      });
      this.store.updateRun(runId, {
        status: 'failed',
        endedAt,
        exitCode,
        error: errorSummary,
      });
      if (currentTask) {
        this.store.updateTask(task.id, {
          status: 'failed',
          activeRunId: currentTask.activeRunId === runId ? null : currentTask.activeRunId,
          agentActivity: 'turn_completed',
          agentActivityDetail: errorSummary,
          agentActivityUpdatedAt: endedAt,
          progressNote: errorSummary,
        });
      }
    };

    child.on('error', (err) => {
      finalize(null, null, err);
    });

    child.on('close', (code, signal) => {
      finalize(code, signal);
    });

    return {
      run,
      task: updatedTask,
    };
  }

  pause(runOrTaskId: string): CliControlResult {
    const active = this.findActive(runOrTaskId);
    if (!active) {
      throw notFound(
        `No active CLI run found for: ${runOrTaskId}`,
        'ACTIVE_RUN_NOT_FOUND',
      );
    }

    if (!active.paused) {
      if (process.platform === 'win32') {
        this.store.appendLog({
          runId: active.runId,
          taskId: active.taskId,
          stream: 'system',
          text: 'SIGSTOP is unavailable on Windows; marked run paused logically',
        });
      } else {
        const signalled = sendSignalToProcess(active, 'SIGSTOP');
        if (!signalled) {
          throw conflict('Failed to send SIGSTOP to process', 'SIGNAL_FAILED');
        }
        this.store.appendLog({
          runId: active.runId,
          taskId: active.taskId,
          stream: 'system',
          text: 'Process paused (SIGSTOP)',
        });
      }
      active.paused = true;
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
        `No active CLI run found for: ${runOrTaskId}`,
        'ACTIVE_RUN_NOT_FOUND',
      );
    }

    if (active.paused) {
      if (process.platform !== 'win32') {
        const signalled = sendSignalToProcess(active, 'SIGCONT');
        if (!signalled) {
          throw conflict('Failed to send SIGCONT to process', 'SIGNAL_FAILED');
        }
        this.store.appendLog({
          runId: active.runId,
          taskId: active.taskId,
          stream: 'system',
          text: 'Process resumed (SIGCONT)',
        });
      }
      active.paused = false;
    }

    const run = this.store.updateRun(active.runId, { status: 'running' });
    const task = this.store.updateTask(active.taskId, {
      status: 'in_progress',
      progressNote: `Running ${active.profile.name}`,
    });

    return { run, task };
  }

  steer(runOrTaskId: string, instruction: string): CliControlResult {
    const trimmed = instruction.trim();
    if (!trimmed) {
      throw badRequest('Steering instruction must not be empty', 'EMPTY_STEER');
    }

    const active = this.findActive(runOrTaskId);
    if (!active) {
      throw notFound(
        `No active CLI run found for: ${runOrTaskId}`,
        'ACTIVE_RUN_NOT_FOUND',
      );
    }

    this.store.appendLog({
      runId: active.runId,
      taskId: active.taskId,
      stream: 'steer',
      text: trimmed,
    });

    const stdin = active.child.stdin;
    if (stdin && !stdin.destroyed && stdin.writable && !stdin.writableEnded) {
      const payload = instruction.endsWith('\n') ? instruction : `${instruction}\n`;
      try {
        stdin.write(payload, 'utf8', (err) => {
          if (err && !active.finalized) {
            this.store.appendLog({
              runId: active.runId,
              taskId: active.taskId,
              stream: 'system',
              text: `Could not deliver steering instruction to stdin (${err.message})`,
            });
          }
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.store.appendLog({
          runId: active.runId,
          taskId: active.taskId,
          stream: 'system',
          text: `Steering instruction recorded, but stdin write failed (${msg})`,
        });
      }
    } else {
      this.store.appendLog({
        runId: active.runId,
        taskId: active.taskId,
        stream: 'system',
        text: 'Steering instruction recorded, but agent stdin is closed/not writable',
      });
    }

    const run = this.store.getRun(active.runId)!;
    const task = this.store.updateTask(active.taskId, {
      progressNote: `Steered: ${trimmed.slice(0, 120)}`,
    });

    return { run, task };
  }

  cancel(runOrTaskId: string): CliControlResult {
    const active = this.findActive(runOrTaskId);
    if (!active) {
      throw notFound(
        `No active CLI run found for: ${runOrTaskId}`,
        'ACTIVE_RUN_NOT_FOUND',
      );
    }

    active.cancelled = true;
    const now = new Date().toISOString();

    this.store.appendLog({
      runId: active.runId,
      taskId: active.taskId,
      stream: 'system',
      text: 'Cancellation requested (SIGTERM)',
    });

    // On POSIX, a SIGSTOP'd process cannot process SIGTERM until woken with SIGCONT.
    if (active.paused && process.platform !== 'win32') {
      sendSignalToProcess(active, 'SIGCONT');
      active.paused = false;
    }

    sendSignalToProcess(active, 'SIGTERM');

    if (!active.killTimer) {
      active.killTimer = setTimeout(() => {
        if (!active.finalized) {
          this.store.appendLog({
            runId: active.runId,
            taskId: active.taskId,
            stream: 'system',
            text: 'Process did not exit after SIGTERM; forcing SIGKILL',
          });
          sendSignalToProcess(active, 'SIGKILL');
        }
      }, this.killGraceMs);
    }

    const run = this.store.updateRun(active.runId, {
      status: 'cancelled',
      endedAt: now,
    });
    const task = this.store.updateTask(active.taskId, {
      status: 'pending',
      activeRunId: null,
      progressNote: 'Cancelled by user',
    });

    return { run, task };
  }

  async shutdown(): Promise<void> {
    const activeList = [...this.activeByRunId.values()];
    if (activeList.length === 0) {
      return;
    }

    for (const active of activeList) {
      active.cancelled = true;
      if (active.paused && process.platform !== 'win32') {
        sendSignalToProcess(active, 'SIGCONT');
        active.paused = false;
      }
      sendSignalToProcess(active, 'SIGTERM');
      if (active.killTimer) {
        clearTimeout(active.killTimer);
      }
      active.killTimer = setTimeout(() => {
        if (!active.finalized) {
          sendSignalToProcess(active, 'SIGKILL');
        }
      }, Math.min(this.killGraceMs, 500));
    }

    const waitAll = Promise.all(activeList.map((active) => active.exitPromise));
    const maxWaitMs = Math.min(this.killGraceMs, 500) + 1_000;
    await Promise.race([
      waitAll,
      new Promise<void>((resolve) => {
        setTimeout(() => {
          for (const active of activeList) {
            if (!active.finalized) {
              sendSignalToProcess(active, 'SIGKILL');
            }
          }
          resolve();
        }, maxWaitMs);
      }),
    ]);

    for (const active of activeList) {
      if (active.killTimer) {
        clearTimeout(active.killTimer);
        active.killTimer = null;
      }
    }
  }
}
