import type {
  AppLanguage,
  ConnectedAgent,
  ControlCommand,
  ControlCommandType,
  CreateTaskInput,
  McpClientConfigs,
  McpClientId,
} from '@knotty/shared';
import {
  ArrowLeft,
  Bot,
  Check,
  Copy,
  Folder,
  Pause,
  Play,
  Radio,
  Send,
  Square,
} from 'lucide-react';
import React, { useState } from 'react';
import { copyToClipboard } from '../types/bridge';
import { formatDirBasename, formatRelativeTime } from '../utils/cord';
import { resolveLanguage, t } from '../utils/i18n';

interface AgentMcpDrawerProps {
  connectedAgents: readonly ConnectedAgent[];
  commands: readonly ControlCommand[];
  mcpConfigs: McpClientConfigs;
  defaultWorkingDir: string;
  language?: AppLanguage;
  onCreateTask: (input: CreateTaskInput & { autoDispatch?: boolean }) => Promise<unknown>;
  onPauseTask: (taskId: string) => Promise<void>;
  onResumeTask: (taskId: string) => Promise<void>;
  onCancelTask: (taskId: string) => Promise<void>;
  onSteerTask: (taskId: string, message: string) => Promise<void>;
  onSendCommand: (
    agentId: string,
    type: ControlCommandType,
    payload?: Record<string, unknown>,
    taskId?: string | null,
  ) => Promise<void>;
  onClose: () => void;
  onToast: (message: string) => void;
}

const CLIENT_TABS: readonly { id: McpClientId; label: string }[] = [
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'claudeCode', label: 'Claude Code' },
  { id: 'claudeDesktop', label: 'Claude Desktop' },
  { id: 'cursor', label: 'Cursor' },
];

export const AgentMcpDrawer: React.FC<AgentMcpDrawerProps> = ({
  connectedAgents,
  commands,
  mcpConfigs,
  defaultWorkingDir,
  language,
  onCreateTask,
  onPauseTask,
  onResumeTask,
  onCancelTask,
  onSteerTask,
  onSendCommand,
  onClose,
  onToast,
}) => {
  const lang = resolveLanguage(language);
  const [tab, setTab] = useState<'agents' | 'setup'>('agents');
  const [clientTab, setClientTab] = useState<McpClientId>('antigravity');
  const [transport, setTransport] = useState<'http' | 'stdio'>('http');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [steerInputs, setSteerInputs] = useState<Record<string, string>>({});
  const [dispatchInputs, setDispatchInputs] = useState<Record<string, string>>({});

  const activeClientEntry = mcpConfigs[clientTab];
  const effectiveTransport =
    transport === 'http' && activeClientEntry.httpJson ? 'http' : 'stdio';
  const displayedJson =
    effectiveTransport === 'http' && activeClientEntry.httpJson
      ? activeClientEntry.httpJson
      : activeClientEntry.stdioJson;

  const handleCopy = async (text: string, key: string, toastMsg: string) => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      onToast(toastMsg);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    }
  };

  const onlineCount = connectedAgents.filter((a) => a.status !== 'disconnected').length;

  return (
    <div className="knotty-overlay-view" data-testid="agent-mcp-drawer">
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
          className={`knotty-tab-btn ${tab === 'agents' ? 'active' : ''}`}
          onClick={() => setTab('agents')}
        >
          {t(lang, `MCP Agents (${onlineCount})`, `反向控制 Agents (${onlineCount})`)}
        </button>
        <button
          type="button"
          className={`knotty-tab-btn ${tab === 'setup' ? 'active' : ''}`}
          onClick={() => setTab('setup')}
        >
          {t(lang, 'MCP Setup', 'MCP 接入配置')}
        </button>
      </div>

      <div className="knotty-overlay-scroll">
        {tab === 'agents' ? (
          <>
            {connectedAgents.length === 0 ? (
              <div className="knotty-subcard" style={{ textAlign: 'center', padding: 18 }}>
                <Radio size={20} color="var(--k-text-muted)" style={{ marginBottom: 6 }} />
                <div style={{ fontSize: 12, fontWeight: 600 }}>
                  {t(lang, 'No connected external MCP agents', '暂无已连接的外部 MCP Agent')}
                </div>
                <div style={{ fontSize: 11, color: 'var(--k-text-secondary)', marginTop: 4 }}>
                  {t(
                    lang,
                    'Switch to "MCP Setup" to copy the config for Antigravity, Claude Code, or Cursor for live reverse control.',
                    '切换到「MCP 接入配置」复制配置到 Antigravity / Claude Code / Cursor 即可实时反向控制。',
                  )}
                </div>
              </div>
            ) : (
              connectedAgents.map((agent) => {
                const isOnline = agent.status !== 'disconnected';
                const statusColor =
                  agent.status === 'busy'
                    ? '#4f6bf0'
                    : agent.status === 'paused'
                      ? '#d98a2b'
                      : agent.status === 'idle'
                        ? '#22a45d'
                        : '#9aa3b2';

                return (
                  <div key={agent.id} className="knotty-subcard">
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                        <Bot size={14} color={statusColor} />
                        <span
                          style={{
                            fontSize: 12.5,
                            fontWeight: 650,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {agent.name}
                        </span>
                        <span
                          style={{
                            fontSize: 9.5,
                            padding: '1.5px 6px',
                            borderRadius: 999,
                            background: 'rgba(79,107,240,0.1)',
                            color: 'var(--k-text-secondary)',
                          }}
                        >
                          {agent.clientType}
                        </span>
                      </div>
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 600,
                          color: statusColor,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        <span
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: '50%',
                            background: statusColor,
                          }}
                        />
                        {agent.status}
                      </span>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontSize: 10.5,
                        color: 'var(--k-text-muted)',
                        marginTop: 5,
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <Folder size={10} />
                        {formatDirBasename(agent.workingDir) || t(lang, 'No folder', '未指定目录')}
                      </span>
                      <span>
                        {t(lang, 'Heartbeat', '心跳')}{' '}
                        {formatRelativeTime(agent.lastHeartbeatAt, Date.now(), lang)}
                      </span>
                    </div>

                    {/* Reverse-Control Quick Buttons */}
                    {isOnline && (
                      <>
                        <div style={{ display: 'flex', gap: 5, marginTop: 8, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="knotty-mini-btn warn"
                            onClick={() => {
                              if (agent.currentTaskId) {
                                void onPauseTask(agent.currentTaskId);
                              } else {
                                void onSendCommand(agent.id, 'pause', {}, null);
                              }
                              onToast(
                                t(
                                  lang,
                                  `Sent pause command to ${agent.name}`,
                                  `已向 ${agent.name} 发送暂停指令`,
                                ),
                              );
                            }}
                          >
                            <Pause size={10} />
                            {t(lang, 'Pause', '暂停')}
                          </button>
                          <button
                            type="button"
                            className="knotty-mini-btn primary"
                            onClick={() => {
                              if (agent.currentTaskId) {
                                void onResumeTask(agent.currentTaskId);
                              } else {
                                void onSendCommand(agent.id, 'resume', {}, null);
                              }
                              onToast(
                                t(
                                  lang,
                                  `Sent resume command to ${agent.name}`,
                                  `已向 ${agent.name} 发送恢复指令`,
                                ),
                              );
                            }}
                          >
                            <Play size={10} />
                            {t(lang, 'Resume', '恢复')}
                          </button>
                          <button
                            type="button"
                            className="knotty-mini-btn danger"
                            onClick={() => {
                              if (agent.currentTaskId) {
                                void onCancelTask(agent.currentTaskId);
                              } else {
                                void onSendCommand(agent.id, 'cancel', {}, null);
                              }
                              onToast(
                                t(
                                  lang,
                                  `Sent cancel command to ${agent.name}`,
                                  `已向 ${agent.name} 发送取消指令`,
                                ),
                              );
                            }}
                          >
                            <Square size={9.5} />
                            {t(lang, 'Cancel', '取消')}
                          </button>
                        </div>

                        {/* Quick Dispatch to this MCP Agent (creates a real knot bound to agent!) */}
                        <div style={{ display: 'flex', gap: 5, marginTop: 7 }}>
                          <input
                            type="text"
                            className="knotty-field-input"
                            placeholder={t(
                              lang,
                              'Dispatch a task directly to this MCP agent...',
                              '直接派发任务给该 MCP Agent...',
                            )}
                            value={dispatchInputs[agent.id] ?? ''}
                            onChange={(e) =>
                              setDispatchInputs((prev) => ({
                                ...prev,
                                [agent.id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && (dispatchInputs[agent.id] ?? '').trim()) {
                                const prompt = dispatchInputs[agent.id].trim();
                                setDispatchInputs((prev) => ({ ...prev, [agent.id]: '' }));
                                void onCreateTask({
                                  title: prompt,
                                  workingDir: agent.workingDir || defaultWorkingDir || null,
                                  agentTarget: { kind: 'mcp', agentId: agent.id },
                                  autoDispatch: true,
                                });
                                onToast(
                                  t(
                                    lang,
                                    `Tied knot and dispatched to ${agent.name}`,
                                    `已创建结绳并派发至 ${agent.name}`,
                                  ),
                                );
                              }
                            }}
                          />
                          <button
                            type="button"
                            className="knotty-mini-btn primary"
                            style={{ height: 26, flexShrink: 0 }}
                            onClick={() => {
                              const prompt = (dispatchInputs[agent.id] ?? '').trim();
                              if (!prompt) return;
                              setDispatchInputs((prev) => ({ ...prev, [agent.id]: '' }));
                              void onCreateTask({
                                title: prompt,
                                workingDir: agent.workingDir || defaultWorkingDir || null,
                                agentTarget: { kind: 'mcp', agentId: agent.id },
                                autoDispatch: true,
                              });
                              onToast(
                                t(
                                  lang,
                                  `Tied knot and dispatched to ${agent.name}`,
                                  `已创建结绳并派发至 ${agent.name}`,
                                ),
                              );
                            }}
                          >
                            {t(lang, 'Dispatch', '派发')}
                          </button>
                        </div>

                        {/* Steer instruction input */}
                        <div style={{ display: 'flex', gap: 5, marginTop: 5 }}>
                          <input
                            type="text"
                            className="knotty-field-input"
                            placeholder={t(
                              lang,
                              'Send live steering instruction...',
                              '发送实时引导指令 (Steer)...',
                            )}
                            value={steerInputs[agent.id] ?? ''}
                            onChange={(e) =>
                              setSteerInputs((prev) => ({ ...prev, [agent.id]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && (steerInputs[agent.id] ?? '').trim()) {
                                const message = steerInputs[agent.id].trim();
                                setSteerInputs((prev) => ({ ...prev, [agent.id]: '' }));
                                if (agent.currentTaskId) {
                                  void onSteerTask(agent.currentTaskId, message);
                                } else {
                                  void onSendCommand(agent.id, 'steer', { message }, null);
                                }
                                onToast(
                                  t(
                                    lang,
                                    `Sent steer instruction to ${agent.name}`,
                                    `已发送引导指令至 ${agent.name}`,
                                  ),
                                );
                              }
                            }}
                          />
                          <button
                            type="button"
                            className="knotty-mini-btn"
                            style={{ height: 26, flexShrink: 0 }}
                            onClick={() => {
                              const message = (steerInputs[agent.id] ?? '').trim();
                              if (!message) return;
                              setSteerInputs((prev) => ({ ...prev, [agent.id]: '' }));
                              if (agent.currentTaskId) {
                                void onSteerTask(agent.currentTaskId, message);
                              } else {
                                void onSendCommand(agent.id, 'steer', { message }, null);
                              }
                              onToast(
                                t(
                                  lang,
                                  `Sent steer instruction to ${agent.name}`,
                                  `已发送引导指令至 ${agent.name}`,
                                ),
                              );
                            }}
                          >
                            <Send size={10} />
                            {t(lang, 'Steer', '引导')}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })
            )}

            {/* Recent Reverse-Control Command History */}
            {commands.length > 0 && (
              <div className="knotty-subcard">
                <div style={{ fontSize: 11, fontWeight: 650, marginBottom: 6 }}>
                  {t(lang, 'Recent Reverse-Control Commands', '最近反向控制指令记录')}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {commands.slice(0, 5).map((cmd) => (
                    <div
                      key={cmd.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontSize: 10.5,
                        color: 'var(--k-text-secondary)',
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        <strong>{cmd.type}</strong> · {cmd.agentId}
                      </span>
                      <span
                        style={{
                          fontSize: 9.5,
                          fontWeight: 600,
                          padding: '1px 6px',
                          borderRadius: 999,
                          background:
                            cmd.status === 'acked'
                              ? 'rgba(34,164,93,0.14)'
                              : 'rgba(79,107,240,0.12)',
                          color: cmd.status === 'acked' ? '#1f844c' : 'var(--k-accent-indigo)',
                        }}
                      >
                        {cmd.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <>
            {/* Streamable HTTP Endpoint Card */}
            <div className="knotty-subcard">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                }}
              >
                <span style={{ fontSize: 11.5, fontWeight: 650 }}>
                  {t(lang, 'Streamable HTTP MCP Endpoint', 'Streamable HTTP MCP 端点')}
                </span>
                <button
                  type="button"
                  className="knotty-mini-btn primary"
                  onClick={() =>
                    void handleCopy(
                      mcpConfigs.mcpHttpUrl,
                      'http-url',
                      t(lang, 'Copied MCP HTTP endpoint URL', '已复制 MCP HTTP 端点'),
                    )
                  }
                >
                  {copiedKey === 'http-url' ? <Check size={10} /> : <Copy size={10} />}
                  {t(lang, 'Copy URL', '复制 URL')}
                </button>
              </div>
              <div
                style={{
                  marginTop: 5,
                  fontFamily: 'var(--font-mono)',
                  fontSize: 11,
                  color: 'var(--k-accent-indigo)',
                  userSelect: 'text',
                }}
              >
                {mcpConfigs.mcpHttpUrl}
              </div>
            </div>

            {/* Client Tabs */}
            <div className="knotty-subcard">
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 8 }}>
                {CLIENT_TABS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`knotty-mini-btn ${clientTab === item.id ? 'primary' : ''}`}
                    onClick={() => setClientTab(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                }}
              >
                <span style={{ fontSize: 10.5, color: 'var(--k-text-muted)' }}>
                  {activeClientEntry.configPathHint}
                </span>
                {activeClientEntry.httpJson && (
                  <div className="knotty-filters">
                    <button
                      type="button"
                      className={`knotty-filter-pill ${effectiveTransport === 'http' ? 'active' : ''}`}
                      onClick={() => setTransport('http')}
                    >
                      HTTP
                    </button>
                    <button
                      type="button"
                      className={`knotty-filter-pill ${effectiveTransport === 'stdio' ? 'active' : ''}`}
                      onClick={() => setTransport('stdio')}
                    >
                      Stdio
                    </button>
                  </div>
                )}
              </div>

              <pre className="knotty-code-block">{displayedJson}</pre>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginTop: 8,
                  gap: 8,
                }}
              >
                <span style={{ fontSize: 10, color: 'var(--k-text-muted)', flex: 1 }}>
                  {activeClientEntry.notes}
                </span>
                <button
                  type="button"
                  className="knotty-mini-btn primary"
                  onClick={() =>
                    void handleCopy(
                      displayedJson,
                      `json-${clientTab}`,
                      t(
                        lang,
                        `Copied ${activeClientEntry.label} MCP config`,
                        `已复制 ${activeClientEntry.label} MCP 配置`,
                      ),
                    )
                  }
                >
                  {copiedKey === `json-${clientTab}` ? <Check size={10} /> : <Copy size={10} />}
                  {t(lang, 'Copy JSON', '复制 JSON')}
                </button>
              </div>

              {activeClientEntry.cliCommands && (
                <div style={{ marginTop: 9, paddingTop: 8, borderTop: '1px solid var(--k-divider)' }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <span style={{ fontSize: 10.5, fontWeight: 600 }}>
                      {t(lang, 'One-Line CLI Setup', '一键 CLI 接入命令')}
                    </span>
                    <button
                      type="button"
                      className="knotty-mini-btn"
                      onClick={() => {
                        const cmd =
                          effectiveTransport === 'http'
                            ? activeClientEntry.cliCommands?.http
                            : activeClientEntry.cliCommands?.stdio;
                        if (cmd) {
                          void handleCopy(
                            cmd,
                            'cli-cmd',
                            t(lang, 'Copied CLI command', '已复制 CLI 命令'),
                          );
                        }
                      }}
                    >
                      {copiedKey === 'cli-cmd' ? <Check size={10} /> : <Copy size={10} />}
                      {t(lang, 'Copy Command', '复制命令')}
                    </button>
                  </div>
                  <pre className="knotty-code-block" style={{ marginTop: 4 }}>
                    {effectiveTransport === 'http'
                      ? activeClientEntry.cliCommands.http
                      : activeClientEntry.cliCommands.stdio}
                  </pre>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
