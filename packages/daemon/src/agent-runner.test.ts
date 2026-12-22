import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentLogEntry } from '@knotty/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentRunner } from './agent-runner.js';
import { KnottyStore } from './store.js';

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 5_000,
  intervalMs = 25,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

describe('AgentRunner (real local CLI processes)', () => {
  let tmpDir: string;
  let workDir: string;
  let store: KnottyStore;
  let runner: AgentRunner;

  beforeEach(() => {
    tmpDir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'knotty-runner-test-')),
    );
    workDir = path.join(tmpDir, 'project-alpha');
    fs.mkdirSync(workDir, { recursive: true });

    store = new KnottyStore({
      statePath: path.join(tmpDir, 'state.json'),
    });
    runner = new AgentRunner({
      store,
      getUrls: () => ({
        daemonUrl: 'http://127.0.0.1:47891',
        mcpHttpUrl: 'http://127.0.0.1:47891/mcp',
      }),
      killGraceMs: 400,
    });
  });

  afterEach(async () => {
    await runner.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('spawns a real shell agent in task workingDir, streams stdout/env, and auto-ties knot on exit 0', async () => {
    const streamedLogs: AgentLogEntry[] = [];
    store.onEvent((event) => {
      if (event.type === 'run.log') {
        streamedLogs.push(event.payload);
      }
    });

    const task = store.createTask({
      title: 'Check working directory & env',
      description: 'pwd && echo "TASK=$KNOTTY_TASK_ID" && echo "WORKDIR=$KNOTTY_WORKDIR"',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'shell' },
    });

    const { run } = runner.dispatchTask(task.id);
    expect(run.status).toBe('running');
    expect(run.workingDir).toBe(workDir);
    expect(run.pid).toBeGreaterThan(0);

    await waitFor(() => store.getRun(run.id)?.status === 'completed');

    const finalTask = store.getTask(task.id)!;
    expect(finalTask.status).toBe('completed');
    expect(finalTask.progress).toBe(100);
    expect(finalTask.completedAt).not.toBeNull();
    expect(finalTask.activeRunId).toBeNull();

    const stdoutLines = streamedLogs
      .filter((entry) => entry.stream === 'stdout')
      .map((entry) => entry.text);
    expect(stdoutLines).toContain(workDir);
    expect(stdoutLines).toContain(`TASK=${task.id}`);
    expect(stdoutLines).toContain(`WORKDIR=${workDir}`);
  });

  it('rejects dispatch when workingDir does not exist or is a file', () => {
    const filePath = path.join(tmpDir, 'not-a-dir.txt');
    fs.writeFileSync(filePath, 'hello', 'utf8');

    const missingTask = store.createTask({
      title: 'Missing dir',
      description: 'pwd',
      workingDir: path.join(tmpDir, 'does-not-exist'),
      agentTarget: { kind: 'cli', profileId: 'shell' },
    });

    expect(() => runner.dispatchTask(missingTask.id)).toThrow(/does not exist/i);

    const fileTask = store.createTask({
      title: 'File as dir',
      description: 'pwd',
      workingDir: filePath,
      agentTarget: { kind: 'cli', profileId: 'shell' },
    });

    expect(() => runner.dispatchTask(fileTask.id)).toThrow(/not a directory/i);
  });

  it('supports SIGSTOP pause, SIGCONT resume, and stdin steering on a live process', async () => {
    const task = store.createTask({
      title: 'Interactive steering & pause',
      description:
        'echo "READY"; while IFS= read -r line; do echo "ECHO:$line"; if [ "$line" = "finish" ]; then exit 0; fi; done',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'shell' },
    });

    const { run } = runner.dispatchTask(task.id);

    await waitFor(() =>
      store.getRunLogs(run.id).some((l) => l.stream === 'stdout' && l.text === 'READY'),
    );

    // Pause process with SIGSTOP
    const paused = runner.pause(run.id);
    expect(paused.run.status).toBe('paused');
    expect(paused.task.status).toBe('paused');

    // Steer while paused — kernel buffers stdin until SIGCONT!
    runner.steer(run.id, 'alpha-directive');
    expect(
      store
        .getRunLogs(run.id)
        .some((l) => l.stream === 'steer' && l.text === 'alpha-directive'),
    ).toBe(true);

    // Give a brief window to confirm paused process has NOT echoed yet
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(
      store
        .getRunLogs(run.id)
        .some((l) => l.stream === 'stdout' && l.text === 'ECHO:alpha-directive'),
    ).toBe(false);

    // Resume with SIGCONT -> process reads buffered stdin and echoes it!
    const resumed = runner.resume(task.id);
    expect(resumed.run.status).toBe('running');
    expect(resumed.task.status).toBe('in_progress');

    await waitFor(() =>
      store
        .getRunLogs(run.id)
        .some((l) => l.stream === 'stdout' && l.text === 'ECHO:alpha-directive'),
    );

    // Send final steering command to exit 0 cleanly
    runner.steer(task.id, 'finish');
    await waitFor(() => store.getRun(run.id)?.status === 'completed');

    const finalTask = store.getTask(task.id)!;
    expect(finalTask.status).toBe('completed');
    expect(finalTask.progress).toBe(100);
  });

  it('cancels a long-running process cleanly and resets task to pending', async () => {
    const task = store.createTask({
      title: 'Long running sleeper',
      description: 'echo "STARTED"; sleep 30',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'shell' },
    });

    const { run } = runner.dispatchTask(task.id);
    await waitFor(() =>
      store.getRunLogs(run.id).some((l) => l.stream === 'stdout' && l.text === 'STARTED'),
    );

    const cancelled = runner.cancel(task.id);
    expect(cancelled.run.status).toBe('cancelled');
    expect(cancelled.task.status).toBe('pending');
    expect(cancelled.task.activeRunId).toBeNull();

    await waitFor(() => !runner.hasActiveRun(run.id));
    expect(store.getRun(run.id)?.status).toBe('cancelled');
    expect(store.getTask(task.id)?.status).toBe('pending');
  });

  it('marks run and task failed with stderr summary on non-zero exit', async () => {
    const task = store.createTask({
      title: 'Failing shell task',
      description: 'echo "boom-from-stderr" >&2; exit 42',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'shell' },
    });

    const { run } = runner.dispatchTask(task.id);
    await waitFor(() => store.getRun(run.id)?.status === 'failed');

    const finalRun = store.getRun(run.id)!;
    expect(finalRun.exitCode).toBe(42);
    expect(finalRun.error).toContain('boom-from-stderr');

    const finalTask = store.getTask(task.id)!;
    expect(finalTask.status).toBe('failed');
    expect(finalTask.activeRunId).toBeNull();
    expect(finalTask.progressNote).toContain('boom-from-stderr');
  });

  it('expands leading ~ and ~/ in workingDir to os.homedir()', async () => {
    const homeDir = fs.realpathSync(os.homedir());
    const task = store.createTask({
      title: 'Tilde home dir expansion',
      description: 'pwd',
      workingDir: '~',
      agentTarget: { kind: 'cli', profileId: 'shell' },
    });

    const { run } = runner.dispatchTask(task.id);
    expect(run.workingDir).toBe(homeDir);
    await waitFor(() => store.getRun(run.id)?.status === 'completed');

    const stdoutLines = store
      .getRunLogs(run.id)
      .filter((entry) => entry.stream === 'stdout')
      .map((entry) => entry.text);
    expect(stdoutLines).toContain(homeDir);

    // Also verify ~/subdir form
    const relSubdir = fs.mkdtempSync(path.join(homeDir, '.knotty-tilde-test-'));
    try {
      const subName = path.basename(relSubdir);
      const subTask = store.createTask({
        title: 'Tilde subdir expansion',
        description: 'pwd',
        workingDir: `~/${subName}`,
        agentTarget: { kind: 'cli', profileId: 'shell' },
      });
      const { run: subRun } = runner.dispatchTask(subTask.id);
      expect(subRun.workingDir).toBe(fs.realpathSync(relSubdir));
      await waitFor(() => store.getRun(subRun.id)?.status === 'completed');
    } finally {
      fs.rmSync(relSubdir, { recursive: true, force: true });
    }
  });

  it('closes stdin (stdio ignore = /dev/null) for supportsStdin: false profiles so codex/claude-style CLIs never hang waiting for EOF, and merges title + description', async () => {
    const probeScript = path.join(tmpDir, 'eof-probe.sh');
    fs.writeFileSync(
      probeScript,
      [
        '#!/bin/sh',
        '# Reads stdin to EOF just like `codex exec` / `claude -p` do when stdin is piped.',
        'stdin_content=$(cat)',
        'echo "STDIN_BYTES=${#stdin_content}"',
        'printf "MERGED_PROMPT:%s\\n" "$1"',
      ].join('\n'),
      { mode: 0o755 },
    );

    store.createAgentProfile({
      id: 'codex-like',
      name: 'Codex-like Non-Interactive CLI',
      command: probeScript,
      argsTemplate: ['{{prompt}}'],
      supportsStdin: false,
    });

    const task = store.createTask({
      title: 'Audit repository',
      description: 'Run read-only checks in this workspace',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'codex-like' },
    });

    const startedAt = Date.now();
    const { run } = runner.dispatchTask(task.id);
    expect(run.tmuxSession).toBeNull();
    expect(run.tmuxWindowId).toBeNull();

    await waitFor(() => store.getRun(run.id)?.status === 'completed', 3_000);
    expect(Date.now() - startedAt).toBeLessThan(3_000);

    const stdoutLines = store
      .getRunLogs(run.id)
      .filter((entry) => entry.stream === 'stdout')
      .map((entry) => entry.text);

    expect(stdoutLines).toContain('STDIN_BYTES=0');
    expect(stdoutLines).toContain('MERGED_PROMPT:Audit repository');
    expect(stdoutLines).toContain('Run read-only checks in this workspace');
  });

  it('applies buildCliOptionArgs and workflow-prefixed prompts in background mode and strips default antigravity --mode on override', async () => {
    const argvDump = path.join(tmpDir, 'bg-argv.json');
    const mockScript = path.join(tmpDir, 'mock-bg-cli.sh');
    fs.writeFileSync(
      mockScript,
      `#!/usr/bin/env node\nconst fs = require('node:fs');\nfs.writeFileSync(${JSON.stringify(argvDump)}, JSON.stringify(process.argv.slice(2)));\n`,
      { mode: 0o755 },
    );

    // 1. Codex profile with model, effort, permissionMode, /goal workflow, and --search
    store.updateAgentProfile('codex', { command: mockScript });
    const codexTask = store.createTask({
      title: 'Fix flaky tests',
      description: 'Focus on daemon suite',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'codex' },
      agentOptions: {
        model: 'gpt-5.4',
        effort: 'xhigh',
        permissionMode: 'auto',
        workflow: '/goal',
        extraFlags: ['--search'],
      },
    });
    const { run: codexRun } = runner.dispatchTask(codexTask.id);
    await waitFor(() => store.getRun(codexRun.id)?.status === 'completed');

    const codexArgv = JSON.parse(fs.readFileSync(argvDump, 'utf8')) as string[];
    expect(codexArgv.slice(0, -1)).toEqual([
      '-m',
      'gpt-5.4',
      '-c',
      'model_reasoning_effort="xhigh"',
      '--approve-for-me',
      '--enable',
      'goals',
      '--search',
      'exec',
      '--skip-git-repo-check',
    ]);
    expect(codexArgv[codexArgv.length - 1]).toBe('/goal Fix flaky tests\n\nFocus on daemon suite');

    // 2. Antigravity profile with dispatch-time agentOptions override (turbo replaces default --mode auto!)
    store.updateAgentProfile('antigravity', { command: mockScript });
    const agyTask = store.createTask({
      title: 'Design API',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'antigravity' },
    });
    const { run: agyRun, task: updatedAgyTask } = runner.dispatchTask(agyTask.id, {
      agentOptions: {
        model: 'gemini-2.5-pro',
        effort: 'xhigh',
        permissionMode: 'turbo',
        workflow: '/swarm',
        extraFlags: ['--sandbox'],
      },
    });
    expect(updatedAgyTask.agentOptions?.permissionMode).toBe('turbo');
    await waitFor(() => store.getRun(agyRun.id)?.status === 'completed');

    const agyArgv = JSON.parse(fs.readFileSync(argvDump, 'utf8')) as string[];
    expect(agyArgv).toEqual([
      '--model',
      'gemini-2.5-pro-xhigh',
      '--dangerously-skip-permissions',
      '--settings',
      '{"toolPermission":"always-proceed","allowNonWorkspaceAccess":true,"artifactReviewPolicy":"always-proceed","agentMode":""}',
      '--sandbox',
      '-p',
      '/swarm Design API',
    ]);

    // 3. Claude profile in background mode with effort + turbo merges --settings cleanly before -p
    store.updateAgentProfile('claude', { command: mockScript });
    const claudeTask = store.createTask({
      title: 'Audit auth',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'claude' },
      agentOptions: {
        model: 'opus',
        effort: 'low',
        permissionMode: 'turbo',
        workflow: '/security-review',
      },
    });
    const { run: claudeRun } = runner.dispatchTask(claudeTask.id);
    await waitFor(() => store.getRun(claudeRun.id)?.status === 'completed');

    const claudeArgv = JSON.parse(fs.readFileSync(argvDump, 'utf8')) as string[];
    expect(claudeArgv).toEqual([
      '--model',
      'opus',
      '--effort',
      'low',
      '--dangerously-skip-permissions',
      '--settings',
      JSON.stringify({
        env: { CLAUDE_CODE_EFFORT_LEVEL: 'low' },
        skipDangerousModePermissionPrompt: true,
      }),
      '-p',
      '/security-review Audit auth',
    ]);

    // 4. Gemini profile in background mode with auto_edit & ignored bogus effort
    store.updateAgentProfile('gemini', { command: mockScript });
    const geminiTask = store.createTask({
      title: 'Summarize changes',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'gemini' },
      agentOptions: {
        model: 'gemini-2.5-pro',
        effort: 'high',
        permissionMode: 'auto_edit',
      },
    });
    const { run: geminiRun } = runner.dispatchTask(geminiTask.id);
    await waitFor(() => store.getRun(geminiRun.id)?.status === 'completed');

    const geminiArgv = JSON.parse(fs.readFileSync(argvDump, 'utf8')) as string[];
    expect(geminiArgv).toEqual([
      '--model',
      'gemini-2.5-pro',
      '--approval-mode',
      'auto_edit',
      '-p',
      'Summarize changes',
    ]);
  });

  it('passes verified resume flags in background mode for codex, claude, and antigravity', async () => {
    const argvDump = path.join(tmpDir, 'bg-resume-argv.json');
    const mockScript = path.join(tmpDir, 'mock-bg-resume.sh');
    fs.writeFileSync(
      mockScript,
      `#!/usr/bin/env node\nconst fs = require('node:fs');\nfs.writeFileSync(${JSON.stringify(argvDump)}, JSON.stringify(process.argv.slice(2)));\n`,
      { mode: 0o755 },
    );

    // 1. Codex: global options BEFORE `exec resume --skip-git-repo-check <sessionId> <prompt>`
    store.updateAgentProfile('codex', { command: mockScript });
    const codexTask = store.createTask({
      title: 'Old Codex Thread',
      description: 'Continue from step 3',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'codex' },
      agentOptions: { model: 'gpt-5.4', permissionMode: 'auto' },
      resumeSessionId: '01a29b60-c1e4-7a10-b9b2-51779bb50ee8',
    });
    const { run: codexRun } = runner.dispatchTask(codexTask.id);
    await waitFor(() => store.getRun(codexRun.id)?.status === 'completed');
    expect(JSON.parse(fs.readFileSync(argvDump, 'utf8'))).toEqual([
      '-m',
      'gpt-5.4',
      '--approve-for-me',
      'exec',
      'resume',
      '--skip-git-repo-check',
      '01a29b60-c1e4-7a10-b9b2-51779bb50ee8',
      'Continue from step 3',
    ]);

    // 2. Claude: `[opts] --resume <sessionId> -p <prompt>`
    store.updateAgentProfile('claude', { command: mockScript });
    const claudeTask = store.createTask({
      title: 'Old Claude Thread',
      description: 'Verify edge cases',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'claude' },
      agentOptions: { model: 'opus', permissionMode: 'plan' },
      resumeSessionId: '4fa9a86f-4763-4667-83bd-1a84e1c1d21d',
    });
    const { run: claudeRun } = runner.dispatchTask(claudeTask.id);
    await waitFor(() => store.getRun(claudeRun.id)?.status === 'completed');
    expect(JSON.parse(fs.readFileSync(argvDump, 'utf8'))).toEqual([
      '--model',
      'opus',
      '--permission-mode',
      'plan',
      '--resume',
      '4fa9a86f-4763-4667-83bd-1a84e1c1d21d',
      '-p',
      'Verify edge cases',
    ]);

    // 3. Antigravity: `[opts] --resume <sessionId> [--mode auto] -p <prompt>`
    store.updateAgentProfile('antigravity', { command: mockScript });
    const agyTask = store.createTask({
      title: 'Old Agy Thread',
      description: 'Summarize findings',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'antigravity' },
      agentOptions: { model: 'gemini-2.5-pro', effort: 'high' },
      resumeSessionId: 'd723c71b-02f4-4049-bbdb-27cf51fcc14a',
    });
    const { run: agyRun } = runner.dispatchTask(agyTask.id);
    await waitFor(() => store.getRun(agyRun.id)?.status === 'completed');
    expect(JSON.parse(fs.readFileSync(argvDump, 'utf8'))).toEqual([
      '--model',
      'gemini-2.5-pro-high',
      '--resume',
      'd723c71b-02f4-4049-bbdb-27cf51fcc14a',
      '--mode',
      'auto',
      '-p',
      'Summarize findings',
    ]);
  });
});
