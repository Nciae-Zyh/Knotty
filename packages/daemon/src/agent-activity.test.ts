import { describe, expect, it } from 'vitest';
import {
  classifyAgentActivity,
  detectAssistantQuestion,
  extractLastAssistantTextFromPane,
  isBareShellCommand,
} from './agent-activity.js';

describe('agent-activity classifier', () => {
  it('recognizes bare shell commands cleanly', () => {
    expect(isBareShellCommand('zsh')).toBe(true);
    expect(isBareShellCommand('-zsh')).toBe(true);
    expect(isBareShellCommand('/bin/bash')).toBe(true);
    expect(isBareShellCommand('fish')).toBe(true);
    expect(isBareShellCommand('codex')).toBe(false);
    expect(isBareShellCommand('2.1.347')).toBe(false);
    expect(isBareShellCommand(null)).toBe(false);
  });

  it('Rule 1: classifies dead pane or exited CLI back at bare shell', () => {
    expect(
      classifyAgentActivity({
        profileId: 'codex',
        paneText: 'Pane is dead (status 0, Tue Dec 22)',
        paneDead: true,
        hasDispatchedPrompt: true,
      }),
    ).toMatchObject({
      activity: 'turn_completed',
      detail: 'CLI session exited — click Resume to continue',
    });

    expect(
      classifyAgentActivity({
        profileId: 'codex',
        paneText: 'Pane is dead (status 0)',
        paneDead: true,
        hasDispatchedPrompt: false,
      }),
    ).toMatchObject({
      activity: 'idle',
      detail: null,
    });

    // Exited CLI back at bare zsh prompt (no CLI footer visible)
    expect(
      classifyAgentActivity({
        profileId: 'antigravity',
        paneText: 'dev@mac Knotty % agy\nSession ended.\ndev@mac Knotty %',
        paneCurrentCommand: 'zsh',
        hasDispatchedPrompt: true,
      }),
    ).toMatchObject({
      activity: 'turn_completed',
      detail: 'CLI session exited — click Resume to continue',
    });

    // Shell profile: running foreground node process -> working; back at zsh -> turn_completed
    expect(
      classifyAgentActivity({
        profileId: 'shell',
        paneText: 'dev@mac Knotty % pnpm test\nRunning vitest...',
        paneCurrentCommand: 'node',
        hasDispatchedPrompt: true,
      }),
    ).toMatchObject({
      activity: 'working',
      detail: 'Running: node',
    });

    expect(
      classifyAgentActivity({
        profileId: 'shell',
        paneText: 'dev@mac Knotty % echo DONE\nDONE\ndev@mac Knotty %',
        paneCurrentCommand: 'zsh',
        hasDispatchedPrompt: true,
      }),
    ).toMatchObject({
      activity: 'turn_completed',
      detail: 'DONE',
    });
  });

  it('Rule 2: prioritizes interactive approval & multi-choice widgets as needs_input', () => {
    // Claude Code command permission prompt
    const claudeApproval = classifyAgentActivity({
      profileId: 'claude',
      paneText: [
        '● Bash(git push origin main)',
        'Do you want to proceed?',
        '  ❯ 1. Yes',
        "    2. Yes, and don't ask again for git push commands",
        '    3. No',
      ].join('\n'),
      paneCurrentCommand: '2.1.347',
      hasDispatchedPrompt: true,
    });
    expect(claudeApproval.activity).toBe('needs_input');
    expect(claudeApproval.detail).toContain('Do you want to proceed?');
    expect(claudeApproval.detail).toContain('Bash(git push origin main)');

    // Claude Bypass Permissions warning modal contains `esc to cancel` — MUST still be needs_input, NEVER working!
    const claudeModal = classifyAgentActivity({
      profileId: 'claude',
      paneText: [
        'WARNING: Claude Code running in Bypass Permissions mode',
        'By proceeding, you accept all responsibility for actions taken.',
        '  ❯ No, exit',
        '    Yes, I accept',
        '  enter to confirm · esc to cancel',
      ].join('\n'),
      paneCurrentCommand: '2.1.347',
      hasDispatchedPrompt: true,
    });
    expect(claudeModal.activity).toBe('needs_input');
    expect(claudeModal.detail).toContain('responsibility');

    // Multi-choice question widget
    const multiChoice = classifyAgentActivity({
      profileId: 'antigravity',
      paneText: [
        'Which database migration strategy should we use?',
        '  ❯ 1. Online zero-downtime migration',
        '    2. Maintenance window migration',
        '  ↑/↓ to navigate · Enter to select · Esc to cancel',
      ].join('\n'),
      paneCurrentCommand: 'agy',
      hasDispatchedPrompt: true,
    });
    expect(multiChoice.activity).toBe('needs_input');
    expect(multiChoice.detail).toBe('Which database migration strategy should we use?');

    // Simple [y/N] confirmation
    const ynPrompt = classifyAgentActivity({
      profileId: 'aider',
      paneText: 'Add src/auth.ts to the chat? [Y/n]',
      paneCurrentCommand: 'aider',
      hasDispatchedPrompt: true,
    });
    expect(ynPrompt.activity).toBe('needs_input');
    expect(ynPrompt.detail).toContain('Add src/auth.ts to the chat?');
  });

  it('Rule 3: detects Antigravity (agy) inner-agent working states accurately and ignores open-process active hint when idle', () => {
    // Active background command
    const bgCmd = classifyAgentActivity({
      profileId: 'antigravity',
      paneText: [
        '● [15:10:04] pnpm --filter @knotty/daemon test running',
        '────────────────────────────────────────',
        '> ',
        'esc to cancel · 1 task(s)',
      ].join('\n'),
      paneCurrentCommand: 'agy',
      hasDispatchedPrompt: true,
    });
    expect(bgCmd.activity).toBe('working');
    expect(bgCmd.detail).toBe('Background command: pnpm --filter @knotty/daemon test');

    // Active subagents
    const subagents = classifyAgentActivity({
      profileId: 'antigravity',
      paneText: [
        '● Agent(session-activity-backend) running...',
        '────────────────────────────────────────',
        '2 subagent · esc to cancel',
      ].join('\n'),
      paneCurrentCommand: 'agy',
      hasDispatchedPrompt: true,
    });
    expect(subagents.activity).toBe('working');
    expect(subagents.detail).toBe('Working · 2 subagent');

    // Active task(s)
    const tasksRunning = classifyAgentActivity({
      profileId: 'antigravity',
      paneText: [
        '○ Thinking about schema migration',
        '────────────────────────────────────────',
        '3 task(s)',
      ].join('\n'),
      paneCurrentCommand: 'agy',
      hasDispatchedPrompt: true,
    });
    expect(tasksRunning.activity).toBe('working');
    expect(tasksRunning.detail).toBe('Working · 3 task(s)');

    // Active esc to cancel with tool trace
    const escCancel = classifyAgentActivity({
      profileId: 'antigravity',
      paneText: [
        '● Ran (git status --short)',
        '░ Running command...',
        'esc to cancel',
      ].join('\n'),
      paneCurrentCommand: 'agy',
      hasDispatchedPrompt: true,
    });
    expect(escCancel.activity).toBe('working');
    expect(escCancel.detail).toContain('Running command');

    // CRITICAL: agy sitting IDLE at `? for shortcuts` with `agy conversations list` saying `active`
    // MUST NOT falsely report `working`!
    const settledIdleAgy = classifyAgentActivity({
      profileId: 'antigravity',
      paneText: [
        '> 请优化 session 绑定逻辑',
        '● Ran (pnpm test)',
        '已完成所有后端改造，38 个单元测试全部通过。',
        '────────────────────────────────────────',
        '> ',
        '? for shortcuts · 0 task(s)',
      ].join('\n'),
      paneCurrentCommand: 'agy',
      sessionFileHint: { activity: 'working', detail: 'Session Optimization' },
      hasDispatchedPrompt: true,
    });
    expect(settledIdleAgy.activity).toBe('turn_completed');
    expect(settledIdleAgy.detail).toBe('已完成所有后端改造，38 个单元测试全部通过。');
  });

  it('Rule 3: detects Codex and Claude Code working states and strips noisy timer suffixes', () => {
    const codexWorking = classifyAgentActivity({
      profileId: 'codex',
      paneText: [
        '› Refactor activity classifier',
        '• Inspecting project architecture components (58s • esc to interrupt)',
        '› ',
        '  tab to queue message · 84% context left',
      ].join('\n'),
      paneCurrentCommand: 'codex',
      hasDispatchedPrompt: true,
    });
    expect(codexWorking.activity).toBe('working');
    expect(codexWorking.detail).toBe('Inspecting project architecture components');

    // Codex sessionFileHint working when pane does not show idle prompt
    const codexHintWorking = classifyAgentActivity({
      profileId: 'codex',
      paneText: '› Fix bug\n• Working on auth middleware',
      paneCurrentCommand: 'codex',
      sessionFileHint: { activity: 'working', detail: 'Tool: shell_command' },
      hasDispatchedPrompt: true,
    });
    expect(codexHintWorking.activity).toBe('working');

    // Claude Code active spinner
    const claudeWorking = classifyAgentActivity({
      profileId: 'claude',
      paneText: [
        '❯ Run full build and verify',
        '✳ Crunching… (esc to interrupt · 14s · ↑ 1.2k tokens)',
        '────────────────────',
        '❯ ',
      ].join('\n'),
      paneCurrentCommand: '2.1.347',
      hasDispatchedPrompt: true,
    });
    expect(claudeWorking.activity).toBe('working');
    expect(claudeWorking.detail).toBe('Crunching…');
  });

  it('Rule 4: distinguishes idle, assistant question (needs_input), URL/code question marks (turn_completed), and Swarm [done]', () => {
    // Welcome screen before any prompt -> idle
    const freshCodex = classifyAgentActivity({
      profileId: 'codex',
      paneText: [
        '╭─── OpenAI Codex ───╮',
        '│ model: gpt-5.4     │',
        '╰────────────────────╯',
        '› Ask Codex to do anything',
        '  ? for shortcuts · 100% context left',
      ].join('\n'),
      paneCurrentCommand: 'codex',
      hasDispatchedPrompt: false,
    });
    expect(freshCodex.activity).toBe('idle');
    expect(freshCodex.detail).toBeNull();

    // Ended turn asking a Chinese question -> needs_input
    const cnQuestion = classifyAgentActivity({
      profileId: 'codex',
      paneText: [
        '› 帮我看一下数据库迁移方案',
        '• 已经整理了两种迁移方案：方案 A 在线双写，方案 B 停机切换。',
        '你希望先执行方案 A 还是方案 B？',
        '› Ask Codex to do anything',
        '  ? for shortcuts · 91% context left',
      ].join('\n'),
      paneCurrentCommand: 'codex',
      hasDispatchedPrompt: true,
    });
    expect(cnQuestion.activity).toBe('needs_input');
    expect(cnQuestion.detail).toBe('你希望先执行方案 A 还是方案 B？');

    // Ended turn with explicit confirmation phrase (without `?`) -> needs_input
    const cnConfirm = classifyAgentActivity({
      profileId: 'antigravity',
      paneText: [
        '> 准备发版',
        '改动已全部构建通过。如需我继续推送到远端并打 tag，请直接告知。',
        '────────────────────',
        '> ',
        '? for shortcuts',
      ].join('\n'),
      paneCurrentCommand: 'agy',
      hasDispatchedPrompt: true,
    });
    expect(cnConfirm.activity).toBe('needs_input');
    expect(cnConfirm.detail).toContain('请直接告知');

    // URL query string `?` and inline code `foo?: string` MUST NOT false-trigger needs_input!
    const urlAndCodeReply = classifyAgentActivity({
      profileId: 'claude',
      paneText: [
        '❯ Check API endpoint and TypeScript interface',
        '● Updated interface with `followUpPrompt?: string` and verified https://docs.example.com/api?v=2&mode=strict works properly.',
        '────────────────────',
        '❯ ',
        '  ⏸ manual mode on · ? for shortcuts · ← for agents',
      ].join('\n'),
      paneCurrentCommand: '2.1.347',
      hasDispatchedPrompt: true,
    });
    expect(urlAndCodeReply.activity).toBe('turn_completed');
    expect(urlAndCodeReply.detail).toContain('followUpPrompt?: string');

    // Swarm [done] summary extracted cleanly
    const swarmDone = classifyAgentActivity({
      profileId: 'antigravity',
      paneText: [
        '> 完成任务',
        '@coordinator [done] All 4 packages built and 112 tests passed.',
        '────────────────────',
        '> ',
        '? for shortcuts',
      ].join('\n'),
      paneCurrentCommand: 'agy',
      hasDispatchedPrompt: true,
    });
    expect(swarmDone.activity).toBe('turn_completed');
    expect(swarmDone.detail).toBe('All 4 packages built and 112 tests passed.');

    // Session file hint lastAssistantText is used when cleaner/structured
    const hintQuestion = classifyAgentActivity({
      profileId: 'codex',
      paneText: '› Ask Codex to do anything\n  ? for shortcuts',
      paneCurrentCommand: 'codex',
      sessionFileHint: {
        activity: 'turn_completed',
        lastAssistantText: 'Tests passed. Should I proceed with publishing the release?',
      },
      hasDispatchedPrompt: true,
    });
    expect(hintQuestion.activity).toBe('needs_input');
    expect(hintQuestion.detail).toBe('Should I proceed with publishing the release?');
  });

  it('extractLastAssistantTextFromPane and detectAssistantQuestion handle edge cases cleanly', () => {
    expect(detectAssistantQuestion('See https://a.com/x?a=1 and `x ? y : z`. Done.')).toBeNull();
    expect(detectAssistantQuestion('Would you like me to commit these changes?')).toBe(
      'Would you like me to commit these changes?',
    );
    expect(detectAssistantQuestion('请确认是否需要清理旧缓存')).toBe('请确认是否需要清理旧缓存');

    const extracted = extractLastAssistantTextFromPane(
      [
        '› First user message',
        '• Old assistant answer?',
        '› Second user message',
        '• Ran vitest',
        '• All checks are now green.',
        '› Ask Codex to do anything',
        '  ? for shortcuts',
      ].join('\n'),
      'codex',
    );
    expect(extracted).toBe('All checks are now green.');
  });
});
