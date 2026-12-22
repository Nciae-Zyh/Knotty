import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectInstalledAgents, isCommandAvailable } from './detect-agents.js';
import { KnottyStore } from './store.js';

describe('KnottyStore', () => {
  let tmpDir: string;
  let statePath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'knotty-store-test-'));
    statePath = path.join(tmpDir, 'nested', 'state.json');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('persists tasks, workspaces, settings, and custom profiles atomically across restarts', () => {
    const store1 = new KnottyStore({ statePath });

    const ws = store1.createWorkspace({
      name: 'Knotty Repo',
      path: tmpDir,
      defaultAgentProfileId: 'shell',
      color: '#3D5A80',
    });

    const settings = store1.updateSettings({
      cordOpacity: 0.45,
      panelOpacity: 0.72,
      hoverOpacityBoost: true,
      hoverOpacityTarget: 0.95,
      dockEdge: 'left',
      knotLayout: 'chronological',
      defaultWorkingDir: tmpDir,
    });
    expect(settings.cordOpacity).toBe(0.45);
    expect(settings.panelOpacity).toBe(0.72);
    expect(settings.dockEdge).toBe('left');

    const task = store1.createTask({
      title: 'Tie first knot',
      description: 'Verify persistence',
      priority: 'high',
      workingDir: tmpDir,
      agentTarget: { kind: 'cli', profileId: 'shell' },
    });

    const customProfile = store1.createAgentProfile({
      name: 'My Custom CLI',
      command: '/bin/sh',
      argsTemplate: ['-c', '{{prompt}}'],
      description: 'Custom test profile',
    });
    expect(customProfile.builtIn).toBe(false);
    expect(customProfile.detected).toBe(true);

    // Confirm atomic write left no dangling .tmp files
    const dirEntries = fs.readdirSync(path.dirname(statePath));
    expect(dirEntries).toEqual(['state.json']);

    // Re-hydrate from disk
    const store2 = new KnottyStore({ statePath });
    expect(store2.listTasks()).toHaveLength(1);
    expect(store2.getTask(task.id)?.title).toBe('Tie first knot');
    expect(store2.getTask(task.id)?.priority).toBe('high');
    expect(store2.listWorkspaces()).toHaveLength(1);
    expect(store2.getWorkspace(ws.id)?.name).toBe('Knotty Repo');
    expect(store2.getWorkspace(ws.id)?.lastUsedAt).not.toBeNull();
    expect(store2.getSettings().cordOpacity).toBe(0.45);
    expect(store2.getSettings().panelOpacity).toBe(0.72);
    expect(store2.getSettings().knotLayout).toBe('chronological');
    expect(store2.getAgentProfile(customProfile.id)?.name).toBe('My Custom CLI');
    // Built-in profiles are always merged
    expect(store2.getAgentProfile('shell')?.builtIn).toBe(true);
    expect(store2.getAgentProfile('shell')?.detected).toBe(true);
  });

  it('validates opacity bounds on settings updates', () => {
    const store = new KnottyStore({ statePath });

    expect(() => store.updateSettings({ cordOpacity: 0.05 })).toThrow();
    expect(() => store.updateSettings({ cordOpacity: 1.5 })).toThrow();
    expect(() => store.updateSettings({ panelOpacity: 0.2 })).toThrow();

    const ok = store.updateSettings({ cordOpacity: 0.1, panelOpacity: 0.3 });
    expect(ok.cordOpacity).toBe(0.1);
    expect(ok.panelOpacity).toBe(0.3);
  });

  it('supports settled-bottom (default), settled-top, and chronological layouts, reorder, and clearCompleted scissors action', () => {
    const store = new KnottyStore({ statePath });
    expect(store.getSettings().knotLayout).toBe('settled-bottom');

    const t1 = store.createTask({ title: 'First task' });
    const t2 = store.createTask({ title: 'Second task' });
    const t3 = store.createTask({ title: 'Third high-priority task', priority: 'high' });

    // Complete t2 -> settles to BOTTOM under default settled-bottom layout; high priority t3 surfaces ahead of normal pending t1
    const completedT2 = store.updateTask(t2.id, { status: 'completed' });
    expect(completedT2.completedAt).not.toBeNull();
    expect(completedT2.progress).toBe(100);

    expect(store.listTasks().map((t) => t.id)).toEqual([t3.id, t1.id, t2.id]);

    // Switch to settled-top -> completed t2 rises to top
    store.updateSettings({ knotLayout: 'settled-top' });
    expect(store.listTasks().map((t) => t.id)).toEqual([t2.id, t3.id, t1.id]);

    // Switch to chronological layout -> returns in order [t1, t2, t3]
    store.updateSettings({ knotLayout: 'chronological' });
    expect(store.listTasks().map((t) => t.id)).toEqual([t1.id, t2.id, t3.id]);

    // Reorder explicitly -> [t3, t1, t2]
    const reordered = store.reorderTasks({ taskIds: [t3.id, t1.id, t2.id] });
    expect(reordered.map((t) => t.id)).toEqual([t3.id, t1.id, t2.id]);

    // Clear completed (scissors)
    const cleared = store.clearCompleted();
    expect(cleared).toEqual({
      clearedIds: [t2.id],
      remainingCount: 2,
    });
    expect(store.listTasks().map((t) => t.id)).toEqual([t3.id, t1.id]);
  });

  it('protects built-in profiles from deletion while allowing custom profile CRUD', () => {
    const store = new KnottyStore({ statePath });

    expect(() => store.deleteAgentProfile('shell')).toThrow(/built-in/i);

    const created = store.createAgentProfile({
      id: 'my-runner',
      name: 'My Runner',
      command: 'definitely-not-a-real-binary-knotty-xyz',
      argsTemplate: ['--run', '{{prompt}}'],
    });
    expect(created.detected).toBe(false);

    const updated = store.updateAgentProfile('my-runner', {
      command: '/bin/sh',
      description: 'Updated runner',
    });
    expect(updated.detected).toBe(true);
    expect(updated.description).toBe('Updated runner');

    expect(store.deleteAgentProfile('my-runner')).toBe(true);
    expect(store.getAgentProfile('my-runner')).toBeUndefined();
  });

  it('merges newly added built-in profiles (including antigravity) into older persisted state.json files while preserving user customizations', () => {
    // Write an older state.json that predates the built-in `antigravity` profile
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    fs.writeFileSync(
      statePath,
      JSON.stringify(
        {
          version: 1,
          tasks: [],
          workspaces: [],
          settings: { cordOpacity: 0.7 },
          customAgentProfiles: [
            {
              id: 'my-local-agent',
              name: 'My Local Agent',
              command: '/bin/sh',
              argsTemplate: ['-c', '{{prompt}}'],
              description: 'User-defined custom CLI',
              supportsStdin: true,
              builtIn: false,
            },
          ],
          builtInProfileOverrides: {
            claude: {
              description: 'Customized Claude description',
              argsTemplate: ['-p', '--verbose', '{{prompt}}'],
            },
          },
          recentRuns: [],
        },
        null,
        2,
      ),
      'utf8',
    );

    // Put a mock executable `agy` on a temporary PATH to verify detection deterministically
    const fakeBinDir = path.join(tmpDir, 'fake-bin');
    fs.mkdirSync(fakeBinDir, { recursive: true });
    const fakeAgyPath = path.join(fakeBinDir, 'agy');
    fs.writeFileSync(fakeAgyPath, '#!/bin/sh\necho ok\n', { mode: 0o755 });

    const originalPath = process.env.PATH;
    process.env.PATH = `${fakeBinDir}${path.delimiter}${originalPath ?? ''}`;
    try {
      const migratedStore = new KnottyStore({ statePath });
      const profiles = migratedStore.getAgentProfiles();

      // Newly added `antigravity` built-in appears first and is detected
      expect(profiles[0]).toMatchObject({
        id: 'antigravity',
        name: 'Antigravity (agy)',
        command: 'agy',
        argsTemplate: ['--mode', 'auto', '-p', '{{prompt}}'],
        supportsStdin: false,
        builtIn: true,
        detected: true,
      });

      // Existing built-in override and custom profile are both preserved
      const claude = migratedStore.getAgentProfile('claude');
      expect(claude?.description).toBe('Customized Claude description');
      expect(claude?.argsTemplate).toEqual(['-p', '--verbose', '{{prompt}}']);

      const custom = migratedStore.getAgentProfile('my-local-agent');
      expect(custom).toMatchObject({
        id: 'my-local-agent',
        name: 'My Local Agent',
        builtIn: false,
        detected: true,
      });
    } finally {
      process.env.PATH = originalPath;
    }

    // Also verify legacy state files storing `agentProfiles` directly still merge `antigravity`
    const legacyPath = path.join(tmpDir, 'legacy', 'state.json');
    fs.mkdirSync(path.dirname(legacyPath), { recursive: true });
    fs.writeFileSync(
      legacyPath,
      JSON.stringify({
        version: 1,
        tasks: [],
        workspaces: [],
        agentProfiles: [
          {
            id: 'claude',
            name: 'Claude Code',
            command: 'claude',
            argsTemplate: ['-p', '{{prompt}}'],
            description: 'Legacy entry',
            supportsStdin: true,
            builtIn: true,
          },
          {
            id: 'legacy-custom',
            name: 'Legacy Custom',
            command: '/bin/sh',
            argsTemplate: ['-lc', '{{prompt}}'],
            description: 'Kept on migration',
            supportsStdin: true,
            builtIn: false,
          },
        ],
      }),
      'utf8',
    );

    const legacyStore = new KnottyStore({ statePath: legacyPath });
    expect(legacyStore.getAgentProfiles()[0]?.id).toBe('antigravity');
    expect(legacyStore.getAgentProfile('legacy-custom')?.name).toBe('Legacy Custom');
  });

  it('detects executable commands via PATH and explicit paths', () => {
    expect(isCommandAvailable('/bin/sh')).toBe(true);
    expect(isCommandAvailable('nonexistent-knotty-binary-999999')).toBe(false);

    const detected = detectInstalledAgents();
    const shell = detected.find((p) => p.id === 'shell');
    expect(shell?.detected).toBe(true);
  });

  it('ring-buffers logs without writing them to disk', () => {
    const store = new KnottyStore({ statePath, maxLogsPerRun: 5, maxLogsPerTask: 5 });
    const task = store.createTask({ title: 'Log ring buffer test' });
    const run = store.addRun({
      id: 'run-ring',
      taskId: task.id,
      targetKind: 'cli',
      targetId: 'shell',
      workingDir: tmpDir,
      pid: 1234,
      status: 'running',
      startedAt: new Date().toISOString(),
      endedAt: null,
      exitCode: null,
      error: null,
    });

    for (let i = 1; i <= 10; i++) {
      store.appendLog({
        runId: run.id,
        taskId: task.id,
        stream: 'stdout',
        text: `line-${i}`,
      });
    }

    const logs = store.getRunLogs(run.id);
    expect(logs.map((l) => l.text)).toEqual([
      'line-6',
      'line-7',
      'line-8',
      'line-9',
      'line-10',
    ]);

    const rawFile = fs.readFileSync(statePath, 'utf8');
    expect(rawFile).not.toContain('line-10');
  });

  it('persists panelWidthMode (default wide), language (default en), and task agentOptions across restarts and migrates legacy state files', () => {
    const store1 = new KnottyStore({ statePath });
    expect(store1.getSettings().panelWidthMode).toBe('wide');
    expect(store1.getSettings().language).toBe('en');

    store1.updateSettings({ panelWidthMode: 'compact', language: 'zh-CN' });
    const task = store1.createTask({
      title: 'Task with launch options',
      agentTarget: { kind: 'cli', profileId: 'codex' },
      agentOptions: {
        model: 'gpt-5.4',
        effort: 'xhigh',
        permissionMode: 'auto',
        workflow: '/goal',
        extraFlags: ['--search'],
      },
    });

    const store2 = new KnottyStore({ statePath });
    expect(store2.getSettings().panelWidthMode).toBe('compact');
    expect(store2.getSettings().language).toBe('zh-CN');
    expect(store2.getTask(task.id)?.agentOptions).toEqual({
      model: 'gpt-5.4',
      effort: 'xhigh',
      permissionMode: 'auto',
      workflow: '/goal',
      extraFlags: ['--search'],
    });

    // Switch language back to 'en' and confirm persistence
    store2.updateSettings({ language: 'en' });
    const store3 = new KnottyStore({ statePath });
    expect(store3.getSettings().language).toBe('en');

    // Updating agentOptions to null clears it
    const cleared = store3.updateTask(task.id, { agentOptions: null });
    expect(cleared.agentOptions).toBeNull();

    // Legacy state.json without panelWidthMode, language, or task.agentOptions loads cleanly with defaults
    const legacyStatePath = path.join(tmpDir, 'legacy-defaults', 'state.json');
    fs.mkdirSync(path.dirname(legacyStatePath), { recursive: true });
    fs.writeFileSync(
      legacyStatePath,
      JSON.stringify({
        version: 1,
        tasks: [
          {
            id: 'legacy-task-1',
            title: 'Old persisted knot',
            description: '',
            status: 'pending',
            priority: 'normal',
            workingDir: null,
            agentTarget: { kind: 'none' },
            progress: null,
            progressNote: null,
            activeRunId: null,
            order: 0,
            createdAt: '2026-12-20T00:00:00.000Z',
            updatedAt: '2026-12-20T00:00:00.000Z',
            completedAt: null,
          },
        ],
        workspaces: [],
        settings: { cordOpacity: 0.75 },
        customAgentProfiles: [],
        builtInProfileOverrides: {},
        recentRuns: [],
      }),
      'utf8',
    );
    const migrated = new KnottyStore({ statePath: legacyStatePath });
    expect(migrated.getSettings().panelWidthMode).toBe('wide');
    expect(migrated.getSettings().language).toBe('en');
    expect(migrated.getTask('legacy-task-1')?.agentOptions).toBeNull();
    expect(migrated.getTask('legacy-task-1')?.initialPromptDispatched).toBe(false);
    expect(migrated.getTask('legacy-task-1')?.agentActivity).toBe('idle');
    expect(migrated.getTask('legacy-task-1')?.progressMilestones).toEqual([]);
  });

  it('backfills initialPromptDispatched on legacy tasks with prior runs or resumeSessionId and supports MCP activity progress & deduplicated milestones', () => {
    const legacyStatePath = path.join(tmpDir, 'legacy-session-backfill', 'state.json');
    fs.mkdirSync(path.dirname(legacyStatePath), { recursive: true });
    fs.writeFileSync(
      legacyStatePath,
      JSON.stringify({
        version: 1,
        tasks: [
          {
            id: 'task-with-session',
            title: 'Resumed task',
            description: 'Old prompt',
            status: 'completed',
            priority: 'normal',
            workingDir: tmpDir,
            agentTarget: { kind: 'cli', profileId: 'codex' },
            resumeSessionId: '01a29b60-c1e4-7a10-b9b2-51779bb50ee8',
            progress: 100,
            progressNote: null,
            activeRunId: null,
            order: 0,
            createdAt: '2026-12-20T00:00:00.000Z',
            updatedAt: '2026-12-20T00:00:00.000Z',
            completedAt: '2026-12-20T01:00:00.000Z',
          },
          {
            id: 'task-with-run',
            title: 'Previously run task',
            description: 'Initial work',
            status: 'in_progress',
            priority: 'normal',
            workingDir: tmpDir,
            agentTarget: { kind: 'cli', profileId: 'antigravity' },
            progress: 50,
            progressNote: 'Working',
            activeRunId: 'run-old-1',
            order: 1,
            createdAt: '2026-12-20T00:00:00.000Z',
            updatedAt: '2026-12-20T00:00:00.000Z',
            completedAt: null,
          },
          {
            id: 'task-never-run',
            title: 'Fresh task',
            description: 'Never dispatched',
            status: 'pending',
            priority: 'normal',
            workingDir: tmpDir,
            agentTarget: { kind: 'cli', profileId: 'claude' },
            progress: null,
            progressNote: null,
            activeRunId: null,
            order: 2,
            createdAt: '2026-12-20T00:00:00.000Z',
            updatedAt: '2026-12-20T00:00:00.000Z',
            completedAt: null,
          },
        ],
        workspaces: [],
        settings: {},
        customAgentProfiles: [],
        builtInProfileOverrides: {},
        recentRuns: [
          {
            id: 'run-old-1',
            taskId: 'task-with-run',
            targetKind: 'cli',
            targetId: 'antigravity',
            workingDir: tmpDir,
            pid: null,
            status: 'running',
            startedAt: '2026-12-20T00:05:00.000Z',
            endedAt: null,
            exitCode: null,
            error: null,
          },
        ],
      }),
      'utf8',
    );

    const store = new KnottyStore({ statePath: legacyStatePath });
    expect(store.getTask('task-with-session')?.initialPromptDispatched).toBe(true);
    expect(store.getTask('task-with-session')?.sessionProfileId).toBe('codex');
    expect(store.getTask('task-with-run')?.initialPromptDispatched).toBe(true);
    expect(store.getTask('task-never-run')?.initialPromptDispatched).toBe(false);

    // MCP reportTaskProgress supports agentActivity, agentActivityDetail, deduplication, and 8-item cap
    const r1 = store.reportTaskProgress('task-never-run', {
      status: 'in_progress',
      progress: 25,
      progressNote: 'Running unit tests',
      agentActivity: 'working',
      agentActivityDetail: 'Running vitest on shared & daemon',
    });
    expect(r1.task.agentActivity).toBe('working');
    expect(r1.task.agentActivityDetail).toBe('Running vitest on shared & daemon');
    expect(r1.task.agentActivityUpdatedAt).toBeTruthy();
    expect(r1.task.progressMilestones).toHaveLength(1);
    expect(r1.task.progressMilestones?.[0]).toMatchObject({
      summary: 'Running vitest on shared & daemon',
      activity: 'working',
      source: 'mcp',
    });

    // Duplicate consecutive milestone is deduplicated
    const rDup = store.reportTaskProgress('task-never-run', {
      agentActivity: 'working',
      agentActivityDetail: '  Running   vitest on shared & daemon  ',
    });
    expect(rDup.task.progressMilestones).toHaveLength(1);

    // Add 9 more unique milestones -> capped cleanly to last 8
    for (let i = 1; i <= 9; i++) {
      store.reportTaskProgress('task-never-run', {
        agentActivity: i === 9 ? 'needs_input' : 'working',
        agentActivityDetail: i === 9 ? '是否确认执行迁移？' : `Milestone step ${i}`,
      });
    }
    const finalTask = store.getTask('task-never-run')!;
    expect(finalTask.agentActivity).toBe('needs_input');
    expect(finalTask.agentActivityDetail).toBe('是否确认执行迁移？');
    expect(finalTask.progressMilestones).toHaveLength(8);
    expect(finalTask.progressMilestones?.[0]?.summary).toBe('Milestone step 2');
    expect(finalTask.progressMilestones?.[7]?.summary).toBe('是否确认执行迁移？');
    expect(finalTask.progressMilestones?.[7]?.source).toBe('mcp');
  });
});
