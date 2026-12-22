import {
  createDefaultAgentProfiles,
  createDefaultAppearanceSettings,
} from '@knotty/shared';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AgentMcpDrawer } from '../components/AgentMcpDrawer';
import { CreateTaskModal } from '../components/CreateTaskModal';
import { OpacityPopover } from '../components/OpacityPopover';
import { SessionImportDrawer } from '../components/SessionImportDrawer';
import { SettingsModal } from '../components/SettingsModal';
import {
  createDemoExternalSessions,
  createDemoSnapshot,
  createFallbackAgentCapabilities,
  createFallbackMcpConfigs,
} from '../services/demoData';
import {
  formatRelativeTimeLocalized,
  getActivityLabel,
  getActivityPillLabel,
  getAntigravityDesktopLabel,
  getExtraFlagShortLabel,
  getLocalizedMilestoneSourceLabel,
  resolveLanguage,
  t,
} from './i18n';

const noop = () => {};
const asyncNoop = async () => {};

describe('bilingual i18n helpers & component rendering (en default / zh-CN)', () => {
  it('defaults to English and translates core labels cleanly between en and zh-CN', () => {
    expect(resolveLanguage(undefined)).toBe('en');
    expect(resolveLanguage(null)).toBe('en');
    expect(resolveLanguage('en')).toBe('en');
    expect(resolveLanguage('zh-CN')).toBe('zh-CN');

    expect(t(undefined, 'New Task', '新建任务')).toBe('New Task');
    expect(t('en', 'New Task', '新建任务')).toBe('New Task');
    expect(t('zh-CN', 'New Task', '新建任务')).toBe('新建任务');

    expect(getAntigravityDesktopLabel('en', false)).toBe('Antigravity Desktop');
    expect(getAntigravityDesktopLabel('en', true)).toBe('Antigravity Desktop (MCP)');
    expect(getAntigravityDesktopLabel('zh-CN', false)).toBe('Antigravity 桌面端');
    expect(getAntigravityDesktopLabel('zh-CN', true)).toBe('Antigravity 桌面端 (MCP)');

    expect(getActivityLabel('working', 'en')).toBe('Working');
    expect(getActivityLabel('working', 'zh-CN')).toBe('执行中');
    expect(getActivityLabel('needs_input', 'en')).toBe('Needs Input');
    expect(getActivityLabel('needs_input', 'zh-CN')).toBe('待你回答');
    expect(getActivityLabel('turn_completed', 'en')).toBe('Done');
    expect(getActivityLabel('turn_completed', 'zh-CN')).toBe('已跑完');
    expect(getActivityLabel('idle', 'en')).toBe('Idle');
    expect(getActivityLabel('idle', 'zh-CN')).toBe('待命');

    expect(getActivityPillLabel('needs_input', 'en')).toBe('? Needs Input');
    expect(getActivityPillLabel('needs_input', 'zh-CN')).toBe('? 待你回答');

    expect(getLocalizedMilestoneSourceLabel('terminal', 'en')).toBe('Terminal');
    expect(getLocalizedMilestoneSourceLabel('session', 'en')).toBe('Session');
    expect(getLocalizedMilestoneSourceLabel('mcp', 'en')).toBe('MCP');
    expect(getLocalizedMilestoneSourceLabel('terminal', 'zh-CN')).toBe('终端');
    expect(getLocalizedMilestoneSourceLabel('session', 'zh-CN')).toBe('会话');

    expect(getExtraFlagShortLabel('--search', 'en')).toBe('Web');
    expect(getExtraFlagShortLabel('--search', 'zh-CN')).toBe('联网');
    expect(getExtraFlagShortLabel('--sandbox', 'en')).toBe('Sandbox');
    expect(getExtraFlagShortLabel('--sandbox', 'zh-CN')).toBe('沙箱');

    const now = Date.parse('2026-12-22T12:00:00.000Z');
    expect(formatRelativeTimeLocalized('2026-12-22T11:59:55.000Z', 'en', now)).toBe('just now');
    expect(formatRelativeTimeLocalized('2026-12-22T11:59:55.000Z', 'zh-CN', now)).toBe('刚刚');
  });

  it('renders prominent Language / 语言 segmented selector at top of SettingsModal in both EN and ZH', () => {
    const profiles = createDefaultAgentProfiles();
    const settingsEn = createDefaultAppearanceSettings('/Users/demo/workspace/acme-api');
    const settingsZh = { ...settingsEn, language: 'zh-CN' as const };
    const commonProps = {
      workspaces: createDemoSnapshot().workspaces,
      agentProfiles: profiles,
      connectedAgents: [],
      tmuxAvailable: true,
      tmuxSessionName: 'knotty',
      onUpdateSettings: noop,
      onDockEdgeChange: noop,
      onCreateWorkspace: asyncNoop,
      onUpdateWorkspace: asyncNoop,
      onDeleteWorkspace: asyncNoop,
      onCreateAgentProfile: asyncNoop,
      onDeleteAgentProfile: asyncNoop,
      onClose: noop,
    };

    const htmlEn = renderToStaticMarkup(
      React.createElement(SettingsModal, { ...commonProps, settings: settingsEn }),
    );
    expect(htmlEn).toContain('settings-language-selector');
    expect(htmlEn).toContain('Language / 语言');
    expect(htmlEn).toContain('aria-pressed="true" data-testid="lang-btn-en"');
    expect(htmlEn).toContain('aria-pressed="false" data-testid="lang-btn-zh"');
    expect(htmlEn).toContain('Workspaces');
    expect(htmlEn).toContain('Appearance');
    expect(htmlEn).toContain('Add Workspace Preset');
    expect(htmlEn).toContain('Antigravity Desktop (MCP)');

    const htmlZh = renderToStaticMarkup(
      React.createElement(SettingsModal, { ...commonProps, settings: settingsZh }),
    );
    expect(htmlZh).toContain('aria-pressed="false" data-testid="lang-btn-en"');
    expect(htmlZh).toContain('aria-pressed="true" data-testid="lang-btn-zh"');
    expect(htmlZh).toContain('工作目录');
    expect(htmlZh).toContain('外观与交互');
    expect(htmlZh).toContain('添加常用工作目录预设');
    expect(htmlZh).toContain('Antigravity 桌面端 (MCP)');
  });

  it('renders CreateTaskModal, OpacityPopover, AgentMcpDrawer, and SessionImportDrawer cleanly in EN and ZH', () => {
    const demo = createDemoSnapshot();
    const caps = createFallbackAgentCapabilities();
    const mcpConfigs = createFallbackMcpConfigs();
    const sessions = createDemoExternalSessions();

    const createEn = renderToStaticMarkup(
      React.createElement(CreateTaskModal, {
        presentation: 'window',
        workspaces: demo.workspaces,
        agentProfiles: demo.agentProfiles,
        connectedAgents: demo.connectedAgents,
        agentCapabilities: caps,
        defaultWorkingDir: demo.settings.defaultWorkingDir,
        executionMode: demo.settings.executionMode,
        tmuxAvailable: true,
        onCreateTask: async () => null,
        onClose: noop,
      }),
    );
    expect(createEn).toContain('New Task');
    expect(createEn).toContain('Tie Only');
    expect(createEn).toContain('Tie &amp; Dispatch');
    expect(createEn).toContain('Notes Only');

    const createZh = renderToStaticMarkup(
      React.createElement(CreateTaskModal, {
        presentation: 'window',
        workspaces: demo.workspaces,
        agentProfiles: demo.agentProfiles,
        connectedAgents: demo.connectedAgents,
        agentCapabilities: caps,
        defaultWorkingDir: demo.settings.defaultWorkingDir,
        executionMode: demo.settings.executionMode,
        tmuxAvailable: true,
        language: 'zh-CN',
        onCreateTask: async () => null,
        onClose: noop,
      }),
    );
    expect(createZh).toContain('新建结绳任务');
    expect(createZh).toContain('仅打结');
    expect(createZh).toContain('打结并派发');
    expect(createZh).toContain('仅记事');

    const opacityEn = renderToStaticMarkup(
      React.createElement(OpacityPopover, {
        settings: demo.settings,
        onUpdate: noop,
        onClose: noop,
      }),
    );
    expect(opacityEn).toContain('Cord &amp; Panel Opacity');
    expect(opacityEn).toContain('Hover Auto-Boost');

    const opacityZh = renderToStaticMarkup(
      React.createElement(OpacityPopover, {
        settings: { ...demo.settings, language: 'zh-CN' },
        onUpdate: noop,
        onClose: noop,
      }),
    );
    expect(opacityZh).toContain('绳结与面板透明度');
    expect(opacityZh).toContain('悬停自动提亮');

    const mcpEn = renderToStaticMarkup(
      React.createElement(AgentMcpDrawer, {
        connectedAgents: demo.connectedAgents,
        commands: demo.commands,
        mcpConfigs,
        defaultWorkingDir: demo.settings.defaultWorkingDir,
        onCreateTask: asyncNoop,
        onPauseTask: asyncNoop,
        onResumeTask: asyncNoop,
        onCancelTask: asyncNoop,
        onSteerTask: asyncNoop,
        onSendCommand: asyncNoop,
        onClose: noop,
        onToast: noop,
      }),
    );
    expect(mcpEn).toContain('MCP Agents (2)');
    expect(mcpEn).toContain('MCP Setup');
    expect(mcpEn).toContain('Recent Reverse-Control Commands');

    const mcpZh = renderToStaticMarkup(
      React.createElement(AgentMcpDrawer, {
        connectedAgents: demo.connectedAgents,
        commands: demo.commands,
        mcpConfigs,
        defaultWorkingDir: demo.settings.defaultWorkingDir,
        language: 'zh-CN',
        onCreateTask: asyncNoop,
        onPauseTask: asyncNoop,
        onResumeTask: asyncNoop,
        onCancelTask: asyncNoop,
        onSteerTask: asyncNoop,
        onSendCommand: asyncNoop,
        onClose: noop,
        onToast: noop,
      }),
    );
    expect(mcpZh).toContain('反向控制 Agents (2)');
    expect(mcpZh).toContain('MCP 接入配置');

    const importEn = renderToStaticMarkup(
      React.createElement(SessionImportDrawer, {
        sessions,
        isLoading: false,
        tasks: demo.tasks,
        workspaces: demo.workspaces,
        defaultWorkingDir: demo.settings.defaultWorkingDir,
        onRefresh: asyncNoop,
        onImportSession: async () => null,
        onLocateTask: noop,
        onClose: noop,
        onToast: noop,
      }),
    );
    expect(importEn).toContain('Import Session History');
    expect(importEn).toContain('Import &amp; Resume');

    const importZh = renderToStaticMarkup(
      React.createElement(SessionImportDrawer, {
        sessions,
        isLoading: false,
        tasks: demo.tasks,
        workspaces: demo.workspaces,
        defaultWorkingDir: demo.settings.defaultWorkingDir,
        language: 'zh-CN',
        onRefresh: asyncNoop,
        onImportSession: async () => null,
        onLocateTask: noop,
        onClose: noop,
        onToast: noop,
      }),
    );
    expect(importZh).toContain('导入历史对话');
    expect(importZh).toContain('导入并继续');
  });
});
