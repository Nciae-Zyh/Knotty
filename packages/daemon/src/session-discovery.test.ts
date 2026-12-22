import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  ExternalAgentSessionsResponse,
  Task,
  AgentRun,
} from '@knotty/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  detectNewlyCreatedSessionId,
  discoverClaudeSessions,
  discoverCodexSessions,
  discoverExternalAgentSessions,
  parseAgyConversationsListOutput,
  readSessionFileActivityHint,
  resetAgyActivityCacheForTesting,
  snapshotKnownSessionIds,
} from './session-discovery.js';
import { startKnottyDaemon, type KnottyDaemonHandle } from './server.js';

const SAMPLE_AGY_OUTPUT = `Saved conversations: 4 (total 27.6 MB)

ID                                    SIZE      MODIFIED          STATUS  TITLE
d723c71b-02f4-4049-bbdb-27cf51fcc14a  9.7 MB    2026-12-22 12:03  active  API Auth and Caching Refactor
9002b892-6d67-4390-aaa0-4a54ebb8d4d1  18.4 MB   2026-12-22 11:53  idle    (untitled)
52d16900-77d3-4697-8455-5b4a8155d354  3.4 MB    2026-12-22 12:03  idle    Frontend And Backend Test Verification
a621ca58-4416-4ecc-a64c-55c8a75916d0  544.0 KB  2026-12-08 10:19  idle    /plan 独立只读源码复核

Showing 4 of 4 conversations.
`;

describe('session-discovery', () => {
  let tmpDir: string;
  let codexIndexPath: string;
  let codexSessionsDir: string;
  let claudeHistoryPath: string;
  let workDirA: string;
  let workDirB: string;
  let daemon: KnottyDaemonHandle | null = null;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knotty-session-disc-'));
    codexIndexPath = path.join(tmpDir, 'codex', 'session_index.jsonl');
    codexSessionsDir = path.join(tmpDir, 'codex', 'sessions');
    claudeHistoryPath = path.join(tmpDir, 'claude', 'history.jsonl');
    workDirA = path.join(tmpDir, 'repo-alpha');
    workDirB = path.join(tmpDir, 'repo-beta');

    fs.mkdirSync(path.dirname(codexIndexPath), { recursive: true });
    fs.mkdirSync(path.join(codexSessionsDir, '2026', '12', '22'), {
      recursive: true,
    });
    fs.mkdirSync(path.dirname(claudeHistoryPath), { recursive: true });
    fs.mkdirSync(workDirA, { recursive: true });
    fs.mkdirSync(workDirB, { recursive: true });
  });

  afterEach(async () => {
    if (daemon) {
      await daemon.close();
      daemon = null;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('discovers Codex sessions, deduplicates keeping latest updated_at, and extracts cwd from >16KB rollout headers', () => {
    const id1 = '01a29b60-c1e4-7a10-b9b2-51779bb50ee8';
    const id2 = '01a29b58-2ffa-74d3-8131-151b6066b630';

    fs.writeFileSync(
      codexIndexPath,
      [
        JSON.stringify({
          id: id1,
          thread_name: '旧标题',
          updated_at: '2026-12-22T01:00:00.000Z',
        }),
        'not-valid-json',
        JSON.stringify({
          id: id1,
          thread_name: '分析项目构成',
          updated_at: '2026-12-22T02:30:00.000Z',
        }),
        JSON.stringify({
          id: id2,
          thread_name: 'Build onboarding animation',
          updated_at: '2026-12-22T01:27:01.000Z',
        }),
      ].join('\n'),
      'utf8',
    );

    // Rollout 1: huge >16KB session_meta line 1 (mimicking real Codex base_instructions)
    const hugePrompt = 'A'.repeat(20_000);
    const rollout1Path = path.join(
      codexSessionsDir,
      '2026',
      '12',
      '22',
      `rollout-2026-12-22T09-32-19-${id1}.jsonl`,
    );
    fs.writeFileSync(
      rollout1Path,
      `${JSON.stringify({
        timestamp: '2026-12-22T01:32:19.400Z',
        type: 'session_meta',
        payload: {
          id: id1,
          cwd: workDirA,
          base_instructions: { text: hugePrompt },
        },
      })}\n`,
      'utf8',
    );

    // Rollout 2: compact session_meta + user_message preview
    const rollout2Path = path.join(
      codexSessionsDir,
      '2026',
      '12',
      '22',
      `rollout-2026-12-22T09-22-57-${id2}.jsonl`,
    );
    fs.writeFileSync(
      rollout2Path,
      [
        JSON.stringify({
          type: 'session_meta',
          payload: { id: id2, cwd: workDirB },
        }),
        JSON.stringify({
          type: 'event_msg',
          payload: {
            type: 'user_message',
            message: 'Create a smooth 60fps loading animation',
          },
        }),
      ].join('\n'),
      'utf8',
    );

    const sessions = discoverCodexSessions({ codexIndexPath, codexSessionsDir });
    expect(sessions).toHaveLength(2);

    const s1 = sessions.find((s) => s.id === id1)!;
    expect(s1.profileId).toBe('codex');
    expect(s1.agentName).toBe('OpenAI Codex');
    expect(s1.title).toBe('分析项目构成');
    expect(s1.updatedAt).toBe('2026-12-22T02:30:00.000Z');
    expect(s1.workingDir).toBe(workDirA);

    const s2 = sessions.find((s) => s.id === id2)!;
    expect(s2.workingDir).toBe(workDirB);
    expect(s2.preview).toBe('Create a smooth 60fps loading animation');
  });

  it('discovers Claude Code sessions from history.jsonl, skipping bare slash commands for title', () => {
    const sid1 = '4fa9a86f-4763-4667-83bd-1a84e1c1d21d';
    const sid2 = '6293f17a-d67d-468c-889d-2f3dace4d6c1';

    fs.writeFileSync(
      claudeHistoryPath,
      [
        JSON.stringify({
          display: '/effort',
          timestamp: 1795671800000,
          project: workDirA,
          sessionId: sid1,
        }),
        JSON.stringify({
          display: '/theme',
          timestamp: 1795671810000,
          project: workDirA,
          sessionId: sid1,
        }),
        JSON.stringify({
          display: '将 feature 合并到 runtime 中并推送',
          timestamp: 1795671894630,
          project: workDirA,
          sessionId: sid1,
        }),
        JSON.stringify({
          display: '后端也需要合并呀，你看看后端是否修改了。',
          timestamp: 1795672174741,
          project: workDirA,
          sessionId: sid1,
        }),
        JSON.stringify({
          display: '单条测试消息',
          timestamp: 1795600000000,
          project: workDirB,
          sessionId: sid2,
        }),
      ].join('\n'),
      'utf8',
    );

    const sessions = discoverClaudeSessions({ claudeHistoryPath });
    expect(sessions).toHaveLength(2);

    const s1 = sessions.find((s) => s.id === sid1)!;
    expect(s1.profileId).toBe('claude');
    expect(s1.agentName).toBe('Claude Code');
    expect(s1.title).toBe('将 feature 合并到 runtime 中并推送');
    expect(s1.preview).toBe('后端也需要合并呀，你看看后端是否修改了。');
    expect(s1.workingDir).toBe(workDirA);
    expect(s1.updatedAt).toBe(new Date(1795672174741).toISOString());

    const s2 = sessions.find((s) => s.id === sid2)!;
    expect(s2.title).toBe('单条测试消息');
    expect(s2.preview).toBeNull();
    expect(s2.workingDir).toBe(workDirB);
  });

  it('parses agy conversations list output, labels (untitled), preserves active status & sizeText', () => {
    const sessions = parseAgyConversationsListOutput(SAMPLE_AGY_OUTPUT);
    expect(sessions).toHaveLength(4);

    const activeSession = sessions.find(
      (s) => s.id === 'd723c71b-02f4-4049-bbdb-27cf51fcc14a',
    )!;
    expect(activeSession.profileId).toBe('antigravity');
    expect(activeSession.agentName).toBe('Antigravity (agy)');
    expect(activeSession.title).toBe('API Auth and Caching Refactor');
    expect(activeSession.status).toBe('active');
    expect(activeSession.sizeText).toBe('9.7 MB');
    expect(activeSession.workingDir).toBeNull();
    expect(Date.parse(activeSession.updatedAt)).not.toBeNaN();

    const untitled = sessions.find(
      (s) => s.id === '9002b892-6d67-4390-aaa0-4a54ebb8d4d1',
    )!;
    expect(untitled.title).toBe('Untitled session (9002b892)');
    expect(untitled.status).toBe('idle');
    expect(untitled.sizeText).toBe('18.4 MB');

    const kbRow = sessions.find(
      (s) => s.id === 'a621ca58-4416-4ecc-a64c-55c8a75916d0',
    )!;
    expect(kbRow.sizeText).toBe('544.0 KB');
  });

  it('merges, filters, searches, sorts (active-first on tie), and annotates alreadyImportedTaskId', async () => {
    fs.writeFileSync(
      codexIndexPath,
      JSON.stringify({
        id: 'codex-sess-1',
        thread_name: 'Refactor Gateway Auth',
        updated_at: '2026-12-22T03:00:00.000Z',
      }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(codexSessionsDir, 'rollout-2026-12-22-codex-sess-1.jsonl'),
      JSON.stringify({
        type: 'session_meta',
        payload: { cwd: workDirA },
      }),
      'utf8',
    );
    fs.writeFileSync(
      claudeHistoryPath,
      JSON.stringify({
        display: 'Audit Billing Credits',
        timestamp: Date.parse('2026-12-22T02:00:00.000Z'),
        project: workDirB,
        sessionId: 'claude-sess-1',
      }),
      'utf8',
    );

    const allRes = await discoverExternalAgentSessions({
      codexIndexPath,
      codexSessionsDir,
      claudeHistoryPath,
      runAgyListImpl: async () => SAMPLE_AGY_OUTPUT,
      existingTasks: [
        { id: 'task-existing-1', resumeSessionId: 'codex-sess-1' },
      ],
    });

    expect(allRes.sessions).toHaveLength(6);
    // On timestamp tie (2026-12-22 12:03), active agy session sorts before idle agy session
    const activeIdx = allRes.sessions.findIndex(
      (s) => s.id === 'd723c71b-02f4-4049-bbdb-27cf51fcc14a',
    );
    const tiedIdleIdx = allRes.sessions.findIndex(
      (s) => s.id === '52d16900-77d3-4697-8455-5b4a8155d354',
    );
    expect(activeIdx).toBeGreaterThanOrEqual(0);
    expect(activeIdx).toBeLessThan(tiedIdleIdx);

    const codexItem = allRes.sessions.find((s) => s.id === 'codex-sess-1')!;
    expect(codexItem.alreadyImportedTaskId).toBe('task-existing-1');

    // Filter by profileId
    const claudeOnly = await discoverExternalAgentSessions({
      profileId: 'claude',
      codexIndexPath,
      codexSessionsDir,
      claudeHistoryPath,
      runAgyListImpl: async () => SAMPLE_AGY_OUTPUT,
    });
    expect(claudeOnly.sessions.map((s) => s.id)).toEqual(['claude-sess-1']);

    // Search query matching workingDir
    const byDir = await discoverExternalAgentSessions({
      query: 'repo-alpha',
      codexIndexPath,
      codexSessionsDir,
      claudeHistoryPath,
      runAgyListImpl: async () => SAMPLE_AGY_OUTPUT,
    });
    expect(byDir.sessions.map((s) => s.id)).toEqual(['codex-sess-1']);

    // Limit clamping
    const limited = await discoverExternalAgentSessions({
      limit: 2,
      codexIndexPath,
      codexSessionsDir,
      claudeHistoryPath,
      runAgyListImpl: async () => SAMPLE_AGY_OUTPUT,
    });
    expect(limited.sessions).toHaveLength(2);
  });

  it('serves GET /api/agent-sessions and POST /api/agent-sessions/import end-to-end', async () => {
    const codexId = '01a29b60-c1e4-7a10-b9b2-51779bb50ee8';
    fs.writeFileSync(
      codexIndexPath,
      JSON.stringify({
        id: codexId,
        thread_name: 'Codex HTTP Test Thread',
        updated_at: '2026-12-22T03:15:00.000Z',
      }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(codexSessionsDir, `rollout-2026-12-22-${codexId}.jsonl`),
      JSON.stringify({
        type: 'session_meta',
        payload: { cwd: workDirA },
      }),
      'utf8',
    );

    const statePath = path.join(tmpDir, 'state.json');
    daemon = await startKnottyDaemon({
      port: 0,
      statePath,
      defaultWorkingDir: workDirB,
      tmuxPath: null, // isolate from host tmux for pure REST test
      sessionDiscoveryOptions: {
        codexIndexPath,
        codexSessionsDir,
        claudeHistoryPath,
        runAgyListImpl: async () => SAMPLE_AGY_OUTPUT,
      },
    });

    // 1. GET /api/agent-sessions returns discovered sessions
    const listRes = await fetch(`${daemon.daemonUrl}/api/agent-sessions?profileId=all&limit=10`);
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as ExternalAgentSessionsResponse;
    expect(listData.sessions.length).toBe(5);
    expect(listData.sessions.find((s) => s.id === codexId)?.alreadyImportedTaskId).toBeNull();

    // Invalid limit -> 400
    const badLimitRes = await fetch(`${daemon.daemonUrl}/api/agent-sessions?limit=0`);
    expect(badLimitRes.status).toBe(400);

    // 2. POST /api/agent-sessions/import (autoDispatch: false, workingDir omitted -> falls back to defaultWorkingDir)
    const agyId = 'd723c71b-02f4-4049-bbdb-27cf51fcc14a';
    const importRes = await fetch(`${daemon.daemonUrl}/api/agent-sessions/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: agyId,
        profileId: 'antigravity',
        title: 'API Auth and Caching Refactor',
        autoDispatch: false,
      }),
    });
    expect(importRes.status).toBe(201);
    const importData = (await importRes.json()) as { task: Task; run?: AgentRun };
    expect(importData.task.resumeSessionId).toBe(agyId);
    expect(importData.task.agentTarget).toEqual({ kind: 'cli', profileId: 'antigravity' });
    expect(importData.task.workingDir).toBe(workDirB);
    expect(importData.task.status).toBe('pending');
    expect(importData.run).toBeUndefined();

    // 3. Re-querying /api/agent-sessions marks the imported session with alreadyImportedTaskId
    const listRes2 = await fetch(`${daemon.daemonUrl}/api/agent-sessions?profileId=antigravity`);
    expect(listRes2.status).toBe(200);
    const listData2 = (await listRes2.json()) as ExternalAgentSessionsResponse;
    const importedAgy = listData2.sessions.find((s) => s.id === agyId)!;
    expect(importedAgy.alreadyImportedTaskId).toBe(importData.task.id);

    // 4. POST /api/agent-sessions/import with autoDispatch: true (background mode using fake script for codex)
    const fakeCodexScript = path.join(tmpDir, 'fake-codex.mjs');
    fs.writeFileSync(
      fakeCodexScript,
      `#!/usr/bin/env node\nconsole.log('ARGV:' + JSON.stringify(process.argv.slice(2)));\n`,
      { mode: 0o755 },
    );
    daemon.store.updateAgentProfile('codex', { command: fakeCodexScript });

    const importDispatchRes = await fetch(`${daemon.daemonUrl}/api/agent-sessions/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: codexId,
        profileId: 'codex',
        title: 'Codex HTTP Test Thread',
        description: '继续检查边缘用例',
        workingDir: workDirA,
        priority: 'high',
        agentOptions: { model: 'gpt-5.4', permissionMode: 'auto' },
        autoDispatch: true,
        executionMode: 'background',
      }),
    });
    expect(importDispatchRes.status).toBe(201);
    const dispatchedData = (await importDispatchRes.json()) as { task: Task; run?: AgentRun };
    expect(dispatchedData.task.resumeSessionId).toBe(codexId);
    expect(dispatchedData.task.priority).toBe('high');
    expect(dispatchedData.run?.id).toBeTruthy();

    // Wait for fake script to exit and verify exact verified resume argv!
    const deadline = Date.now() + 5_000;
    let logsText = '';
    while (Date.now() < deadline) {
      logsText = daemon.store
        .getTaskLogs(dispatchedData.task.id)
        .map((l) => l.text)
        .join('\n');
      if (logsText.includes('ARGV:')) {
        break;
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    expect(logsText).toContain(
      'ARGV:["-m","gpt-5.4","--approve-for-me","exec","resume","--skip-git-repo-check","01a29b60-c1e4-7a10-b9b2-51779bb50ee8","继续检查边缘用例"]',
    );
  });

  it('snapshots baseline IDs and auto-detects newly created Codex & Antigravity session IDs accurately', async () => {
    const fixedNow = Date.parse('2026-12-22T08:00:00.000Z');
    const codexDayDir = path.join(codexSessionsDir, '2026', '12', '22');
    const agyConvDir = path.join(tmpDir, 'agy-conversations');
    fs.mkdirSync(codexDayDir, { recursive: true });
    fs.mkdirSync(agyConvDir, { recursive: true });

    const oldCodexId = '11111111-1111-4111-8111-111111111111';
    const otherDirCodexId = '22222222-2222-4222-8222-222222222222';
    const boundCodexId = '33333333-3333-4333-8333-333333333333';
    const newCodexId = '44444444-4444-4444-8444-444444444444';

    fs.writeFileSync(
      path.join(codexDayDir, `rollout-2026-12-22T07-00-00-${oldCodexId}.jsonl`),
      JSON.stringify({ type: 'session_meta', payload: { cwd: workDirA } }),
      'utf8',
    );
    const codexBaseline = snapshotKnownSessionIds('codex', {
      codexSessionsDir,
      nowMs: fixedNow,
    });
    expect(codexBaseline.has(oldCodexId)).toBe(true);

    const launchedAtMs = Date.now();
    // Write 3 new files: wrong cwd, already bound to another task, and the actual matching one
    fs.writeFileSync(
      path.join(codexDayDir, `rollout-2026-12-22T08-00-01-${otherDirCodexId}.jsonl`),
      JSON.stringify({ type: 'session_meta', payload: { cwd: workDirB } }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(codexDayDir, `rollout-2026-12-22T08-00-02-${boundCodexId}.jsonl`),
      JSON.stringify({ type: 'session_meta', payload: { cwd: workDirA } }),
      'utf8',
    );
    fs.writeFileSync(
      path.join(codexDayDir, `rollout-2026-12-22T08-00-03-${newCodexId}.jsonl`),
      [
        JSON.stringify({ type: 'session_meta', payload: { cwd: workDirA } }),
        JSON.stringify({
          type: 'event_msg',
          payload: { type: 'user_message', message: 'Implement auth retry' },
        }),
      ].join('\n'),
      'utf8',
    );

    const detectedCodex = await detectNewlyCreatedSessionId('codex', {
      codexSessionsDir,
      baselineIds: codexBaseline,
      alreadyBoundIds: new Set([boundCodexId]),
      workingDir: workDirA,
      launchedAtMs,
      promptHint: 'Implement auth retry',
      nowMs: fixedNow,
    });
    expect(detectedCodex).toBe(newCodexId);

    // Antigravity: baseline ignores .db-shm/.db-wal, fast path picks single new .db, tiebreak uses agy list
    const oldAgyId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const newAgyId1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const newAgyId2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    fs.writeFileSync(path.join(agyConvDir, `${oldAgyId}.db`), 'old');
    fs.writeFileSync(path.join(agyConvDir, `${oldAgyId}.db-shm`), 'shm');

    const agyBaseline = snapshotKnownSessionIds('antigravity', {
      agyConversationsDir: agyConvDir,
    });
    expect([...agyBaseline]).toEqual([oldAgyId]);

    fs.writeFileSync(path.join(agyConvDir, `${newAgyId1}.db`), 'new1');
    const singleDetected = await detectNewlyCreatedSessionId('antigravity', {
      agyConversationsDir: agyConvDir,
      baselineIds: agyBaseline,
      launchedAtMs: Date.now(),
    });
    expect(singleDetected).toBe(newAgyId1);

    // Add a second simultaneous .db -> disambiguates via runAgyListImpl + promptHint
    fs.writeFileSync(path.join(agyConvDir, `${newAgyId2}.db`), 'new2');
    const multiDetected = await detectNewlyCreatedSessionId('antigravity', {
      agyConversationsDir: agyConvDir,
      baselineIds: agyBaseline,
      launchedAtMs: Date.now(),
      promptHint: 'Payment gateway refactor',
      runAgyListImpl: async () =>
        [
          'ID SIZE MODIFIED STATUS TITLE',
          `${newAgyId1} 1.0 MB 2026-12-22 16:00 idle Unrelated Notes`,
          `${newAgyId2} 2.0 MB 2026-12-22 16:00 active Payment Gateway Refactor`,
        ].join('\n'),
    });
    expect(multiDetected).toBe(newAgyId2);
  });

  it('reads tail-only session activity hints for Codex, Claude, and throttled Antigravity', async () => {
    resetAgyActivityCacheForTesting();
    const codexDayDir = path.join(codexSessionsDir, '2026', '12', '22');
    const claudeProjectsDir = path.join(tmpDir, 'claude', 'projects');
    const claudeProjSubdir = path.join(claudeProjectsDir, '-Users-dev-Knotty');
    fs.mkdirSync(codexDayDir, { recursive: true });
    fs.mkdirSync(claudeProjSubdir, { recursive: true });

    // 1. Codex: huge >48KB file with task_complete at the tail -> reads tail only & extracts last_agent_message
    const codexSid = '55555555-5555-4555-8555-555555555555';
    const codexFile = path.join(codexDayDir, `rollout-2026-12-22T09-00-00-${codexSid}.jsonl`);
    const bigPadding = `${JSON.stringify({ type: 'session_meta', payload: { pad: 'X'.repeat(50_000) } })}\n`;
    fs.writeFileSync(
      codexFile,
      bigPadding +
        [
          JSON.stringify({
            timestamp: '2026-12-22T09:05:00.000Z',
            type: 'response_item',
            payload: { type: 'custom_tool_call', name: 'exec_command' },
          }),
          JSON.stringify({
            timestamp: '2026-12-22T09:05:10.000Z',
            type: 'event_msg',
            payload: {
              type: 'task_complete',
              last_agent_message: '所有测试已经全部跑通，是否需要继续提交？',
            },
          }),
        ].join('\n') +
        '\n',
      'utf8',
    );
    const codexDoneHint = await readSessionFileActivityHint('codex', codexSid, {
      codexSessionsDir,
    });
    expect(codexDoneHint?.activity).toBe('turn_completed');
    expect(codexDoneHint?.lastAssistantText).toBe('所有测试已经全部跑通，是否需要继续提交？');

    // Append active tool call after task_complete -> switches to working
    fs.appendFileSync(
      codexFile,
      `${JSON.stringify({
        timestamp: new Date().toISOString(),
        type: 'response_item',
        payload: { type: 'custom_tool_call', name: 'apply_patch' },
      })}\n`,
      'utf8',
    );
    const codexWorkingHint = await readSessionFileActivityHint('codex', codexSid, {
      codexSessionsDir,
    });
    expect(codexWorkingHint?.activity).toBe('working');
    expect(codexWorkingHint?.detail).toBe('Tool: apply_patch');

    // 2. Claude: end_turn followed by bookkeeping entries -> turn_completed; tool_use -> working
    const claudeSid = '66666666-6666-4666-8666-666666666666';
    const claudeFile = path.join(claudeProjSubdir, `${claudeSid}.jsonl`);
    fs.writeFileSync(
      claudeFile,
      [
        JSON.stringify({
          timestamp: '2026-12-22T09:10:00.000Z',
          type: 'assistant',
          message: {
            role: 'assistant',
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: 'Finished refactoring the parser.' }],
          },
        }),
        JSON.stringify({ type: 'last-prompt', prompt: 'refactor' }),
        JSON.stringify({ type: 'cost-state', usd: 0.02 }),
      ].join('\n') + '\n',
      'utf8',
    );
    const claudeDone = await readSessionFileActivityHint('claude', claudeSid, {
      claudeProjectsDir,
    });
    expect(claudeDone?.activity).toBe('turn_completed');
    expect(claudeDone?.lastAssistantText).toBe('Finished refactoring the parser.');

    fs.appendFileSync(
      claudeFile,
      `${JSON.stringify({
        timestamp: new Date().toISOString(),
        type: 'assistant',
        message: {
          role: 'assistant',
          stop_reason: 'tool_use',
          content: [{ type: 'tool_use', name: 'Bash' }],
        },
      })}\n`,
      'utf8',
    );
    const claudeWorking = await readSessionFileActivityHint('claude', claudeSid, {
      claudeProjectsDir,
    });
    expect(claudeWorking?.activity).toBe('working');
    expect(claudeWorking?.detail).toBe('Tool: Bash');

    // 3. Antigravity: cached/throttled <= once per 12s
    let agyCallCount = 0;
    const runAgyListImpl = async () => {
      agyCallCount++;
      return SAMPLE_AGY_OUTPUT;
    };
    const baseMs = 1_800_000_000_000;
    const h1 = await readSessionFileActivityHint(
      'antigravity',
      'd723c71b-02f4-4049-bbdb-27cf51fcc14a',
      { runAgyListImpl, nowMs: baseMs },
    );
    const h2 = await readSessionFileActivityHint(
      'antigravity',
      '52d16900-77d3-4697-8455-5b4a8155d354',
      { runAgyListImpl, nowMs: baseMs + 5_000 },
    );
    expect(agyCallCount).toBe(1);
    expect(h1?.activity).toBe('working');
    expect(h1?.detail).toBe('API Auth and Caching Refactor');
    expect(h2?.activity).toBe('idle');

    // After 12s TTL expires, refreshes cleanly
    await readSessionFileActivityHint(
      'antigravity',
      'd723c71b-02f4-4049-bbdb-27cf51fcc14a',
      { runAgyListImpl, nowMs: baseMs + 13_000 },
    );
    expect(agyCallCount).toBe(2);
  });
});
