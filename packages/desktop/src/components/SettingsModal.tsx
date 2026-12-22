import {
  ANTIGRAVITY_DESKTOP_MCP_TARGET_ID,
  CORD_OPACITY_MAX,
  CORD_OPACITY_MIN,
  MCP_AGENT_TARGET_PREFIX,
  PANEL_OPACITY_MAX,
  PANEL_OPACITY_MIN,
  WORKSPACE_PRESET_COLORS,
  formatWorkspaceDefaultAgentLabel,
  isAntigravityAgent,
  parseWorkspaceDefaultAgent,
  type AgentProfile,
  type AppLanguage,
  type AppearanceSettings,
  type ConnectedAgent,
  type CreateAgentProfileInput,
  type CreateWorkspacePresetInput,
  type DockEdge,
  type ExecutionMode,
  type UpdateAppearanceSettingsInput,
  type UpdateWorkspacePresetInput,
  type WorkspacePreset,
} from '@knotty/shared';
import { ArrowLeft, FolderOpen, Globe, Plus, Terminal, Trash2 } from 'lucide-react';
import React, { useState } from 'react';
import { getKnottyBridge } from '../types/bridge';
import { clampOpacity } from '../utils/cord';
import { getAntigravityDesktopLabel, resolveLanguage, t } from '../utils/i18n';

interface SettingsModalProps {
  settings: AppearanceSettings;
  language?: AppLanguage;
  workspaces: readonly WorkspacePreset[];
  agentProfiles: readonly AgentProfile[];
  connectedAgents: readonly ConnectedAgent[];
  tmuxAvailable: boolean;
  tmuxSessionName: string;
  onUpdateSettings: (patch: UpdateAppearanceSettingsInput, immediate?: boolean) => void;
  onDockEdgeChange: (dockEdge: DockEdge) => void;
  onCreateWorkspace: (input: CreateWorkspacePresetInput) => Promise<void>;
  onUpdateWorkspace: (id: string, input: UpdateWorkspacePresetInput) => Promise<void>;
  onDeleteWorkspace: (id: string) => Promise<void>;
  onCreateAgentProfile: (input: CreateAgentProfileInput) => Promise<void>;
  onDeleteAgentProfile: (id: string) => Promise<void>;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  language,
  workspaces,
  agentProfiles,
  connectedAgents,
  tmuxAvailable,
  tmuxSessionName,
  onUpdateSettings,
  onDockEdgeChange,
  onCreateWorkspace,
  onUpdateWorkspace,
  onDeleteWorkspace,
  onCreateAgentProfile,
  onDeleteAgentProfile,
  onClose,
}) => {
  const lang = resolveLanguage(language ?? settings.language);
  const [tab, setTab] = useState<'appearance' | 'workspaces' | 'agents'>('workspaces');
  const onlineConnectedAgents = connectedAgents.filter((a) => a.status !== 'disconnected');
  const hasOnlineAntigravity = onlineConnectedAgents.some((a) => isAntigravityAgent(a));
  const agyDesktopFullLabel = getAntigravityDesktopLabel(lang, true);
  const agyDesktopShortLabel = getAntigravityDesktopLabel(lang, false);

  // New Workspace form
  const [wsName, setWsName] = useState('');
  const [wsPath, setWsPath] = useState('');
  const [wsColor, setWsColor] = useState<string>(WORKSPACE_PRESET_COLORS[0]);
  const [wsAgentId, setWsAgentId] = useState<string>('');

  // New CLI Agent Profile form
  const [profName, setProfName] = useState('');
  const [profCmd, setProfCmd] = useState('');
  const [profArgs, setProfArgs] = useState('-p "{{prompt}}"');

  const handleBrowseWorkspace = async () => {
    const bridge = getKnottyBridge();
    if (!bridge) return;
    const picked = await bridge.pickDirectory(wsPath || undefined);
    if (picked) {
      setWsPath(picked);
      if (!wsName.trim()) {
        const parts = picked.split(/[\\/]/).filter(Boolean);
        setWsName(parts[parts.length - 1] ?? 'Workspace');
      }
    }
  };

  const handleAddWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsName.trim() || !wsPath.trim()) return;
    await onCreateWorkspace({
      name: wsName.trim(),
      path: wsPath.trim(),
      color: wsColor,
      defaultAgentProfileId: wsAgentId || null,
    });
    setWsName('');
    setWsPath('');
  };

  const handleAddProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profName.trim() || !profCmd.trim()) return;
    const parsedArgs =
      profArgs
        .match(/(?:[^\s"]+|"[^"]*")+/g)
        ?.map((token) => token.replace(/^"(.*)"$/, '$1')) ?? ['{{prompt}}'];
    await onCreateAgentProfile({
      name: profName.trim(),
      command: profCmd.trim(),
      argsTemplate: parsedArgs,
      description: `Custom CLI (${profCmd.trim()})`,
      supportsStdin: true,
    });
    setProfName('');
    setProfCmd('');
  };

  return (
    <div className="knotty-overlay-view" data-testid="settings-modal">
      <div className="knotty-overlay-tabs">
        <button
          type="button"
          className="knotty-icon-btn"
          onClick={onClose}
          title={t(lang, 'Back to Tasks', '返回任务列表')}
          style={{ width: 24, height: 24 }}
        >
          <ArrowLeft size={14} />
        </button>
        <button
          type="button"
          className={`knotty-tab-btn ${tab === 'workspaces' ? 'active' : ''}`}
          onClick={() => setTab('workspaces')}
        >
          {t(lang, 'Workspaces', '工作目录')}
        </button>
        <button
          type="button"
          className={`knotty-tab-btn ${tab === 'agents' ? 'active' : ''}`}
          onClick={() => setTab('agents')}
        >
          CLI Agents
        </button>
        <button
          type="button"
          className={`knotty-tab-btn ${tab === 'appearance' ? 'active' : ''}`}
          onClick={() => setTab('appearance')}
        >
          {t(lang, 'Appearance', '外观与交互')}
        </button>
      </div>

      <div className="knotty-overlay-scroll">
        {/* Prominent Bilingual Language Selector — always right at the top of Settings */}
        <div
          className="knotty-subcard"
          data-testid="settings-language-selector"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '8px 11px',
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 11.5,
              fontWeight: 650,
              color: 'var(--k-text-primary)',
            }}
          >
            <Globe size={13} color="var(--k-accent-indigo)" />
            <span>Language / 语言</span>
          </span>
          <div className="knotty-filters" role="group" aria-label="Language / 语言">
            <button
              type="button"
              className={`knotty-filter-pill ${lang === 'en' ? 'active' : ''}`}
              aria-pressed={lang === 'en'}
              data-testid="lang-btn-en"
              onClick={() => onUpdateSettings({ language: 'en' }, true)}
            >
              English
            </button>
            <button
              type="button"
              className={`knotty-filter-pill ${lang === 'zh-CN' ? 'active' : ''}`}
              aria-pressed={lang === 'zh-CN'}
              data-testid="lang-btn-zh"
              onClick={() => onUpdateSettings({ language: 'zh-CN' }, true)}
            >
              中文
            </button>
          </div>
        </div>

        {tab === 'workspaces' && (
          <>
            <form className="knotty-subcard" onSubmit={(e) => void handleAddWorkspace(e)}>
              <div style={{ fontSize: 11.5, fontWeight: 650, marginBottom: 7 }}>
                {t(lang, 'Add Workspace Preset', '添加常用工作目录预设')}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <input
                  type="text"
                  className="knotty-field-input"
                  placeholder={t(lang, 'Name (e.g. acme-api)', '名称 (例如: acme-api)')}
                  value={wsName}
                  onChange={(e) => setWsName(e.target.value)}
                />
                <div style={{ display: 'flex', gap: 5 }}>
                  <input
                    type="text"
                    className="knotty-field-input"
                    placeholder={t(
                      lang,
                      'Directory path (e.g. /Users/demo/workspace/acme-api)',
                      '目录路径 (例如: /Users/demo/workspace/acme-api)',
                    )}
                    value={wsPath}
                    onChange={(e) => setWsPath(e.target.value)}
                  />
                  {getKnottyBridge() && (
                    <button
                      type="button"
                      className="knotty-mini-btn"
                      style={{ height: 26, flexShrink: 0 }}
                      onClick={() => void handleBrowseWorkspace()}
                    >
                      <FolderOpen size={11} />
                    </button>
                  )}
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                  }}
                >
                  <div style={{ display: 'flex', gap: 5 }}>
                    {WORKSPACE_PRESET_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        onClick={() => setWsColor(color)}
                        style={{
                          width: 16,
                          height: 16,
                          borderRadius: '50%',
                          background: color,
                          border:
                            wsColor === color
                              ? '2px solid var(--k-text-primary)'
                              : '2px solid transparent',
                          cursor: 'pointer',
                        }}
                        aria-label={`Color ${color}`}
                      />
                    ))}
                  </div>
                  <select
                    className="knotty-field-input"
                    style={{ width: 175 }}
                    value={wsAgentId}
                    onChange={(e) => setWsAgentId(e.target.value)}
                  >
                    <option value="">{t(lang, 'Default Agent: None', '默认 Agent: 无')}</option>
                    <optgroup label={t(lang, 'Desktop MCP', '桌面端 MCP')}>
                      <option value={ANTIGRAVITY_DESKTOP_MCP_TARGET_ID}>
                        {hasOnlineAntigravity ? '● ' : '○ '}
                        {agyDesktopFullLabel}
                      </option>
                      {onlineConnectedAgents.map((agent) => (
                        <option key={agent.id} value={`${MCP_AGENT_TARGET_PREFIX}${agent.id}`}>
                          ● {agent.name} ({agent.clientType})
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label={t(lang, 'Local CLI Agents', '本地 CLI Agents')}>
                      {agentProfiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>
                <button
                  type="submit"
                  className="knotty-mini-btn primary"
                  style={{ height: 26, justifyContent: 'center' }}
                >
                  <Plus size={11} />
                  {t(lang, 'Save Workspace Preset', '保存工作目录预设')}
                </button>
              </div>
            </form>

            {workspaces.map((ws) => {
              const isAgyDesktopDefault =
                ws.defaultAgentProfileId === ANTIGRAVITY_DESKTOP_MCP_TARGET_ID;
              const rawDefaultLabel = formatWorkspaceDefaultAgentLabel(
                ws.defaultAgentProfileId,
                agentProfiles,
                connectedAgents,
              );
              const defaultLabel = isAgyDesktopDefault ? agyDesktopFullLabel : rawDefaultLabel;
              const badgeLabel = isAgyDesktopDefault ? agyDesktopShortLabel : rawDefaultLabel;
              const parsedDefault = parseWorkspaceDefaultAgent(ws.defaultAgentProfileId);
              const isMcpDefault = parsedDefault.kind === 'mcp';
              return (
                <div
                  key={ws.id}
                  className="knotty-subcard"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12,
                        fontWeight: 600,
                      }}
                    >
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: ws.color,
                          flexShrink: 0,
                        }}
                      />
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {ws.name}
                      </span>
                      {badgeLabel && (
                        <span
                          style={{
                            fontSize: 9.5,
                            fontWeight: 600,
                            padding: '1px 6px',
                            borderRadius: 999,
                            background: isMcpDefault
                              ? 'rgba(79, 107, 240, 0.14)'
                              : 'var(--k-surface-elevated)',
                            color: isMcpDefault
                              ? 'var(--k-accent-indigo)'
                              : 'var(--k-text-secondary)',
                            whiteSpace: 'nowrap',
                            flexShrink: 0,
                          }}
                          title={defaultLabel ?? undefined}
                        >
                          {badgeLabel}
                        </span>
                      )}
                    </div>
                    <div
                      style={{
                        fontSize: 10.5,
                        color: 'var(--k-text-muted)',
                        fontFamily: 'var(--font-mono)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        marginTop: 2,
                      }}
                    >
                      {ws.path}
                    </div>
                  </div>
                  <select
                    className="knotty-field-input"
                    style={{ width: 112, height: 24, fontSize: 10, padding: '0 4px', flexShrink: 0 }}
                    value={ws.defaultAgentProfileId ?? ''}
                    onChange={(e) =>
                      void onUpdateWorkspace(ws.id, {
                        defaultAgentProfileId: e.target.value || null,
                      })
                    }
                    title={t(lang, 'Change default agent', '修改默认 Agent')}
                  >
                    <option value="">{t(lang, 'Default: None', '默认: 无')}</option>
                    <optgroup label={t(lang, 'Desktop MCP', '桌面端 MCP')}>
                      <option value={ANTIGRAVITY_DESKTOP_MCP_TARGET_ID}>
                        {hasOnlineAntigravity ? '● ' : '○ '}
                        {agyDesktopFullLabel}
                      </option>
                      {onlineConnectedAgents.map((agent) => (
                        <option key={agent.id} value={`${MCP_AGENT_TARGET_PREFIX}${agent.id}`}>
                          ● {agent.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label={t(lang, 'Local CLI Agents', '本地 CLI Agents')}>
                      {agentProfiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                  <button
                    type="button"
                    className="knotty-mini-btn danger"
                    onClick={() => void onDeleteWorkspace(ws.id)}
                    title={t(lang, 'Delete workspace preset', '删除工作目录预设')}
                  >
                    <Trash2 size={10.5} />
                  </button>
                </div>
              );
            })}
          </>
        )}

        {tab === 'agents' && (
          <>
            <div
              className="knotty-subcard"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 11.2,
                    fontWeight: 650,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background:
                        settings.executionMode === 'tmux'
                          ? tmuxAvailable
                            ? '#22a45d'
                            : '#d98a2b'
                          : '#9aa3b2',
                      flexShrink: 0,
                    }}
                  />
                  <span>
                    {settings.executionMode === 'tmux'
                      ? t(
                          lang,
                          `Execution: tmux Window (${tmuxSessionName})`,
                          `执行模式：tmux 子窗口 (${tmuxSessionName})`,
                        )
                      : t(lang, 'Execution: Background Pipe', '执行模式：后台管道')}
                  </span>
                </div>
                <div style={{ fontSize: 10, color: 'var(--k-text-muted)', marginTop: 2 }}>
                  {settings.executionMode === 'tmux'
                    ? tmuxAvailable
                      ? t(
                          lang,
                          'tmux detected · Click any task prompt to jump straight into iTerm2 / Terminal',
                          '已检测到 tmux · 点击任务描述可直接切入 iTerm2 查看',
                        )
                      : t(
                          lang,
                          'tmux not found — dispatches automatically fall back to background pipes',
                          '未检测到 tmux，派发时将自动回退后台管道',
                        )
                    : t(
                        lang,
                        'Headless background execution streamed directly to the console log',
                        '静默后台执行，仅在行内控制台查看输出',
                      )}
                </div>
              </div>
              <button
                type="button"
                className="knotty-mini-btn primary"
                onClick={() =>
                  onUpdateSettings(
                    { executionMode: settings.executionMode === 'tmux' ? 'background' : 'tmux' },
                    true,
                  )
                }
              >
                {settings.executionMode === 'tmux'
                  ? t(lang, 'Use Background', '切后台')
                  : t(lang, 'Use tmux', '用 tmux')}
              </button>
            </div>

            {agentProfiles.map((profile) => (
              <div key={profile.id} className="knotty-subcard">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        background: profile.detected ? '#22a45d' : '#9aa3b2',
                      }}
                    />
                    <span style={{ fontSize: 12, fontWeight: 650 }}>{profile.name}</span>
                    <span style={{ fontSize: 10, color: 'var(--k-text-muted)' }}>
                      {profile.detected
                        ? t(lang, 'Installed', '已安装')
                        : t(lang, 'Not found', '未检测到')}
                    </span>
                  </div>
                  {!profile.builtIn && (
                    <button
                      type="button"
                      className="knotty-mini-btn danger"
                      onClick={() => void onDeleteAgentProfile(profile.id)}
                    >
                      <Trash2 size={10} />
                    </button>
                  )}
                </div>
                {profile.interactiveArgsTemplate && profile.interactiveArgsTemplate.length > 0 && (
                  <div
                    style={{
                      marginTop: 4,
                      fontFamily: 'var(--font-mono)',
                      fontSize: 10,
                      color: '#22a45d',
                    }}
                  >
                    tmux: {profile.command} {profile.interactiveArgsTemplate.join(' ')}
                  </div>
                )}
                <div
                  style={{
                    marginTop: 3,
                    fontFamily: 'var(--font-mono)',
                    fontSize: 10.2,
                    color: 'var(--k-text-secondary)',
                  }}
                >
                  {profile.interactiveArgsTemplate ? 'bg: ' : ''}
                  {profile.command} {profile.argsTemplate.join(' ')}
                </div>
              </div>
            ))}

            <form className="knotty-subcard" onSubmit={(e) => void handleAddProfile(e)}>
              <div style={{ fontSize: 11.5, fontWeight: 650, marginBottom: 7 }}>
                {t(lang, 'Add Custom CLI Agent Profile', '新增自定义 CLI Agent 模板')}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <input
                  type="text"
                  className="knotty-field-input"
                  placeholder={t(lang, 'Display name (e.g. My Agent)', '显示名称 (例如: My Agent)')}
                  value={profName}
                  onChange={(e) => setProfName(e.target.value)}
                />
                <input
                  type="text"
                  className="knotty-field-input"
                  placeholder={t(
                    lang,
                    'Command (e.g. claude / codex / python3)',
                    '命令 (例如: claude / codex / python3)',
                  )}
                  value={profCmd}
                  onChange={(e) => setProfCmd(e.target.value)}
                />
                <input
                  type="text"
                  className="knotty-field-input"
                  placeholder={t(
                    lang,
                    'Args template (supports {{prompt}} {{workdir}})',
                    '参数模板 (支持 {{prompt}} {{workdir}})',
                  )}
                  value={profArgs}
                  onChange={(e) => setProfArgs(e.target.value)}
                />
                <button
                  type="submit"
                  className="knotty-mini-btn primary"
                  style={{ height: 26, justifyContent: 'center' }}
                >
                  <Plus size={11} />
                  {t(lang, 'Add CLI Profile', '添加 CLI 模板')}
                </button>
              </div>
            </form>
          </>
        )}

        {tab === 'appearance' && (
          <div className="knotty-subcard" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="knotty-slider-group" style={{ marginBottom: 2 }}>
              <div className="knotty-slider-header">
                <span>{t(lang, 'Cord Opacity', '绳结透明度')}</span>
                <span className="knotty-slider-value">{Math.round(settings.cordOpacity * 100)}%</span>
              </div>
              <input
                type="range"
                className="knotty-range"
                min={Math.round(CORD_OPACITY_MIN * 100)}
                max={Math.round(CORD_OPACITY_MAX * 100)}
                value={Math.round(settings.cordOpacity * 100)}
                onChange={(e) =>
                  onUpdateSettings({
                    cordOpacity: clampOpacity(
                      Number(e.target.value) / 100,
                      CORD_OPACITY_MIN,
                      CORD_OPACITY_MAX,
                    ),
                  })
                }
              />
            </div>

            <div className="knotty-slider-group" style={{ marginBottom: 2 }}>
              <div className="knotty-slider-header">
                <span>{t(lang, 'Glass Panel Opacity', '面板毛玻璃透明度')}</span>
                <span className="knotty-slider-value">{Math.round(settings.panelOpacity * 100)}%</span>
              </div>
              <input
                type="range"
                className="knotty-range"
                min={Math.round(PANEL_OPACITY_MIN * 100)}
                max={Math.round(PANEL_OPACITY_MAX * 100)}
                value={Math.round(settings.panelOpacity * 100)}
                onChange={(e) =>
                  onUpdateSettings({
                    panelOpacity: clampOpacity(
                      Number(e.target.value) / 100,
                      PANEL_OPACITY_MIN,
                      PANEL_OPACITY_MAX,
                    ),
                  })
                }
              />
            </div>

            <div className="knotty-exec-mode-block">
              <div className="knotty-slider-header" style={{ marginBottom: 6 }}>
                <span style={{ fontWeight: 650 }}>{t(lang, 'CLI Execution Mode', 'CLI 执行模式')}</span>
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 600,
                    color: tmuxAvailable ? '#22a45d' : 'var(--k-text-muted)',
                  }}
                >
                  {tmuxAvailable
                    ? t(lang, `● Available (${tmuxSessionName})`, `● 可用 (${tmuxSessionName})`)
                    : t(lang, '○ Not Installed', '○ 未安装')}
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {(
                  [
                    {
                      mode: 'tmux' as ExecutionMode,
                      title: t(lang, 'tmux Window', 'tmux 子窗口'),
                      badge: tmuxAvailable
                        ? t(lang, '● Ready', '● 可用')
                        : t(lang, '○ Missing', '○ 未安装'),
                      subtitle: t(
                        lang,
                        'Interactive tmux window; click any task prompt to focus in iTerm2 / Terminal',
                        '独立交互子窗口运行，点击任务描述直接切入 iTerm2 查看',
                      ),
                    },
                    {
                      mode: 'background' as ExecutionMode,
                      title: t(lang, 'Background Pipe', '后台管道'),
                      badge: null,
                      subtitle: t(
                        lang,
                        'Silent headless execution streamed directly into the task console',
                        '静默后台执行，仅在行内控制台查看输出',
                      ),
                    },
                  ] as const
                ).map((opt) => {
                  const selected = settings.executionMode === opt.mode;
                  return (
                    <button
                      key={opt.mode}
                      type="button"
                      className={`knotty-exec-mode-card ${selected ? 'selected' : ''}`}
                      onClick={() => onUpdateSettings({ executionMode: opt.mode }, true)}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <Terminal size={11.5} />
                        <span style={{ fontSize: 11.5, fontWeight: 650 }}>{opt.title}</span>
                        {opt.badge && (
                          <span
                            style={{
                              fontSize: 9.5,
                              fontWeight: 600,
                              color: tmuxAvailable ? '#22a45d' : '#d98a2b',
                            }}
                          >
                            {opt.badge}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 10, color: 'var(--k-text-muted)', marginTop: 2 }}>
                        {opt.subtitle}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="knotty-switch-row">
              <span>{t(lang, 'Dock Edge', '停靠屏幕边缘')}</span>
              <div className="knotty-filters">
                <button
                  type="button"
                  className={`knotty-filter-pill ${settings.dockEdge === 'right' ? 'active' : ''}`}
                  onClick={() => onDockEdgeChange('right')}
                >
                  {t(lang, 'Right', '右侧')}
                </button>
                <button
                  type="button"
                  className={`knotty-filter-pill ${settings.dockEdge === 'left' ? 'active' : ''}`}
                  onClick={() => onDockEdgeChange('left')}
                >
                  {t(lang, 'Left', '左侧')}
                </button>
              </div>
            </div>

            <div
              className="knotty-switch-row"
              style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}
            >
              <span>{t(lang, 'Knot Ordering', '绳结排序方式')}</span>
              <div className="knotty-filters" style={{ width: '100%', justifyContent: 'space-between' }}>
                <button
                  type="button"
                  className={`knotty-filter-pill ${settings.knotLayout === 'settled-bottom' ? 'active' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => onUpdateSettings({ knotLayout: 'settled-bottom' }, true)}
                >
                  {t(lang, 'Settled Bottom', '打结沉底（推荐）')}
                </button>
                <button
                  type="button"
                  className={`knotty-filter-pill ${settings.knotLayout === 'settled-top' ? 'active' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => onUpdateSettings({ knotLayout: 'settled-top' }, true)}
                >
                  {t(lang, 'Settled Top', '打结置顶')}
                </button>
                <button
                  type="button"
                  className={`knotty-filter-pill ${settings.knotLayout === 'chronological' ? 'active' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => onUpdateSettings({ knotLayout: 'chronological' }, true)}
                >
                  {t(lang, 'Chronological', '按创建时间')}
                </button>
              </div>
            </div>

            <div className="knotty-switch-row">
              <span>{t(lang, 'Theme', '界面主题')}</span>
              <div className="knotty-filters">
                <button
                  type="button"
                  className={`knotty-filter-pill ${settings.theme === 'light' ? 'active' : ''}`}
                  onClick={() => onUpdateSettings({ theme: 'light' }, true)}
                >
                  {t(lang, 'Light Glass', '浅色毛玻璃')}
                </button>
                <button
                  type="button"
                  className={`knotty-filter-pill ${settings.theme === 'dark' ? 'active' : ''}`}
                  onClick={() => onUpdateSettings({ theme: 'dark' }, true)}
                >
                  {t(lang, 'Dark Ink', '深色墨璃')}
                </button>
              </div>
            </div>

            <div className="knotty-switch-row">
              <span>{t(lang, 'Tactile Knot Sounds', '打结触觉音效')}</span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.soundEnabled}
                className={`knotty-switch ${settings.soundEnabled ? 'on' : ''}`}
                onClick={() => onUpdateSettings({ soundEnabled: !settings.soundEnabled }, true)}
              >
                <span className="knotty-switch-knob" />
              </button>
            </div>

            <div className="knotty-switch-row">
              <span>{t(lang, 'Global Shortcut', '全局呼出快捷键')}</span>
              <span
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 10.5,
                  padding: '2px 7px',
                  borderRadius: 6,
                  background: 'var(--k-surface-elevated)',
                  border: '1px solid var(--k-divider)',
                }}
              >
                {settings.globalShortcut}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
