import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AgentLogEntry, TaskScreenResponse } from '@knotty/shared';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startKnottyDaemon } from './server.js';
import { KnottyStore } from './store.js';
import {
  ITERM2_FOCUS_APPLESCRIPT,
  TERMINAL_FOCUS_APPLESCRIPT,
  TmuxRunner,
  buildInteractiveResumeArgs,
  buildInteractiveResumeCommandLine,
  detectCliConversationState,
  detectTmuxPath,
  diffCapturedLines,
  exactSessionTarget,
  isVolatileStatusLine,
  normalizeVolatileLine,
  sanitizeTmuxWindowName,
  stripAnsi,
  type FocusTerminalRequest,
} from './tmux-runner.js';

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 10_000,
  intervalMs = 40,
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

const detectedTmux = detectTmuxPath();
const describeTmux = detectedTmux && process.platform !== 'win32' ? describe : describe.skip;

describe('TmuxRunner helpers', () => {
  it('sanitizes tmux window names safely for ASCII and Unicode titles', () => {
    expect(sanitizeTmuxWindowName('codex', 'Fix: bug; $(rm -rf /)')).toBe(
      'codex-Fix-bug-rm-rf',
    );
    expect(sanitizeTmuxWindowName('claude', '分析一下这个项目')).toBe(
      'claude-分析一下这个项目',
    );
  });

  it('diffs pure appends, scrolled buffers, and in-place TUI redraws cleanly', () => {
    expect(diffCapturedLines([], ['a', 'b'])).toEqual(['a', 'b']);
    expect(diffCapturedLines(['a', 'b'], ['a', 'b'])).toEqual([]);
    expect(diffCapturedLines(['a', 'b'], ['a', 'b', 'c', 'a'])).toEqual(['c', 'a']);
    // Scrollback shifted off top
    expect(
      diffCapturedLines(['L1', 'L2', 'L3', 'L4'], ['L2', 'L3', 'L4', 'L5']),
    ).toEqual(['L5']);
    // In-place TUI spinner update (Header & Footer unchanged)
    expect(
      diffCapturedLines(
        ['Header', '⠋ Thinking...', '────', 'Footer'],
        ['Header', '✓ Done step 1', '────', 'Footer'],
      ),
    ).toEqual(['✓ Done step 1']);
  });

  it('suppresses volatile in-place spinner, timer, and progress bar redraws without hiding real output', () => {
    expect(
      normalizeVolatileLine(
        '• Inspecting project architecture components (55s • esc to interrupt)',
      ),
    ).toBe(
      normalizeVolatileLine(
        '◦ Inspecting project architecture components (1m 02s • esc to interrupt)',
      ),
    );
    expect(
      isVolatileStatusLine(
        '• Inspecting project architecture components (55s • esc to interrupt)',
      ),
    ).toBe(true);
    expect(isVolatileStatusLine('PASS packages/daemon/src/server.test.ts')).toBe(false);
    expect(stripAnsi('\x1b[1;32mHello\x1b[0m \x1b[38;5;45mTUI\x1b[0m')).toBe('Hello TUI');

    // Pure timer tick on Codex/Claude status line -> 0 emitted lines
    expect(
      diffCapturedLines(
        [
          'OpenAI Codex',
          '• Inspecting project architecture components (55s • esc to interrupt)',
          '› Run tests',
        ],
        [
          'OpenAI Codex',
          '• Inspecting project architecture components (56s • esc to interrupt)',
          '› Run tests',
        ],
      ),
    ).toEqual([]);

    // Braille spinner + new real line emitted above it -> emits ONLY the real line
    expect(
      diffCapturedLines(
        ['Header', '⠋ Thinking... (12s)', 'Footer'],
        ['Header', 'Read src/server.ts', '⠙ Thinking... (13s)', 'Footer'],
      ),
    ).toEqual(['Read src/server.ts']);

    // Progress percentage & bar redraw -> suppressed
    expect(
      diffCapturedLines(
        ['Downloading 42% [████░░░░░░]'],
        ['Downloading 48% [█████░░░░░]'],
      ),
    ).toEqual([]);

    // Phase change emits the new phase cleanly once
    expect(
      diffCapturedLines(
        ['• Inspecting project architecture components (57s • esc to interrupt)'],
        ['• Running vitest suite (1s • esc to interrupt)'],
      ),
    ).toEqual(['• Running vitest suite (1s • esc to interrupt)']);
  });

  it('detects booting, trust/login hold-off, ready, and exited states for interactive CLIs', () => {
    const baseline = 'dev@mac Knotty %';
    // Echoed command only -> still booting
    expect(
      detectCliConversationState('dev@mac Knotty % codex', {
        profileId: 'codex',
        launchCommandLine: 'codex',
        baselineText: baseline,
        paneCurrentCommand: 'zsh',
        shellName: 'zsh',
      }),
    ).toBe('booting');

    // Trust folder modal (contains `> 1. Yes`) -> MUST hold off as waiting_approval!
    expect(
      detectCliConversationState(
        'Do you trust the contents of this directory?\n> 1. Yes, continue\n  2. No, quit',
        {
          profileId: 'codex',
          launchCommandLine: 'codex',
          baselineText: baseline,
          paneCurrentCommand: 'codex',
          shellName: 'zsh',
        },
      ),
    ).toBe('waiting_approval');

    // Login modal -> MUST hold off as waiting_approval!
    expect(
      detectCliConversationState(
        'Sign in with ChatGPT\n> 1. Sign in with ChatGPT\n  2. Provide your own API key',
        {
          profileId: 'codex',
          launchCommandLine: 'codex',
          baselineText: baseline,
          paneCurrentCommand: 'codex',
          shellName: 'zsh',
        },
      ),
    ).toBe('waiting_approval');

    // Codex ready UI -> ready!
    expect(
      detectCliConversationState(
        '╭─ OpenAI Codex ─╮\n› Explain this codebase\n  ? for shortcuts   100% context left',
        {
          profileId: 'codex',
          launchCommandLine: 'codex',
          baselineText: baseline,
          paneCurrentCommand: 'codex',
          shellName: 'zsh',
        },
      ),
    ).toBe('ready');

    // Claude Code Bypass Permissions warning modal (has `❯ No, exit` & "Bypass Permissions mode")
    // MUST hold off as waiting_approval, NEVER falsely ready!
    expect(
      detectCliConversationState(
        [
          'WARNING: Claude Code running in Bypass Permissions mode',
          'By proceeding, you accept all responsibility for actions taken.',
          '  ❯ No, exit',
          '    Yes, I accept',
          '  enter to confirm · esc to cancel',
        ].join('\n'),
        {
          profileId: 'claude',
          launchCommandLine: 'claude --dangerously-skip-permissions',
          baselineText: baseline,
          paneCurrentCommand: '2.1.347',
          shellName: 'zsh',
        },
      ),
    ).toBe('waiting_approval');

    // Claude Code ready UI across manual / dontAsk / plan / bypass modes -> ready!
    expect(
      detectCliConversationState(
        'Welcome to Claude Code!\n❯ Try "fix tests"\n  ⏸ manual mode on · ? for shortcuts · ← for agents',
        {
          profileId: 'claude',
          launchCommandLine: 'claude --permission-mode manual',
          baselineText: baseline,
          paneCurrentCommand: '2.1.347',
          shellName: 'zsh',
        },
      ),
    ).toBe('ready');

    expect(
      detectCliConversationState(
        'Claude Code v2.1.347\n❯ Try "edit <filepath>"\n  ⏵⏵ don\'t ask on (shift+tab to cycle) · ← for agents',
        {
          profileId: 'claude',
          launchCommandLine: 'claude --permission-mode dontAsk',
          baselineText: baseline,
          paneCurrentCommand: '2.1.347',
          shellName: 'zsh',
        },
      ),
    ).toBe('ready');

    // Aider interactive prompt -> ready!
    expect(
      detectCliConversationState(
        'Aider v0.82.0\nModel: claude-sonnet\ncode> ',
        {
          profileId: 'aider',
          launchCommandLine: 'aider',
          baselineText: baseline,
          paneCurrentCommand: 'aider',
          shellName: 'zsh',
        },
      ),
    ).toBe('ready');

    // Startup crashes back at shell (e.g. codex/claude --worktree error or command not found) -> exited!
    expect(
      detectCliConversationState(
        'dev@mac Knotty % codex\nzsh: command not found: codex\ndev@mac Knotty %',
        {
          profileId: 'codex',
          launchCommandLine: 'codex',
          baselineText: baseline,
          paneCurrentCommand: 'zsh',
          shellName: 'zsh',
        },
      ),
    ).toBe('exited');

    expect(
      detectCliConversationState(
        'dev@mac tmp % codex --worktree\nError: git command failed: fatal: not a git repository\ndev@mac tmp %',
        {
          profileId: 'codex',
          launchCommandLine: 'codex --worktree',
          baselineText: 'dev@mac tmp %',
          paneCurrentCommand: 'zsh',
          shellName: 'zsh',
        },
      ),
    ).toBe('exited');

    expect(
      detectCliConversationState(
        'dev@mac repo % claude --worktree\nError creating worktree: Workspace trust not yet accepted.\ndev@mac repo %',
        {
          profileId: 'claude',
          launchCommandLine: 'claude --worktree',
          baselineText: 'dev@mac repo %',
          paneCurrentCommand: 'zsh',
          shellName: 'zsh',
        },
      ),
    ).toBe('exited');
  });

  it('builds empirically verified interactive resume commands for codex, claude, and antigravity', () => {
    expect(buildInteractiveResumeArgs('codex', '01a29b60-c1e4-7a10-b9b2-51779bb50ee8')).toEqual([
      'resume',
      '01a29b60-c1e4-7a10-b9b2-51779bb50ee8',
    ]);
    expect(buildInteractiveResumeArgs('claude', '4fa9a86f-4763-4667-83bd-1a84e1c1d21d')).toEqual([
      '--resume',
      '4fa9a86f-4763-4667-83bd-1a84e1c1d21d',
    ]);
    expect(
      buildInteractiveResumeArgs('antigravity', 'd723c71b-02f4-4049-bbdb-27cf51fcc14a'),
    ).toEqual(['--resume', 'd723c71b-02f4-4049-bbdb-27cf51fcc14a']);

    expect(
      buildInteractiveResumeCommandLine({
        profile: { id: 'codex', command: 'codex', interactiveArgsTemplate: [] },
        sessionId: '01a29b60-c1e4-7a10-b9b2-51779bb50ee8',
        agentOptions: {
          model: 'gpt-5.4',
          effort: 'xhigh',
          permissionMode: 'auto',
          extraFlags: ['--search'],
        },
      }),
    ).toBe(
      `codex -m gpt-5.4 -c 'model_reasoning_effort="xhigh"' --approve-for-me --search resume 01a29b60-c1e4-7a10-b9b2-51779bb50ee8`,
    );

    expect(
      buildInteractiveResumeCommandLine({
        profile: { id: 'claude', command: 'claude', interactiveArgsTemplate: [] },
        sessionId: '4fa9a86f-4763-4667-83bd-1a84e1c1d21d',
        agentOptions: {
          model: 'opus',
          permissionMode: 'plan',
        },
      }),
    ).toBe(
      `claude --model opus --permission-mode plan --resume 4fa9a86f-4763-4667-83bd-1a84e1c1d21d`,
    );

    expect(
      buildInteractiveResumeCommandLine({
        profile: { id: 'antigravity', command: 'agy', interactiveArgsTemplate: [] },
        sessionId: 'd723c71b-02f4-4049-bbdb-27cf51fcc14a',
        agentOptions: {
          model: 'gemini-2.5-pro',
          effort: 'high',
          permissionMode: 'auto',
        },
      }),
    ).toBe(
      `agy --model gemini-2.5-pro-high --mode auto --resume d723c71b-02f4-4049-bbdb-27cf51fcc14a`,
    );
  });

  it('normalizes exact tmux session targets and compiles macOS focus AppleScripts cleanly', () => {
    expect(exactSessionTarget('knotty')).toBe('=knotty');
    expect(exactSessionTarget('=knotty')).toBe('=knotty');

    for (const script of [ITERM2_FOCUS_APPLESCRIPT, TERMINAL_FOCUS_APPLESCRIPT]) {
      expect(script).toContain('set exactSession to item 2 of argv');
      expect(script).toContain('set windowTarget to item 3 of argv');
      expect(script).toContain('attach-session -t');
      expect(script).toContain('\\\\; select-window -t');
    }

    if (process.platform === 'darwin') {
      const compileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knotty-osa-check-'));
      try {
        const itermSrc = path.join(compileDir, 'iterm.applescript');
        const itermOut = path.join(compileDir, 'iterm.scpt');
        const termSrc = path.join(compileDir, 'terminal.applescript');
        const termOut = path.join(compileDir, 'terminal.scpt');
        fs.writeFileSync(itermSrc, ITERM2_FOCUS_APPLESCRIPT, 'utf8');
        fs.writeFileSync(termSrc, TERMINAL_FOCUS_APPLESCRIPT, 'utf8');

        execFileSync('osacompile', ['-o', itermOut, itermSrc], { stdio: 'pipe' });
        execFileSync('osacompile', ['-o', termOut, termSrc], { stdio: 'pipe' });
        expect(fs.existsSync(itermOut)).toBe(true);
        expect(fs.existsSync(termOut)).toBe(true);
      } finally {
        fs.rmSync(compileDir, { recursive: true, force: true });
      }
    }
  });
});

describeTmux('TmuxRunner (real isolated tmux session)', () => {
  const testSession = `knotty-test-${process.pid}-${Date.now()}`;
  let tmpDir: string;
  let workDir: string;
  let store: KnottyStore;
  let runner: TmuxRunner;
  let focusCalls: Array<{ session: string; windowId: string; clientTtys: string[] }>;
  let openedApps: string[];

  beforeEach(() => {
    tmpDir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'knotty-tmux-test-')),
    );
    workDir = path.join(tmpDir, 'project-tmux');
    fs.mkdirSync(workDir, { recursive: true });
    focusCalls = [];
    openedApps = [];

    store = new KnottyStore({
      statePath: path.join(tmpDir, 'state.json'),
    });

    runner = new TmuxRunner({
      store,
      sessionName: testSession,
      pollIntervalMs: 120,
      stage2PollIntervalMs: 120,
      stage2TimeoutMs: 10_000,
      killGraceMs: 400,
      focusTerminalImpl: async (req) => {
        focusCalls.push({
          session: req.session,
          windowId: req.windowId,
          clientTtys: req.clientTtys,
        });
        return {
          focused: true,
          mechanism: 'iterm2',
          session: req.session,
          windowId: req.windowId,
          message: `Focused test window ${req.windowId}`,
        };
      },
      openAppImpl: async (appName) => {
        openedApps.push(appName);
      },
    });
  });

  afterEach(async () => {
    await runner.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  afterAll(() => {
    if (detectedTmux) {
      try {
        execFileSync(
          detectedTmux,
          ['kill-session', '-t', exactSessionTarget(testSession)],
          {
            stdio: 'ignore',
          },
        );
      } catch {
        // Session already removed.
      }
      // Verify zero leftover test session
      let stillExists = false;
      try {
        execFileSync(
          detectedTmux,
          ['has-session', '-t', exactSessionTarget(testSession)],
          {
            stdio: 'ignore',
          },
        );
        stillExists = true;
      } catch {
        stillExists = false;
      }
      expect(stillExists).toBe(false);
    }
  });

  it('runs two-stage interactive conversation launch (waits for ready, injects multiline UTF-8 prompt via paste-buffer) and keeps task & persistent shell decoupled after CLI exit', async () => {
    const receivedFile = path.join(tmpDir, 'received-prompt.txt');
    const argvFile = path.join(tmpDir, 'cli-argv.txt');
    const mockCli = path.join(tmpDir, 'mock-codex.sh');

    // Simulates an interactive CLI that:
    // 1. Verifies it received ZERO argv prompt in Stage 1
    // 2. Prints a booting banner & delays before showing its ready prompt (`› `)
    // 3. Reads injected multi-line UTF-8 prompt from stdin, saves it, then exits 0 back into zsh!
    fs.writeFileSync(
      mockCli,
      [
        '#!/bin/sh',
        `printf '%s' "$#" > '${argvFile}'`,
        'echo "BOOTING_MOCK_CODEX"',
        'sleep 0.35',
        'echo "PWD=$(pwd)"',
        'echo "TASK_ENV=$KNOTTY_TASK_ID"',
        'echo "WORKDIR_ENV=$KNOTTY_WORKDIR"',
        'echo "OpenAI Codex Ready"',
        'printf "› \\n? for shortcuts\\n"',
        `node -e 'const fs=require("fs"); let buf=""; process.stdin.setEncoding("utf8"); let t; process.stdin.on("data", c => { buf += c; clearTimeout(t); t = setTimeout(() => { fs.writeFileSync(${JSON.stringify(receivedFile)}, buf); console.log("MOCK_CLI_RECEIVED_OK"); process.exit(0); }, 220); });'`,
      ].join('\n'),
      { mode: 0o755 },
    );

    store.createAgentProfile({
      id: 'mock-codex',
      name: 'Mock Codex',
      command: mockCli,
      argsTemplate: ['exec', '{{prompt}}'],
      interactiveArgsTemplate: [],
      supportsStdin: false,
    });

    const streamedLogs: AgentLogEntry[] = [];
    store.onEvent((event) => {
      if (event.type === 'run.log') {
        streamedLogs.push(event.payload);
      }
    });

    const task = store.createTask({
      title: '测试两阶段多行 Prompt 注入',
      description:
        'Line 1 with "double" and \'single\' quotes\nLine 2 with `backticks` and $HOME literal',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'mock-codex' },
    });

    const { run, task: dispatchedTask } = runner.dispatchTask(task.id);
    expect(run.status).toBe('running');
    expect(run.workingDir).toBe(workDir);
    expect(run.tmuxSession).toBe(testSession);
    expect(run.tmuxWindowId).toMatch(/^@\d+$/);
    expect(run.tmuxPaneId).toMatch(/^%\d+$/);
    expect(dispatchedTask.progressNote).toBe('Running Mock Codex in tmux...');

    // Wait for Stage 2 to detect ready UI and inject the multi-line prompt
    await waitFor(
      () =>
        fs.existsSync(receivedFile) &&
        streamedLogs.some(
          (entry) => entry.stream === 'stdout' && entry.text.includes('MOCK_CLI_RECEIVED_OK'),
        ),
      12_000,
    );

    // Stage 1 launched bare CLI with ZERO prompt args in argv
    expect(fs.readFileSync(argvFile, 'utf8')).toBe('0');

    // Stage 2 pasted the full multi-line Chinese/English prompt intact
    const receivedPrompt = fs.readFileSync(receivedFile, 'utf8');
    expect(receivedPrompt).toContain('测试两阶段多行 Prompt 注入');
    expect(receivedPrompt).toContain('Line 1 with "double" and \'single\' quotes');
    expect(receivedPrompt).toContain('Line 2 with `backticks` and $HOME literal');

    // Verify env & workingDir inside the persistent shell
    const stdoutLines = streamedLogs
      .filter((entry) => entry.stream === 'stdout')
      .map((entry) => entry.text);
    expect(stdoutLines).toContain(`PWD=${workDir}`);
    expect(stdoutLines).toContain(`TASK_ENV=${task.id}`);
    expect(stdoutLines).toContain(`WORKDIR_ENV=${workDir}`);

    // Wait a couple poll cycles AFTER mock-codex exited back to zsh:
    // Task MUST remain in_progress (NOT auto-completed or failed!), and persistent shell stays alive!
    await new Promise((resolve) => setTimeout(resolve, 400));
    const taskAfterCliExit = store.getTask(task.id)!;
    expect(taskAfterCliExit.status).toBe('in_progress');
    expect(taskAfterCliExit.completedAt).toBeNull();
    expect(runner.hasWindow(testSession, run.tmuxWindowId!)).toBe(true);

    const paneDead = execFileSync(
      detectedTmux!,
      ['display-message', '-p', '-t', run.tmuxPaneId!, '#{pane_dead}'],
      { encoding: 'utf8' },
    ).trim();
    expect(paneDead).toBe('0');

    // Window remains focusable cleanly!
    const focusRes = await runner.focusWindow(store.getRun(run.id)!);
    expect(focusRes.focused).toBe(true);
    expect(focusRes.mechanism).toBe('iterm2');
    expect(focusRes.windowId).toBe(run.tmuxWindowId);
    expect(focusCalls).toHaveLength(1);
  });

  it('holds off Stage 2 prompt injection during a trust/login prompt and injects automatically once approved', async () => {
    const receivedFile = path.join(tmpDir, 'trust-received.txt');
    const trustCli = path.join(tmpDir, 'mock-trust-cli.sh');

    fs.writeFileSync(
      trustCli,
      [
        '#!/bin/sh',
        'echo "Do you trust the contents of this directory?"',
        'echo "> 1. Yes, continue"',
        'echo "  2. No, quit"',
        'IFS= read -r approval',
        'clear',
        'echo "OpenAI Codex Ready"',
        'echo "› Ask Codex"',
        'echo "? for shortcuts"',
        'IFS= read -r task_line',
        `printf '%s' "$task_line" > '${receivedFile}'`,
        'echo "TRUST_FLOW_DONE"',
        'sleep 1',
      ].join('\n'),
      { mode: 0o755 },
    );

    store.createAgentProfile({
      id: 'mock-trust',
      name: 'Mock Trust CLI',
      command: trustCli,
      argsTemplate: ['{{prompt}}'],
      interactiveArgsTemplate: [],
      supportsStdin: false,
    });

    const task = store.createTask({
      title: 'Trust Holdoff Task',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'mock-trust' },
    });

    const { run } = runner.dispatchTask(task.id);

    // Wait for Stage 2 to detect the trust modal and hold off
    await waitFor(
      () =>
        (store.getTask(task.id)?.progressNote ?? '').includes('Waiting for trust/login confirmation'),
      10_000,
    );

    // Prompt MUST NOT have been injected yet
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(fs.existsSync(receivedFile)).toBe(false);

    // User approves trust in terminal -> Stage 2 detects ready prompt and injects automatically!
    execFileSync(detectedTmux!, ['send-keys', '-t', run.tmuxPaneId!, '1', 'Enter']);

    await waitFor(() => fs.existsSync(receivedFile), 10_000);
    expect(fs.readFileSync(receivedFile, 'utf8')).toContain('Trust Holdoff Task');
  });

  it('decouples task & tmux lifecycles: closing CLI or pane leaves task untouched, and completing/cancelling/deleting/shutting down leaves tmux window ALIVE', async () => {
    const httpSession = `knotty-decouple-${process.pid}-${Date.now()}`;
    const daemon = await startKnottyDaemon({
      host: '127.0.0.1',
      port: 0,
      statePath: path.join(tmpDir, 'decouple-state.json'),
      defaultWorkingDir: workDir,
      tmuxSessionName: httpSession,
      tmuxPollIntervalMs: 120,
      tmuxStage2PollIntervalMs: 120,
    });

    try {
      // A. CLI exiting with non-zero code in persistent shell leaves task in_progress (NOT failed)
      const createFailCli = await fetch(`${daemon.daemonUrl}/api/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Non-zero exit stays decoupled',
          description: 'sh -c "echo FAIL_CLI_EXIT; exit 19"',
          workingDir: workDir,
          agentTarget: { kind: 'cli', profileId: 'shell' },
          autoDispatch: true,
        }),
      });
      expect(createFailCli.status).toBe(201);
      const taskA = (await createFailCli.json()) as {
        task: { id: string };
        run: { id: string; tmuxWindowId: string; tmuxPaneId: string };
      };

      await waitFor(() =>
        daemon.store
          .getRunLogs(taskA.run.id)
          .some((l) => l.stream === 'stdout' && l.text.includes('FAIL_CLI_EXIT')),
      );
      await new Promise((resolve) => setTimeout(resolve, 350));
      expect(daemon.store.getTask(taskA.task.id)?.status).toBe('in_progress');
      expect(daemon.tmuxRunner.hasWindow(httpSession, taskA.run.tmuxWindowId)).toBe(true);

      // Even manually closing the tmux window externally leaves task.status untouched (NOT completed / NOT failed)!
      execFileSync(detectedTmux!, ['kill-window', '-t', taskA.run.tmuxWindowId]);
      await waitFor(() => !daemon.tmuxRunner.hasActiveRun(taskA.run.id));
      expect(daemon.store.getTask(taskA.task.id)?.status).toBe('in_progress');

      // B. Completing (tie knot), cancelling, and deleting a task MUST leave its tmux window ALIVE!
      const createB = await fetch(`${daemon.daemonUrl}/api/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Keep window alive on complete/cancel/delete',
          description: 'echo WINDOW_STAYS_ALIVE',
          workingDir: workDir,
          agentTarget: { kind: 'cli', profileId: 'shell' },
          autoDispatch: true,
        }),
      });
      expect(createB.status).toBe(201);
      const taskB = (await createB.json()) as {
        task: { id: string };
        run: { id: string; tmuxWindowId: string; tmuxPaneId: string };
      };

      await waitFor(() =>
        daemon.store
          .getRunLogs(taskB.run.id)
          .some((l) => l.stream === 'stdout' && l.text.includes('WINDOW_STAYS_ALIVE')),
      );

      // 1. Cancel task tracking -> task becomes pending, tmux window MUST stay ALIVE!
      const cancelRes = await fetch(`${daemon.daemonUrl}/api/tasks/${taskB.task.id}/cancel`, {
        method: 'POST',
      });
      expect(cancelRes.status).toBe(200);
      expect(daemon.store.getTask(taskB.task.id)?.status).toBe('pending');
      expect(daemon.tmuxRunner.hasActiveRun(taskB.run.id)).toBe(false);
      expect(daemon.tmuxRunner.hasWindow(httpSession, taskB.run.tmuxWindowId)).toBe(true);

      // 2. Complete task (tie knot) -> tmux window MUST stay ALIVE!
      const completeRes = await fetch(`${daemon.daemonUrl}/api/tasks/${taskB.task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'completed' }),
      });
      expect(completeRes.status).toBe(200);
      expect(daemon.tmuxRunner.hasWindow(httpSession, taskB.run.tmuxWindowId)).toBe(true);

      // 3. Delete task -> tmux window MUST STILL stay ALIVE!
      const deleteRes = await fetch(`${daemon.daemonUrl}/api/tasks/${taskB.task.id}`, {
        method: 'DELETE',
      });
      expect(deleteRes.status).toBe(200);
      expect(daemon.tmuxRunner.hasWindow(httpSession, taskB.run.tmuxWindowId)).toBe(true);

      // 4. Daemon close / TmuxRunner.shutdown() MUST ALSO leave tmux window ALIVE!
      await daemon.close();
      expect(daemon.tmuxRunner.hasWindow(httpSession, taskB.run.tmuxWindowId)).toBe(true);
    } finally {
      await daemon.close().catch(() => {});
      daemon.tmuxRunner.killSessionForTesting(httpSession);
      let stillExists = false;
      try {
        execFileSync(detectedTmux!, ['has-session', '-t', httpSession], {
          stdio: 'ignore',
        });
        stillExists = true;
      } catch {
        stillExists = false;
      }
      expect(stillExists).toBe(false);
    }
  });

  it('supports paste-buffer steering (multiline/UTF-8), SIGSTOP pause, and SIGCONT resume on a child process inside persistent shell', async () => {
    const task = store.createTask({
      title: 'Interactive tmux steer & pause',
      description:
        'sh -c \'echo "TMUX_READY"; while IFS= read -r line; do echo "GOT:$line"; if [ "$line" = "bye" ]; then exit 0; fi; done\'',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'shell' },
    });

    const { run } = runner.dispatchTask(task.id);
    await waitFor(() =>
      store.getRunLogs(run.id).some((l) => l.stream === 'stdout' && l.text === 'TMUX_READY'),
    );

    // 1. Live steer via tmux load-buffer + paste-buffer + Enter (including Chinese text!)
    runner.steer(task.id, '你好-first-command');
    await waitFor(() =>
      store
        .getRunLogs(run.id)
        .some((l) => l.stream === 'stdout' && l.text === 'GOT:你好-first-command'),
    );
    expect(
      store
        .getRunLogs(run.id)
        .some((l) => l.stream === 'steer' && l.text === '你好-first-command'),
    ).toBe(true);

    // 2. Pause child process tree via SIGSTOP
    const paused = runner.pause(task.id);
    expect(paused.run.status).toBe('paused');
    expect(paused.task.status).toBe('paused');

    // Steer while paused — kernel PTY buffers input until SIGCONT!
    runner.steer(task.id, 'buffered-while-paused');
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(
      store
        .getRunLogs(run.id)
        .some((l) => l.stream === 'stdout' && l.text === 'GOT:buffered-while-paused'),
    ).toBe(false);

    // 3. Resume via SIGCONT -> buffered input is processed!
    const resumed = runner.resume(run.id);
    expect(resumed.run.status).toBe('running');
    expect(resumed.task.status).toBe('in_progress');

    await waitFor(() =>
      store
        .getRunLogs(run.id)
        .some((l) => l.stream === 'stdout' && l.text === 'GOT:buffered-while-paused'),
    );

    // 4. Steer 'bye' -> child script exits cleanly into persistent shell while task stays in_progress (decoupled)!
    runner.steer(task.id, 'bye');
    await waitFor(() =>
      store.getRunLogs(run.id).some((l) => l.stream === 'stdout' && l.text === 'GOT:bye'),
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(store.getTask(task.id)?.status).toBe('in_progress');
    expect(runner.hasWindow(testSession, run.tmuxWindowId!)).toBe(true);

    // Still activates Antigravity app cleanly via focusAntigravityApp
    const agyFocus = await runner.focusAntigravityApp();
    expect(agyFocus).toEqual({
      focused: true,
      mechanism: 'antigravity',
      session: null,
      windowId: null,
      message: 'Activated Antigravity Desktop',
    });
    expect(openedApps).toEqual(['Antigravity']);
  });

  it('prevents duplicate run.log spam on in-place spinner/timer redraws and configures window-size latest + aggressive-resize on', async () => {
    const spinnerScript = path.join(tmpDir, 'spinner-tui.sh');
    fs.writeFileSync(
      spinnerScript,
      [
        '#!/bin/sh',
        'printf "\\033[1;36mTUI_HEADER\\033[0m\\n"',
        'for s in 55 56 57 58 59; do',
        '  printf "\\r• Inspecting project architecture components (%ss • esc to interrupt)   " "$s"',
        '  sleep 0.16',
        'done',
        'printf "\\n\\033[32mFINAL_RESULT_OK\\033[0m\\n"',
      ].join('\n'),
      { mode: 0o755 },
    );

    store.createAgentProfile({
      id: 'spinner-probe',
      name: 'Spinner Probe TUI',
      command: spinnerScript,
      argsTemplate: [],
      supportsStdin: false,
    });

    const streamedStdout: string[] = [];
    store.onEvent((event) => {
      if (event.type === 'run.log' && event.payload.stream === 'stdout') {
        streamedStdout.push(event.payload.text);
      }
    });

    const task = store.createTask({
      title: 'Spinner deduplication & sizing test',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'spinner-probe' },
    });

    const { run } = runner.dispatchTask(task.id);

    // Verify tmux multi-client sizing options are applied on session & window
    const windowSizeOpt = execFileSync(
      detectedTmux!,
      ['show-options', '-v', '-t', testSession, 'window-size'],
      { encoding: 'utf8' },
    ).trim();
    expect(windowSizeOpt).toBe('latest');

    const aggressiveResizeOpt = execFileSync(
      detectedTmux!,
      ['show-window-options', '-v', '-t', run.tmuxWindowId!, 'aggressive-resize'],
      { encoding: 'utf8' },
    ).trim();
    expect(aggressiveResizeOpt).toBe('on');

    await waitFor(
      () => streamedStdout.some((line) => line.includes('FINAL_RESULT_OK')),
      10_000,
    );

    // At most ONE inspecting spinner line should appear across all 5 timer redraws (55s..59s)!
    const spinnerLines = streamedStdout.filter((line) =>
      line.includes('Inspecting project architecture components'),
    );
    expect(spinnerLines.length).toBeLessThanOrEqual(1);
    expect(streamedStdout).toContain('TUI_HEADER');
    expect(streamedStdout).toContain('FINAL_RESULT_OK');
  });

  it('serves live ANSI screen snapshots over GET /api/tasks/:id/screen and returns available:false cleanly without a tmux pane', async () => {
    const httpSession = `knotty-screen-http-${process.pid}-${Date.now()}`;
    const daemon = await startKnottyDaemon({
      host: '127.0.0.1',
      port: 0,
      statePath: path.join(tmpDir, 'screen-daemon-state.json'),
      defaultWorkingDir: workDir,
      tmuxSessionName: httpSession,
      tmuxPollIntervalMs: 120,
    });

    try {
      // 1. Task without a tmux pane returns 200 { available: false, ... }
      const pendingRes = await fetch(`${daemon.daemonUrl}/api/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Pending no-pane task',
          workingDir: workDir,
        }),
      });
      const pendingBody = (await pendingRes.json()) as { task: { id: string } };
      const noScreenRes = await fetch(
        `${daemon.daemonUrl}/api/tasks/${pendingBody.task.id}/screen`,
      );
      expect(noScreenRes.status).toBe(200);
      const noScreen = (await noScreenRes.json()) as TaskScreenResponse;
      expect(noScreen).toMatchObject({
        available: false,
        ansiScreen: '',
        plainScreen: '',
        cols: 0,
        rows: 0,
        paneDead: false,
        windowId: null,
        paneId: null,
      });

      // 2. Live ANSI-colored tmux task returns real ANSI escape codes + geometry via GET /api/tasks/:id/screen
      const ansiTaskRes = await fetch(`${daemon.daemonUrl}/api/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'ANSI live screen task',
          description:
            'printf "\\033[1;32mANSI_BANNER_OK\\033[0m\\n\\033[36m• Live status (12s • esc to interrupt)\\033[0m\\n"',
          workingDir: workDir,
          agentTarget: { kind: 'cli', profileId: 'shell' },
          autoDispatch: true,
        }),
      });
      expect(ansiTaskRes.status).toBe(201);
      const ansiTaskBody = (await ansiTaskRes.json()) as {
        task: { id: string };
        run: { tmuxWindowId: string; tmuxPaneId: string };
      };

      let screen: TaskScreenResponse | null = null;
      const deadline = Date.now() + 8_000;
      while (!screen && Date.now() < deadline) {
        const res = await fetch(
          `${daemon.daemonUrl}/api/tasks/${ansiTaskBody.task.id}/screen`,
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as TaskScreenResponse;
        if (body.available && body.plainScreen.includes('ANSI_BANNER_OK')) {
          screen = body;
          break;
        }
        await new Promise((r) => setTimeout(r, 80));
      }

      expect(screen).not.toBeNull();
      expect(screen!.available).toBe(true);
      expect(screen!.plainScreen).toContain('ANSI_BANNER_OK');
      expect(screen!.plainScreen).toContain('Live status (12s • esc to interrupt)');
      expect(screen!.ansiScreen).toContain('\x1b[');
      expect(screen!.cols).toBeGreaterThan(0);
      expect(screen!.rows).toBeGreaterThan(0);
      expect(screen!.paneDead).toBe(false);
      expect(screen!.windowId).toBe(ansiTaskBody.run.tmuxWindowId);
      expect(screen!.paneId).toBe(ansiTaskBody.run.tmuxPaneId);

      // Verify window-size latest on the HTTP daemon's isolated session as well
      const httpWindowSize = execFileSync(
        detectedTmux!,
        ['show-options', '-v', '-t', httpSession, 'window-size'],
        { encoding: 'utf8' },
      ).trim();
      expect(httpWindowSize).toBe('latest');
    } finally {
      await daemon.close();
      daemon.tmuxRunner.killSessionForTesting(httpSession);
      // Confirm 0 leftover HTTP test tmux session
      let existsAfterClose = false;
      try {
        execFileSync(detectedTmux!, ['has-session', '-t', httpSession], {
          stdio: 'ignore',
        });
        existsAfterClose = true;
      } catch {
        existsAfterClose = false;
      }
      expect(existsAfterClose).toBe(false);
    }
  });

  it('launches Stage 1 with verified CLI flags (no prompt in argv) and injects workflow-prefixed prompt (/goal, /swarm) in Stage 2', async () => {
    const argvFile = path.join(tmpDir, 'stage1-argv.json');
    const receivedFile = path.join(tmpDir, 'stage2-prompt.txt');
    const mockInteractive = path.join(tmpDir, 'mock-interactive-opts.sh');

    fs.writeFileSync(
      mockInteractive,
      [
        '#!/usr/bin/env node',
        'const fs = require("node:fs");',
        `fs.writeFileSync(${JSON.stringify(argvFile)}, JSON.stringify(process.argv.slice(2)));`,
        'console.log("OpenAI Codex Ready");',
        'process.stdout.write("› \\n? for shortcuts\\n");',
        'let buf = "";',
        'process.stdin.setEncoding("utf8");',
        'let t;',
        'process.stdin.on("data", (c) => {',
        '  buf += c;',
        '  clearTimeout(t);',
        '  t = setTimeout(() => {',
        `    fs.writeFileSync(${JSON.stringify(receivedFile)}, buf);`,
        '    console.log("STAGE2_OPTS_OK");',
        '    process.exit(0);',
        '  }, 200);',
        '});',
      ].join('\n'),
      { mode: 0o755 },
    );

    // Test built-in `codex` profile with full agentOptions + `/goal` workflow
    store.updateAgentProfile('codex', { command: mockInteractive });
    const codexTask = store.createTask({
      title: 'Improve benchmark coverage',
      description: 'Add daemon capability tests',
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

    runner.dispatchTask(codexTask.id);
    await waitFor(() => fs.existsSync(receivedFile), 12_000);

    const stage1Argv = JSON.parse(fs.readFileSync(argvFile, 'utf8')) as string[];
    expect(stage1Argv).toEqual([
      '-m',
      'gpt-5.4',
      '-c',
      'model_reasoning_effort="xhigh"',
      '--approve-for-me',
      '--enable',
      'goals',
      '--search',
    ]);
    // Prompt MUST NOT appear in Stage 1 argv; it arrives via Stage 2 paste-buffer with `/goal` prefix!
    expect(stage1Argv.join(' ')).not.toContain('Improve benchmark coverage');
    const stage2Prompt = fs.readFileSync(receivedFile, 'utf8');
    expect(stage2Prompt).toContain('/goal Improve benchmark coverage');
    expect(stage2Prompt).toContain('Add daemon capability tests');

    // Also verify built-in `antigravity` profile with `/swarm` workflow & dispatch-time override
    fs.unlinkSync(argvFile);
    fs.unlinkSync(receivedFile);
    store.updateAgentProfile('antigravity', { command: mockInteractive });
    const agyTask = store.createTask({
      title: 'Parallel refactor',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'antigravity' },
    });

    runner.dispatchTask(agyTask.id, {
      agentOptions: {
        model: 'gemini-2.5-pro',
        effort: 'xhigh',
        permissionMode: 'turbo',
        workflow: '/swarm',
      },
    });
    await waitFor(() => fs.existsSync(receivedFile), 12_000);

    const agyStage1Argv = JSON.parse(fs.readFileSync(argvFile, 'utf8')) as string[];
    expect(agyStage1Argv).toEqual([
      '--model',
      'gemini-2.5-pro-xhigh',
      '--dangerously-skip-permissions',
      '--settings',
      '{"toolPermission":"always-proceed","allowNonWorkspaceAccess":true,"enableTerminalSandbox":false,"artifactReviewPolicy":"always-proceed","agentMode":""}',
    ]);
    expect(fs.readFileSync(receivedFile, 'utf8').trim()).toBe('/swarm Parallel refactor');
  });

  it('resumes historical sessions in Stage 1 and skips Stage 2 prompt injection when description is empty, while injecting follow-up description when non-empty', async () => {
    const argvFile = path.join(tmpDir, 'resume-argv.json');
    const receivedFile = path.join(tmpDir, 'resume-stage2-stdin.txt');
    const mockResumeCli = path.join(tmpDir, 'mock-resume-cli.sh');

    fs.writeFileSync(
      mockResumeCli,
      [
        '#!/usr/bin/env node',
        'const fs = require("node:fs");',
        `fs.writeFileSync(${JSON.stringify(argvFile)}, JSON.stringify(process.argv.slice(2)));`,
        'console.log("Resumed historical conversation");',
        'process.stdout.write("› \\n? for shortcuts\\n");',
        'let buf = "";',
        'process.stdin.setEncoding("utf8");',
        'let t;',
        'process.stdin.on("data", (c) => {',
        '  buf += c;',
        '  clearTimeout(t);',
        '  t = setTimeout(() => {',
        `    fs.writeFileSync(${JSON.stringify(receivedFile)}, buf);`,
        '  }, 150);',
        '});',
        'setTimeout(() => process.exit(0), 2500);',
      ].join('\n'),
      { mode: 0o755 },
    );

    // Case 1: Empty description on Codex resume -> Stage 1 passes `resume <id>`, Stage 2 MUST NOT inject task.title!
    store.updateAgentProfile('codex', { command: mockResumeCli });
    const emptyDescTask = store.createTask({
      title: '分析项目构成 (DO NOT RE-SEND AS USER PROMPT)',
      description: '',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'codex' },
      agentOptions: {
        model: 'gpt-5.4',
        permissionMode: 'auto',
      },
      resumeSessionId: '01a29b60-c1e4-7a10-b9b2-51779bb50ee8',
    });

    runner.dispatchTask(emptyDescTask.id);
    await waitFor(
      () =>
        store
          .getTask(emptyDescTask.id)
          ?.progressNote?.includes('Running OpenAI Codex in tmux (resumed session)') ===
        true,
      12_000,
    );

    // Wait briefly to guarantee nothing arrives on stdin after Stage 2 settles
    await new Promise((resolve) => setTimeout(resolve, 450));

    expect(JSON.parse(fs.readFileSync(argvFile, 'utf8'))).toEqual([
      '-m',
      'gpt-5.4',
      '--approve-for-me',
      'resume',
      '01a29b60-c1e4-7a10-b9b2-51779bb50ee8',
    ]);
    expect(fs.existsSync(receivedFile)).toBe(false);
    expect(store.getTask(emptyDescTask.id)?.progressNote).toBe(
      'Running OpenAI Codex in tmux (resumed session)',
    );

    // Case 2: Non-empty description on Claude resume -> Stage 1 passes `--resume <id>`, Stage 2 injects ONLY description (NOT title)!
    fs.unlinkSync(argvFile);
    store.updateAgentProfile('claude', { command: mockResumeCli });
    const withFollowUpTask = store.createTask({
      title: '历史标题不应重复发送',
      description: '请基于刚才的方案补充回归测试',
      workingDir: workDir,
      agentTarget: { kind: 'cli', profileId: 'claude' },
      agentOptions: {
        model: 'opus',
        permissionMode: 'plan',
      },
      resumeSessionId: '4fa9a86f-4763-4667-83bd-1a84e1c1d21d',
    });

    runner.dispatchTask(withFollowUpTask.id);
    await waitFor(() => fs.existsSync(receivedFile), 12_000);

    expect(JSON.parse(fs.readFileSync(argvFile, 'utf8'))).toEqual([
      '--model',
      'opus',
      '--permission-mode',
      'plan',
      '--resume',
      '4fa9a86f-4763-4667-83bd-1a84e1c1d21d',
    ]);
    const injectedText = fs.readFileSync(receivedFile, 'utf8').trim();
    expect(injectedText).toBe('请基于刚才的方案补充回归测试');
    expect(injectedText).not.toContain('历史标题不应重复发送');
  });

  it('focuses target window strictly in exact session without hijacking grouped view session or prefix-matching view session clients', async () => {
    const isoSession = `knotty-focus-iso-${process.pid}-${Date.now()}`;
    const viewSession = `${isoSession}-view-abc`;
    const exactPrimary = exactSessionTarget(isoSession);
    const exactView = exactSessionTarget(viewSession);

    const isoStore = new KnottyStore({
      statePath: path.join(tmpDir, 'focus-iso-state.json'),
    });
    const recordedFocus: FocusTerminalRequest[] = [];
    const isoRunner = new TmuxRunner({
      store: isoStore,
      sessionName: isoSession,
      pollIntervalMs: 120,
      stage2PollIntervalMs: 120,
      focusTerminalImpl: async (req) => {
        recordedFocus.push(req);
        return {
          focused: true,
          mechanism: 'iterm2',
          session: req.session,
          windowId: req.windowId,
          message: `Focused ${req.windowTarget}`,
        };
      },
    });

    const ptyClients: ChildProcess[] = [];
    const spawnAttachedPtyClient = (exactTargetSession: string): ChildProcess => {
      const holderPy = [
        'import os, pty, select, signal, sys',
        'pid, master_fd = pty.fork()',
        'if pid == 0:',
        '    os.environ["TERM"] = "xterm-256color"',
        '    os.execv(sys.argv[1], sys.argv[1:])',
        'def stop(_signum, _frame):',
        '    try: os.kill(pid, signal.SIGTERM)',
        '    except OSError: pass',
        '    sys.exit(0)',
        'signal.signal(signal.SIGTERM, stop)',
        'signal.signal(signal.SIGINT, stop)',
        'while True:',
        '    r, _, _ = select.select([master_fd], [], [], 0.1)',
        '    if r:',
        '        try:',
        '            if not os.read(master_fd, 4096): break',
        '        except OSError: break',
        '    wpid, _ = os.waitpid(pid, os.WNOHANG)',
        '    if wpid != 0: break',
      ].join('\n');
      const child = spawn(
        'python3',
        ['-c', holderPy, detectedTmux!, 'attach-session', '-t', exactTargetSession],
        { stdio: 'ignore' },
      );
      ptyClients.push(child);
      return child;
    };

    const getActiveWindowId = (exactSess: string): string =>
      execFileSync(
        detectedTmux!,
        ['display-message', '-p', '-t', `${exactSess}:`, '#{window_id}'],
        { encoding: 'utf8' },
      ).trim();

    const listExactClientTtys = (exactSess: string): string[] => {
      try {
        return execFileSync(
          detectedTmux!,
          ['list-clients', '-t', exactSess, '-F', '#{client_tty}'],
          { encoding: 'utf8' },
        )
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean);
      } catch {
        return [];
      }
    };

    try {
      const task1 = isoStore.createTask({
        title: 'Grouped focus window 1',
        description: 'echo FOCUS_ISO_W1',
        workingDir: workDir,
        agentTarget: { kind: 'cli', profileId: 'shell' },
      });
      const task2 = isoStore.createTask({
        title: 'Grouped focus window 2',
        description: 'echo FOCUS_ISO_W2',
        workingDir: workDir,
        agentTarget: { kind: 'cli', profileId: 'shell' },
      });

      const { run: run1 } = isoRunner.dispatchTask(task1.id);
      const { run: run2 } = isoRunner.dispatchTask(task2.id);
      const w1 = run1.tmuxWindowId!;
      const w2 = run2.tmuxWindowId!;
      expect(w1).not.toBe(w2);

      const idx1 = await isoRunner.resolveWindowIndexInSession(isoSession, w1);
      const idx2 = await isoRunner.resolveWindowIndexInSession(isoSession, w2);
      expect(idx1).toMatch(/^\d+$/);
      expect(idx2).toMatch(/^\d+$/);
      expect(idx1).not.toBe(idx2);

      // Select W1 in primary session S, then create grouped view session `${S}-view-abc` pinned to W1
      execFileSync(detectedTmux!, ['select-window', '-t', `${exactPrimary}:${idx1}`]);
      execFileSync(detectedTmux!, [
        'new-session',
        '-d',
        '-t',
        exactPrimary,
        '-s',
        viewSession,
      ]);
      execFileSync(detectedTmux!, ['select-window', '-t', `${exactView}:${idx1}`]);

      expect(getActiveWindowId(exactPrimary)).toBe(w1);
      expect(getActiveWindowId(exactView)).toBe(w1);

      // Attach a real PTY client to `${S}-view-abc` (simulating embedded SwiftTerm)
      // and another real PTY client to `S` (simulating iTerm2).
      spawnAttachedPtyClient(exactView);
      spawnAttachedPtyClient(exactPrimary);

      await waitFor(
        () =>
          listExactClientTtys(exactView).length === 1 &&
          listExactClientTtys(exactPrimary).length === 1,
        5_000,
      );
      const [viewTty] = listExactClientTtys(exactView);
      const [primaryTty] = listExactClientTtys(exactPrimary);
      expect(viewTty).toBeTruthy();
      expect(primaryTty).toBeTruthy();
      expect(viewTty).not.toBe(primaryTty);

      // Focus W2 via TmuxRunner.focusWindow:
      // 1) Primary session S MUST switch to W2
      // 2) Grouped view session `${S}-view-abc` MUST remain pinned on W1 (zero cross-session hijacking!)
      // 3) `clientTtys` MUST contain ONLY `=S`'s TTY, never `${S}-view-abc`'s TTY!
      const focusRes = await isoRunner.focusWindow(isoStore.getRun(run2.id)!);
      expect(focusRes.focused).toBe(true);
      expect(focusRes.windowId).toBe(w2);
      expect(getActiveWindowId(exactPrimary)).toBe(w2);
      expect(getActiveWindowId(exactView)).toBe(w1);

      expect(recordedFocus).toHaveLength(1);
      expect(recordedFocus[0]).toMatchObject({
        session: isoSession,
        exactSession: exactPrimary,
        windowId: w2,
        windowIndex: idx2!,
        windowTarget: `${exactPrimary}:${idx2!}`,
        clientTtys: [primaryTty!],
      });
      expect(recordedFocus[0]!.clientTtys).not.toContain(viewTty);

      // Verify exact-session isolation when primary session `S` is gone while `${S}-view-abc` still exists:
      // `hasWindow`, `resolveWindowIndexInSession`, `focusWindow`, and `killSessionForTesting`
      // MUST NEVER prefix-match `${S}-view-abc`!
      expect(isoRunner.killSessionForTesting(isoSession)).toBe(true);
      expect(isoRunner.hasWindow(isoSession, w1)).toBe(false);
      expect(await isoRunner.resolveWindowIndexInSession(isoSession, w2)).toBeNull();
      await expect(isoRunner.focusWindow(isoStore.getRun(run2.id)!)).rejects.toThrow(
        /no longer open/,
      );
      // View session is still alive and untouched by `killSessionForTesting(isoSession)`
      expect(isoRunner.hasWindow(viewSession, w1)).toBe(true);
      expect(isoRunner.killSessionForTesting(isoSession)).toBe(false);
      expect(isoRunner.hasWindow(viewSession, w1)).toBe(true);
    } finally {
      for (const child of ptyClients) {
        try {
          child.kill('SIGTERM');
        } catch {
          // Ignore already exited child.
        }
      }
      await isoRunner.shutdown();
      isoRunner.killSessionForTesting(viewSession);
      isoRunner.killSessionForTesting(isoSession);

      // Verify zero leftover test sessions (`S` and `${S}-view-abc`)
      for (const exactSess of [exactView, exactPrimary]) {
        let stillExists = false;
        try {
          execFileSync(detectedTmux!, ['has-session', '-t', exactSess], {
            stdio: 'ignore',
          });
          stillExists = true;
        } catch {
          stillExists = false;
        }
        expect(stillExists).toBe(false);
      }
    }
  });

  it('pre-assigns --session-id for new Claude runs, auto-binds Codex session IDs, prevents duplicate re-dispatch, supports live-window reuse, freshSession, and passive re-attachment', async () => {
    const isoSession = `knotty-test-act-${process.pid}-${Date.now()}`;
    const codexSessionsDir = path.join(tmpDir, 'codex-sessions');
    const today = new Date();
    const dayDir = path.join(
      codexSessionsDir,
      String(today.getFullYear()),
      String(today.getMonth() + 1).padStart(2, '0'),
      String(today.getDate()).padStart(2, '0'),
    );
    fs.mkdirSync(dayDir, { recursive: true });

    const isoStatePath = path.join(tmpDir, 'act-state.json');
    const isoStore = new KnottyStore({ statePath: isoStatePath });

    const claudeArgvFile = path.join(tmpDir, 'claude-argv.json');
    const claudeStdinFile = path.join(tmpDir, 'claude-stdin.log');
    const mockClaude = path.join(tmpDir, 'mock-claude-session.cjs');
    fs.writeFileSync(
      mockClaude,
      [
        '#!/usr/bin/env node',
        'const fs = require("node:fs");',
        `fs.writeFileSync(${JSON.stringify(claudeArgvFile)}, JSON.stringify(process.argv.slice(2)));`,
        'process.stdout.write("Claude Code v2.1.347\\n❯ Try \\"fix\\"\\n  ⏸ manual mode on · ? for shortcuts · ← for agents\\n");',
        'process.stdin.setEncoding("utf8");',
        'let buf = "";',
        'let timer;',
        'process.stdin.on("data", (chunk) => {',
        '  buf += chunk;',
        '  clearTimeout(timer);',
        '  timer = setTimeout(() => {',
        '    const msg = buf.trim();',
        '    buf = "";',
        '    if (!msg) return;',
        `    fs.appendFileSync(${JSON.stringify(claudeStdinFile)}, msg + "\\n---END---\\n");`,
        '    if (msg.includes("EXIT_NOW")) {',
        '      process.stdout.write("\\n● 已完成所有更改。\\n❯ \\n? for shortcuts\\n");',
        '      setTimeout(() => process.exit(0), 100);',
        '      return;',
        '    }',
        '    if (msg.includes("ASK_QUESTION")) {',
        '      process.stdout.write("\\n● 已准备就绪，是否继续部署到生产环境？\\n❯ \\n  ⏸ manual mode on · ? for shortcuts\\n");',
        '      return;',
        '    }',
        '    process.stdout.write("\\n● 首轮任务已完成，测试全部通过。\\n❯ \\n  ⏸ manual mode on · ? for shortcuts\\n");',
        '  }, 240);',
        '});',
        'setTimeout(() => process.exit(0), 25000);',
      ].join('\n'),
      { mode: 0o755 },
    );

    const codexNewUuid = '77777777-7777-4777-8777-777777777777';
    const codexArgvFile = path.join(tmpDir, 'codex-argv.json');
    const codexStdinFile = path.join(tmpDir, 'codex-stdin.log');
    const mockCodex = path.join(tmpDir, 'mock-codex-session.cjs');
    fs.writeFileSync(
      mockCodex,
      [
        '#!/usr/bin/env node',
        'const fs = require("node:fs");',
        'const path = require("node:path");',
        `fs.writeFileSync(${JSON.stringify(codexArgvFile)}, JSON.stringify(process.argv.slice(2)));`,
        'const isResume = process.argv.includes("resume");',
        'if (!isResume) {',
        `  const rollout = path.join(${JSON.stringify(dayDir)}, "rollout-2026-12-22T12-00-00-${codexNewUuid}.jsonl");`,
        `  fs.writeFileSync(rollout, JSON.stringify({ type: "session_meta", payload: { cwd: ${JSON.stringify(workDir)} } }) + "\\n");`,
        '}',
        'process.stdout.write("╭─ OpenAI Codex ─╮\\n› Ask Codex to do anything\\n  ? for shortcuts\\n");',
        'process.stdin.setEncoding("utf8");',
        'let buf = "";',
        'let timer;',
        'process.stdin.on("data", (chunk) => {',
        '  buf += chunk;',
        '  clearTimeout(timer);',
        '  timer = setTimeout(() => {',
        '    const msg = buf.trim();',
        '    buf = "";',
        '    if (!msg) return;',
        `    fs.appendFileSync(${JSON.stringify(codexStdinFile)}, msg + "\\n---END---\\n");`,
        '    process.stdout.write("\\n• 已完成分析，请确认是否开始修改？\\n› Ask Codex to do anything\\n  ? for shortcuts\\n");',
        '  }, 240);',
        '});',
        'setTimeout(() => process.exit(0), 25000);',
      ].join('\n'),
      { mode: 0o755 },
    );

    isoStore.updateAgentProfile('claude', { command: mockClaude });
    isoStore.updateAgentProfile('codex', { command: mockCodex });

    const isoRunner = new TmuxRunner({
      store: isoStore,
      sessionName: isoSession,
      pollIntervalMs: 120,
      activityPollIntervalMs: 180,
      sessionCaptureScheduleMs: [250, 750, 1_500, 3_000, 6_000],
      sessionCaptureOptions: { codexSessionsDir },
      stage2PollIntervalMs: 120,
    });

    let restartedRunner: TmuxRunner | null = null;
    try {
      // 1) Pre-assigned `--session-id <uuid>` for brand-new Claude run
      const claudeTask = isoStore.createTask({
        title: 'Build auth module',
        description: 'Implement OAuth refresh flow',
        workingDir: workDir,
        agentTarget: { kind: 'cli', profileId: 'claude' },
      });

      const firstDispatch = isoRunner.dispatchTask(claudeTask.id);
      const boundClaudeId = firstDispatch.task.resumeSessionId;
      expect(boundClaudeId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      expect(firstDispatch.task.sessionProfileId).toBe('claude');
      expect(firstDispatch.task.sessionBoundAt).toBeTruthy();
      expect(firstDispatch.run.resumeSessionId).toBe(boundClaudeId);
      expect(firstDispatch.run.sessionProfileId).toBe('claude');

      await waitFor(
        () =>
          fs.existsSync(claudeStdinFile) &&
          fs.readFileSync(claudeStdinFile, 'utf8').includes('Implement OAuth refresh flow'),
        12_000,
      );
      expect(JSON.parse(fs.readFileSync(claudeArgvFile, 'utf8'))).toEqual([
        '--session-id',
        boundClaudeId,
      ]);

      await waitFor(
        () =>
          isoStore.getTask(claudeTask.id)?.initialPromptDispatched === true &&
          isoStore.getTask(claudeTask.id)?.agentActivity === 'turn_completed',
        12_000,
      );

      // 2) Reuse Live Window: re-dispatch WITHOUT freshSession -> NO duplicate window, NO duplicate prompt!
      const windowsBefore = execFileSync(
        detectedTmux!,
        ['list-windows', '-t', exactSessionTarget(isoSession), '-F', '#{window_id}'],
        { encoding: 'utf8' },
      )
        .trim()
        .split('\n');
      const stdinSnapshotBeforeReuse = fs.readFileSync(claudeStdinFile, 'utf8');

      const reusedResult = isoRunner.dispatchTask(claudeTask.id);
      expect(reusedResult.run.id).toBe(firstDispatch.run.id);
      await new Promise((r) => setTimeout(r, 350));

      const windowsAfter = execFileSync(
        detectedTmux!,
        ['list-windows', '-t', exactSessionTarget(isoSession), '-F', '#{window_id}'],
        { encoding: 'utf8' },
      )
        .trim()
        .split('\n');
      expect(windowsAfter).toEqual(windowsBefore);
      expect(fs.readFileSync(claudeStdinFile, 'utf8')).toBe(stdinSnapshotBeforeReuse);

      // 3) Reuse Live Window WITH explicit `followUpPrompt` -> steers ONLY followUpPrompt, transitions to needs_input!
      isoRunner.dispatchTask(claudeTask.id, {
        followUpPrompt: 'ASK_QUESTION please check deployment',
      });
      await waitFor(
        () => isoStore.getTask(claudeTask.id)?.agentActivity === 'needs_input',
        10_000,
      );
      const afterFollowUpTask = isoStore.getTask(claudeTask.id)!;
      expect(afterFollowUpTask.agentActivityDetail).toContain('是否继续部署到生产环境');
      expect(afterFollowUpTask.progressMilestones?.length).toBeGreaterThanOrEqual(1);

      // 4) Exit Claude CLI back to bare zsh shell -> re-dispatch uses `--resume <boundClaudeId>` SILENTLY (ZERO re-send of title/description!)
      isoRunner.dispatchTask(claudeTask.id, { followUpPrompt: 'EXIT_NOW' });
      await waitFor(() => {
        const cmd = execFileSync(
          detectedTmux!,
          ['display-message', '-p', '-t', firstDispatch.run.tmuxPaneId!, '#{pane_current_command}'],
          { encoding: 'utf8' },
        ).trim();
        return cmd === 'zsh' || cmd === 'bash' || cmd === 'sh';
      }, 10_000);

      fs.unlinkSync(claudeArgvFile);
      const stdinBeforeSilentResume = fs.readFileSync(claudeStdinFile, 'utf8');
      const resumedDispatch = isoRunner.dispatchTask(claudeTask.id);
      expect(resumedDispatch.run.id).not.toBe(firstDispatch.run.id);
      await waitFor(() => fs.existsSync(claudeArgvFile), 12_000);
      expect(JSON.parse(fs.readFileSync(claudeArgvFile, 'utf8'))).toEqual([
        '--resume',
        boundClaudeId,
      ]);
      await waitFor(
        () =>
          isoStore
            .getTask(claudeTask.id)
            ?.progressNote?.includes('Running Claude Code in tmux (resumed session)') === true,
        12_000,
      );
      await new Promise((r) => setTimeout(r, 350));
      // ZERO duplicate prompt injected on silent resume!
      expect(fs.readFileSync(claudeStdinFile, 'utf8')).toBe(stdinBeforeSilentResume);

      // 5) Explicit `freshSession: true` clears old session ID, assigns a brand-new UUID, and injects fresh prompt!
      fs.unlinkSync(claudeArgvFile);
      const freshDispatch = isoRunner.dispatchTask(claudeTask.id, { freshSession: true });
      expect(freshDispatch.task.resumeSessionId).toBeTruthy();
      expect(freshDispatch.task.resumeSessionId).not.toBe(boundClaudeId);
      await waitFor(
        () => fs.readFileSync(claudeStdinFile, 'utf8').length > stdinBeforeSilentResume.length,
        12_000,
      );
      expect(JSON.parse(fs.readFileSync(claudeArgvFile, 'utf8'))).toEqual([
        '--session-id',
        freshDispatch.task.resumeSessionId,
      ]);

      // 6) Auto-discovery for Codex session ID + passive re-attachment after simulated daemon restart!
      const codexTask = isoStore.createTask({
        title: 'Analyze query planner',
        description: 'Inspect SQL index usage',
        workingDir: workDir,
        agentTarget: { kind: 'cli', profileId: 'codex' },
      });
      const codexDispatch = isoRunner.dispatchTask(codexTask.id);
      expect(codexDispatch.task.resumeSessionId).toBeNull();

      await waitFor(
        () => isoStore.getTask(codexTask.id)?.resumeSessionId === codexNewUuid,
        12_000,
      );
      expect(isoStore.getTask(codexTask.id)?.sessionProfileId).toBe('codex');
      expect(isoStore.getRun(codexDispatch.run.id)?.resumeSessionId).toBe(codexNewUuid);
      expect(
        isoStore
          .getTaskLogs(codexTask.id)
          .some((l) => l.text.includes(`Bound codex session ID: ${codexNewUuid}`)),
      ).toBe(true);

      // Wait until mock codex finishes replying with a question, then simulate daemon restart & passive re-attach
      await waitFor(
        () => isoStore.getTask(codexTask.id)?.agentActivity === 'needs_input',
        12_000,
      );

      // Set an MCP-style progress & progressNote, reset agentActivity to 'idle' on disk to verify passive re-attachment
      isoStore.updateTask(codexTask.id, {
        progress: 72,
        progressNote: 'MCP precision progress note',
        agentActivity: 'idle',
        agentActivityDetail: null,
      });

      await isoRunner.shutdown();

      // Re-hydrate store & start a fresh TmuxRunner -> call reattachExistingLiveWindows()
      const restartedStore = new KnottyStore({ statePath: isoStatePath });
      restartedRunner = new TmuxRunner({
        store: restartedStore,
        sessionName: isoSession,
        pollIntervalMs: 120,
        activityPollIntervalMs: 150,
        sessionCaptureOptions: { codexSessionsDir },
      });
      const codexStdinBeforeReattach = fs.readFileSync(codexStdinFile, 'utf8');
      const attachedCount = restartedRunner.reattachExistingLiveWindows();
      expect(attachedCount).toBeGreaterThanOrEqual(1);

      // Passive monitor immediately re-classifies live pane as `needs_input` WITHOUT sending any prompt OR overwriting MCP progress/progressNote!
      await waitFor(
        () => restartedStore.getTask(codexTask.id)?.agentActivity === 'needs_input',
        8_000,
      );
      const reattachedCodexTask = restartedStore.getTask(codexTask.id)!;
      expect(reattachedCodexTask.agentActivityDetail).toContain('请确认是否开始修改');
      expect(reattachedCodexTask.progress).toBe(72);
      expect(reattachedCodexTask.progressNote).toBe('MCP precision progress note');
      expect(fs.readFileSync(codexStdinFile, 'utf8')).toBe(codexStdinBeforeReattach);
    } finally {
      await isoRunner.shutdown();
      if (restartedRunner) {
        await restartedRunner.shutdown();
      }
      isoRunner.killSessionForTesting(isoSession);
    }
  }, 30_000);
});
