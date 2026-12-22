import type {
  AgentActivityState,
  AgentProfile,
  AgentRun,
  AppearanceSettings,
  ConnectedAgent,
  DispatchTaskInput,
  Task,
} from '@knotty/shared';
import { ArrowUpRight, Check, Flame, Folder, Play, Plus, RotateCcw } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeEffectiveCordOpacity,
  formatDirBasename,
  formatShortSessionId,
  getAgentActivityMeta,
  getEffectiveAgentActivity,
  getTaskVisualMeta,
  hasHighPriorityCordThread,
  hasLiveTmuxAttachment,
  shouldShowInlineRedThreadBadge,
  stepOpacity,
  substantiveProgressNote,
  type CordKnotKind,
} from '../utils/cord';
import { resolveLanguage, t } from '../utils/i18n';

export interface KnotCordProps {
  tasks: readonly Task[];
  settings: AppearanceSettings;
  agentProfiles: readonly AgentProfile[];
  connectedAgents: readonly ConnectedAgent[];
  /** Active/recent agent runs used to detect live tmux attachment */
  runs?: readonly AgentRun[];
  /** Task IDs that currently have an independent window open */
  openTaskIds?: readonly string[];
  /** Optional initial hovered task ID (useful for deterministic previews & SSR tests) */
  initialHoveredTaskId?: string | null;
  /** Task ID that was just tied for cinch micro-animation */
  recentlyTiedTaskId: string | null;
  /** Toggles the compact Task Hub window */
  onOpenWorkspace: () => void;
  /** Opens the standalone New Task window independently */
  onOpenCreateTask: () => void;
  /** Directly opens (or focuses) the clicked knot's own independent task window */
  onSelectTask: (task: Task) => void;
  /** Quick tie / untie action from the hover micro-tooltip bubble */
  onToggleTask: (task: Task) => void;
  /** Quick dispatch / smart resume action from the hover micro-tooltip bubble */
  onDispatchTask: (taskId: string, options?: DispatchTaskInput) => void;
  onOpacityChange: (nextCordOpacity: number) => void;
  onPinDragStart: (e: React.PointerEvent) => void;
  onCordHeightChange?: (height: number) => void;
  swayDirection: 'none' | 'left' | 'right';
}

interface KnotRenderSlot {
  task: Task;
  y: number;
  kind: CordKnotKind;
  isHighPriority: boolean;
  agentActivity: AgentActivityState;
}

const CORD_SVG_WIDTH = 92;

interface StrandPalette {
  light: string;
  mid: string;
  dark: string;
  outline: string;
}

const PALETTES: Record<CordKnotKind | 'linen', StrandPalette> = {
  linen: {
    light: '#F3EAD7',
    mid: '#D7C3A1',
    dark: '#A58C68',
    outline: '#7B6548',
  },
  'tight-knot': {
    light: '#5A657F',
    mid: '#3D465C',
    dark: '#252B3B',
    outline: '#191E2A',
  },
  'open-loop': {
    light: '#F3EAD7',
    mid: '#D5C09D',
    dark: '#A28965',
    outline: '#7A6447',
  },
  'accent-tie': {
    light: '#F27D6D',
    mid: '#DF5A49',
    dark: '#AC392B',
    outline: '#7B251A',
  },
  'active-weave': {
    light: '#7B94FF',
    mid: '#4F6BF0',
    dark: '#2E43AD',
    outline: '#1F2F7E',
  },
  'paused-loop': {
    light: '#F4BC68',
    mid: '#D98A2B',
    dark: '#9D5E16',
    outline: '#6D3F0C',
  },
  'failed-knot': {
    light: '#EF6D6D',
    mid: '#D13B3B',
    dark: '#962121',
    outline: '#691414',
  },
};

/** Renders braided herringbone cross-hatch twists along a vertical rope span */
function renderVerticalRopeSegment(
  x: number,
  y1: number,
  y2: number,
  keyPrefix: string,
  thickness = 7.4,
) {
  if (y2 <= y1 + 1) return null;
  const half = thickness / 2;
  const step = 6.2;
  const ticks: React.ReactNode[] = [];
  for (let y = y1 + 2; y < y2 - 2; y += step) {
    ticks.push(
      <path
        key={`${keyPrefix}-t-${y.toFixed(1)}`}
        d={`M ${x - half + 0.6} ${y} C ${x - 1} ${y + 2.2}, ${x + 1} ${y + 2.8}, ${x + half - 0.6} ${y + 4.4}`}
        stroke="#8C7352"
        strokeOpacity="0.62"
        strokeWidth="1.25"
        strokeLinecap="round"
        fill="none"
      />,
    );
    ticks.push(
      <path
        key={`${keyPrefix}-h-${y.toFixed(1)}`}
        d={`M ${x - half + 1.2} ${y - 0.8} C ${x - 0.5} ${y + 1.1}, ${x + 0.8} ${y + 1.8}, ${x + half - 1.4} ${y + 3.1}`}
        stroke="#FAF3E4"
        strokeOpacity="0.58"
        strokeWidth="0.9"
        strokeLinecap="round"
        fill="none"
      />,
    );
  }

  return (
    <g key={keyPrefix}>
      {/* Soft drop shadow */}
      <line
        x1={x + 1.2}
        y1={y1}
        x2={x + 1.2}
        y2={y2}
        stroke="rgba(22, 26, 35, 0.22)"
        strokeWidth={thickness + 1.4}
        strokeLinecap="round"
      />
      {/* Core braided linen cylinder */}
      <line
        x1={x}
        y1={y1}
        x2={x}
        y2={y2}
        stroke="url(#knottyLinenRopeGrad)"
        strokeWidth={thickness}
        strokeLinecap="round"
      />
      {/* Diagonal braided twist ribs */}
      {ticks}
    </g>
  );
}

/** Renders the signature braided knot glyph directly on the vertical cord */
function renderKnotGlyph(
  cx: number,
  cy: number,
  kind: CordKnotKind,
  isHighPriority = false,
  agentActivity: AgentActivityState = 'idle',
) {
  const p = PALETTES[kind];
  const coral = PALETTES['accent-tie'];

  if (kind === 'tight-knot') {
    return (
      <g filter="url(#knottySoftShadow)">
        <path
          d={`M ${cx - 10.5} ${cy - 4.2} C ${cx - 9} ${cy - 10.5}, ${cx + 9} ${cy - 10.5}, ${cx + 10.5} ${cy - 3.6} C ${cx + 11.5} ${cy + 1}, ${cx - 11.5} ${cy + 1}, ${cx - 10.5} ${cy - 4.2} Z`}
          fill={p.mid}
          stroke={p.outline}
          strokeWidth="1.5"
        />
        <path
          d={`M ${cx - 10.5} ${cy + 4.2} C ${cx - 9} ${cy + 10.5}, ${cx + 9} ${cy + 10.5}, ${cx + 10.5} ${cy + 3.6} C ${cx + 11.5} ${cy - 1}, ${cx - 11.5} ${cy - 1}, ${cx - 10.5} ${cy + 4.2} Z`}
          fill={p.dark}
          stroke={p.outline}
          strokeWidth="1.5"
        />
        <path
          d={`M ${cx - 8} ${cy - 6.5} C ${cx - 2} ${cy - 2}, ${cx + 2} ${cy + 2}, ${cx + 8.5} ${cy + 6}`}
          stroke={p.light}
          strokeWidth="4.6"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d={`M ${cx - 8} ${cy + 6} C ${cx - 1.5} ${cy + 1.5}, ${cx + 2} ${cy - 2}, ${cx + 8} ${cy - 6.5}`}
          stroke={p.mid}
          strokeWidth="4.2"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d={`M ${cx - 6.5} ${cy - 5} L ${cx + 6.5} ${cy + 4.5}`}
          stroke="#909DB8"
          strokeOpacity="0.52"
          strokeWidth="1.2"
          strokeDasharray="2.2 2.4"
          strokeLinecap="round"
        />
        <path
          d={`M ${cx - 6} ${cy + 4.5} L ${cx + 6} ${cy - 4.5}`}
          stroke="#7A86A2"
          strokeOpacity="0.45"
          strokeWidth="1.1"
          strokeDasharray="2 2.5"
          strokeLinecap="round"
        />
        {isHighPriority && (
          <g className="knotty-red-thread-accent">
            <path
              d={`M ${cx - 8.8} ${cy + 5.2} C ${cx - 2.2} ${cy + 1.8}, ${cx + 2.2} ${cy - 1.8}, ${cx + 8.8} ${cy - 5.2}`}
              stroke={coral.outline}
              strokeWidth="4.2"
              strokeLinecap="round"
              fill="none"
            />
            <path
              d={`M ${cx - 8.8} ${cy + 5.2} C ${cx - 2.2} ${cy + 1.8}, ${cx + 2.2} ${cy - 1.8}, ${cx + 8.8} ${cy - 5.2}`}
              stroke={coral.mid}
              strokeWidth="2.7"
              strokeLinecap="round"
              fill="none"
            />
            <path
              d={`M ${cx - 8.8} ${cy + 5.2} C ${cx - 2.2} ${cy + 1.8}, ${cx + 2.2} ${cy - 1.8}, ${cx + 8.8} ${cy - 5.2}`}
              stroke={coral.light}
              strokeOpacity="0.9"
              strokeWidth="1.05"
              strokeDasharray="2.2 2.6"
              strokeLinecap="round"
              fill="none"
            />
          </g>
        )}
      </g>
    );
  }

  if (kind === 'accent-tie') {
    const linen = PALETTES.linen;
    return (
      <g filter="url(#knottySoftShadow)">
        <path
          d={`M ${cx} ${cy - 15} C ${cx - 13} ${cy - 11}, ${cx - 13} ${cy + 11}, ${cx} ${cy + 15}`}
          stroke={linen.outline}
          strokeWidth="7.4"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d={`M ${cx} ${cy - 15} C ${cx - 13} ${cy - 11}, ${cx - 13} ${cy + 11}, ${cx} ${cy + 15}`}
          stroke={linen.mid}
          strokeWidth="5.4"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d={`M ${cx} ${cy - 15} C ${cx + 13} ${cy - 11}, ${cx + 13} ${cy + 11}, ${cx} ${cy + 15}`}
          stroke={p.outline}
          strokeWidth="7.6"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d={`M ${cx} ${cy - 15} C ${cx + 13} ${cy - 11}, ${cx + 13} ${cy + 11}, ${cx} ${cy + 15}`}
          stroke={p.mid}
          strokeWidth="5.6"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d={`M ${cx - 9} ${cy - 4.5} C ${cx - 2} ${cy - 1}, ${cx + 2} ${cy + 1}, ${cx + 9.5} ${cy + 4.5}`}
          stroke={p.mid}
          strokeWidth="4.6"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d={`M ${cx - 8} ${cy + 5} C ${cx - 1} ${cy + 1}, ${cx + 2} ${cy - 1.5}, ${cx + 8} ${cy - 5}`}
          stroke={linen.light}
          strokeWidth="3.6"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d={`M ${cx + 2} ${cy - 12} C ${cx + 11} ${cy - 7}, ${cx + 11} ${cy + 7}, ${cx + 2} ${cy + 12}`}
          stroke={p.light}
          strokeWidth="1.5"
          strokeDasharray="2.5 3"
          strokeLinecap="round"
          fill="none"
        />
      </g>
    );
  }

  if (kind === 'active-weave') {
    const linen = PALETTES.linen;
    const isWorking = agentActivity === 'working';
    const isNeedsInput = agentActivity === 'needs_input';
    const isTurnCompleted = agentActivity === 'turn_completed';
    const rightOutline = isHighPriority
      ? coral.outline
      : isNeedsInput
        ? '#92540B'
        : isTurnCompleted
          ? '#126337'
          : '#8F5A12';
    const rightMid = isHighPriority
      ? coral.mid
      : isNeedsInput
        ? '#E89B2D'
        : isTurnCompleted
          ? '#22A45D'
          : '#F2A33C';
    const centerDotColor = isHighPriority
      ? '#E05A47'
      : isNeedsInput
        ? '#E08B1A'
        : isTurnCompleted
          ? '#168447'
          : '#4F6BF0';
    return (
      <g>
        {isWorking && (
          <circle
            cx={cx}
            cy={cy}
            r={18}
            fill={isHighPriority ? 'url(#knottyActivePriorityAura)' : 'url(#knottyActiveAura)'}
            className="knotty-weave-halo is-working"
          />
        )}
        {isNeedsInput && (
          <circle
            cx={cx}
            cy={cy}
            r={19}
            fill="url(#knottyNeedsInputAura)"
            className="knotty-weave-halo is-needs-input"
          />
        )}
        {!isWorking && !isNeedsInput && !isTurnCompleted && (
          <circle
            cx={cx}
            cy={cy}
            r={17}
            fill={isHighPriority ? 'url(#knottyActivePriorityAura)' : 'url(#knottyActiveAura)'}
            className="knotty-weave-halo is-steady"
          />
        )}
        <g filter="url(#knottySoftShadow)">
          <path
            d={`M ${cx} ${cy - 15} C ${cx - 13.5} ${cy - 11}, ${cx - 13.5} ${cy + 11}, ${cx} ${cy + 15}`}
            stroke={p.outline}
            strokeWidth="7.4"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d={`M ${cx} ${cy - 15} C ${cx - 13.5} ${cy - 11}, ${cx - 13.5} ${cy + 11}, ${cx} ${cy + 15}`}
            stroke={p.mid}
            strokeWidth="5.4"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d={`M ${cx} ${cy - 15} C ${cx + 13.5} ${cy - 11}, ${cx + 13.5} ${cy + 11}, ${cx} ${cy + 15}`}
            stroke={rightOutline}
            strokeWidth={isHighPriority ? '7.6' : '7.4'}
            strokeLinecap="round"
            fill="none"
          />
          <path
            d={`M ${cx} ${cy - 15} C ${cx + 13.5} ${cy - 11}, ${cx + 13.5} ${cy + 11}, ${cx} ${cy + 15}`}
            stroke={rightMid}
            strokeWidth={isHighPriority ? '5.6' : '5.2'}
            strokeLinecap="round"
            fill="none"
          />
          {isHighPriority && (
            <path
              className="knotty-red-thread-accent"
              d={`M ${cx + 2} ${cy - 12} C ${cx + 11.5} ${cy - 7}, ${cx + 11.5} ${cy + 7}, ${cx + 2} ${cy + 12}`}
              stroke={coral.light}
              strokeWidth="1.5"
              strokeDasharray="2.4 2.8"
              strokeLinecap="round"
              fill="none"
            />
          )}
          <path
            d={`M ${cx - 9} ${cy - 3.5} C ${cx - 2} ${cy - 0.5}, ${cx + 2} ${cy + 0.5}, ${cx + 9} ${cy + 3.5}`}
            stroke={p.light}
            strokeWidth="4"
            strokeLinecap="round"
            fill="none"
          />
          {isHighPriority ? (
            <g className="knotty-red-thread-accent">
              <path
                d={`M ${cx - 8.5} ${cy + 4.2} C ${cx - 1} ${cy + 0.5}, ${cx + 2} ${cy - 0.5}, ${cx + 8.5} ${cy - 4.2}`}
                stroke={coral.outline}
                strokeWidth="4.8"
                strokeLinecap="round"
                fill="none"
              />
              <path
                d={`M ${cx - 8.5} ${cy + 4.2} C ${cx - 1} ${cy + 0.5}, ${cx + 2} ${cy - 0.5}, ${cx + 8.5} ${cy - 4.2}`}
                stroke={coral.mid}
                strokeWidth="3.4"
                strokeLinecap="round"
                fill="none"
              />
              <path
                d={`M ${cx - 8.5} ${cy + 4.2} C ${cx - 1} ${cy + 0.5}, ${cx + 2} ${cy - 0.5}, ${cx + 8.5} ${cy - 4.2}`}
                stroke={coral.light}
                strokeOpacity="0.9"
                strokeWidth="1.1"
                strokeDasharray="2.2 2.6"
                strokeLinecap="round"
                fill="none"
              />
            </g>
          ) : (
            <path
              d={`M ${cx - 8} ${cy + 4} C ${cx - 1} ${cy + 0.5}, ${cx + 2} ${cy - 0.5}, ${cx + 8} ${cy - 4}`}
              stroke={linen.light}
              strokeWidth="3.2"
              strokeLinecap="round"
              fill="none"
            />
          )}
          <circle cx={cx} cy={cy} r="3.1" fill="#FFFFFF" fillOpacity="0.92" />
          <circle cx={cx} cy={cy} r="1.7" fill={centerDotColor} />
        </g>
        {isNeedsInput && (
          <g
            className="knotty-knot-activity-badge is-needs-input"
            data-activity-badge="needs_input"
          >
            <circle
              cx={cx + 11.5}
              cy={cy - 11.5}
              r={6.4}
              fill="#E08B1A"
              stroke="#FFFFFF"
              strokeWidth="1.4"
            />
            <text
              x={cx + 11.5}
              y={cy - 8.5}
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="8.8"
              fontWeight="800"
            >
              ?
            </text>
          </g>
        )}
        {isTurnCompleted && (
          <g
            className="knotty-knot-activity-badge is-turn-completed"
            data-activity-badge="turn_completed"
          >
            <circle
              cx={cx + 11.5}
              cy={cy - 11.5}
              r={6.4}
              fill="#168447"
              stroke="#FFFFFF"
              strokeWidth="1.4"
            />
            <path
              d={`M ${cx + 8.7} ${cy - 11.5} L ${cx + 10.7} ${cy - 9.5} L ${cx + 14.5} ${cy - 13.6}`}
              stroke="#FFFFFF"
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </g>
        )}
      </g>
    );
  }

  if (kind === 'paused-loop') {
    const linen = PALETTES.linen;
    return (
      <g filter="url(#knottySoftShadow)">
        <path
          d={`M ${cx} ${cy - 14} C ${cx - 12.5} ${cy - 10}, ${cx - 12.5} ${cy + 10}, ${cx} ${cy + 14}`}
          stroke={p.outline}
          strokeWidth="7.2"
          fill="none"
        />
        <path
          d={`M ${cx} ${cy - 14} C ${cx - 12.5} ${cy - 10}, ${cx - 12.5} ${cy + 10}, ${cx} ${cy + 14}`}
          stroke={p.mid}
          strokeWidth="5.2"
          fill="none"
        />
        <path
          d={`M ${cx} ${cy - 14} C ${cx + 12.5} ${cy - 10}, ${cx + 12.5} ${cy + 10}, ${cx} ${cy + 14}`}
          stroke={isHighPriority ? coral.outline : linen.outline}
          strokeWidth={isHighPriority ? '7.4' : '7.2'}
          fill="none"
        />
        <path
          d={`M ${cx} ${cy - 14} C ${cx + 12.5} ${cy - 10}, ${cx + 12.5} ${cy + 10}, ${cx} ${cy + 14}`}
          stroke={isHighPriority ? coral.mid : linen.mid}
          strokeWidth={isHighPriority ? '5.4' : '5.2'}
          fill="none"
        />
        {isHighPriority && (
          <path
            className="knotty-red-thread-accent"
            d={`M ${cx + 2} ${cy - 11} C ${cx + 10.5} ${cy - 6.5}, ${cx + 10.5} ${cy + 6.5}, ${cx + 2} ${cy + 11}`}
            stroke={coral.light}
            strokeWidth="1.4"
            strokeDasharray="2.4 2.8"
            strokeLinecap="round"
            fill="none"
          />
        )}
        <rect x={cx - 3.5} y={cy - 4.2} width="2.4" height="8.4" rx="1.1" fill={p.mid} stroke="#fff" strokeWidth="0.6" />
        <rect x={cx + 1.1} y={cy - 4.2} width="2.4" height="8.4" rx="1.1" fill={p.mid} stroke="#fff" strokeWidth="0.6" />
      </g>
    );
  }

  if (kind === 'failed-knot') {
    return (
      <g filter="url(#knottySoftShadow)">
        <path
          d={`M ${cx - 10} ${cy - 5} C ${cx - 5} ${cy - 11}, ${cx + 5} ${cy - 11}, ${cx + 10} ${cy - 4} C ${cx + 12} ${cy + 3}, ${cx - 12} ${cy + 3}, ${cx - 10} ${cy - 5}`}
          fill={p.mid}
          stroke={p.outline}
          strokeWidth="1.6"
        />
        <path
          d={`M ${cx - 9} ${cy + 5} C ${cx - 4} ${cy + 10}, ${cx + 4} ${cy + 10}, ${cx + 9} ${cy + 4}`}
          stroke={p.dark}
          strokeWidth="4.6"
          strokeLinecap="round"
          fill="none"
        />
        {isHighPriority && (
          <g className="knotty-red-thread-accent">
            <path
              d={`M ${cx + 4.5} ${cy - 9.5} C ${cx + 13} ${cy - 5.5}, ${cx + 13} ${cy + 5.5}, ${cx + 5} ${cy + 9.2}`}
              stroke={coral.outline}
              strokeWidth="5"
              strokeLinecap="round"
              fill="none"
            />
            <path
              d={`M ${cx + 4.5} ${cy - 9.5} C ${cx + 13} ${cy - 5.5}, ${cx + 13} ${cy + 5.5}, ${cx + 5} ${cy + 9.2}`}
              stroke={coral.mid}
              strokeWidth="3.3"
              strokeLinecap="round"
              fill="none"
            />
            <path
              d={`M ${cx + 4.5} ${cy - 9.5} C ${cx + 13} ${cy - 5.5}, ${cx + 13} ${cy + 5.5}, ${cx + 5} ${cy + 9.2}`}
              stroke={coral.light}
              strokeWidth="1.2"
              strokeDasharray="2.2 2.6"
              strokeLinecap="round"
              fill="none"
            />
          </g>
        )}
        <path
          d={`M ${cx + 9} ${cy - 4} L ${cx + 14} ${cy - 7} M ${cx + 10} ${cy + 2} L ${cx + 15} ${cy + 4} M ${cx - 9} ${cy + 3} L ${cx - 14} ${cy + 6}`}
          stroke={p.light}
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </g>
    );
  }

  // Default: 'open-loop'
  return (
    <g filter="url(#knottySoftShadow)">
      <path
        d={`M ${cx} ${cy - 14.5} C ${cx - 12.5} ${cy - 11}, ${cx - 12.5} ${cy + 11}, ${cx} ${cy + 14.5}`}
        stroke={p.outline}
        strokeWidth="7.4"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d={`M ${cx} ${cy - 14.5} C ${cx - 12.5} ${cy - 11}, ${cx - 12.5} ${cy + 11}, ${cx} ${cy + 14.5}`}
        stroke={p.mid}
        strokeWidth="5.4"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d={`M ${cx} ${cy - 14.5} C ${cx + 12.5} ${cy - 11}, ${cx + 12.5} ${cy + 11}, ${cx} ${cy + 14.5}`}
        stroke={p.outline}
        strokeWidth="7.4"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d={`M ${cx} ${cy - 14.5} C ${cx + 12.5} ${cy - 11}, ${cx + 12.5} ${cy + 11}, ${cx} ${cy + 14.5}`}
        stroke={p.mid}
        strokeWidth="5.4"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d={`M ${cx - 8} ${cy - 4.5} C ${cx - 2} ${cy - 1}, ${cx + 2} ${cy + 1}, ${cx + 8} ${cy + 4.5}`}
        stroke={p.outline}
        strokeWidth="6.2"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d={`M ${cx - 8} ${cy - 4.5} C ${cx - 2} ${cy - 1}, ${cx + 2} ${cy + 1}, ${cx + 8} ${cy + 4.5}`}
        stroke={p.light}
        strokeWidth="4.2"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d={`M ${cx - 9} ${cy - 7} C ${cx - 11} ${cy}, ${cx - 11} ${cy + 5}, ${cx - 7} ${cy + 9}`}
        stroke={p.light}
        strokeWidth="1.4"
        strokeDasharray="2.5 3"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d={`M ${cx + 9} ${cy - 7} C ${cx + 11} ${cy}, ${cx + 11} ${cy + 5}, ${cx + 7} ${cy + 9}`}
        stroke={p.light}
        strokeWidth="1.4"
        strokeDasharray="2.5 3"
        strokeLinecap="round"
        fill="none"
      />
    </g>
  );
}

export const KnotCord: React.FC<KnotCordProps> = ({
  tasks,
  settings,
  agentProfiles,
  connectedAgents,
  runs,
  openTaskIds = [],
  initialHoveredTaskId = null,
  recentlyTiedTaskId,
  onOpenWorkspace,
  onOpenCreateTask,
  onSelectTask,
  onToggleTask,
  onDispatchTask,
  onOpacityChange,
  onPinDragStart,
  onCordHeightChange,
  swayDirection,
}) => {
  const [isHoveringCord, setIsHoveringCord] = useState(false);
  const [hoveredTaskId, setHoveredTaskId] = useState<string | null>(initialHoveredTaskId);
  const [opacityHud, setOpacityHud] = useState<number | null>(null);
  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openTaskIdSet = useMemo(() => new Set(openTaskIds), [openTaskIds]);

  useEffect(() => {
    return () => {
      if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
      if (leaveTimerRef.current) clearTimeout(leaveTimerRef.current);
    };
  }, []);

  const lang = resolveLanguage(settings.language);
  const isLeftDock = settings.dockEdge === 'left';
  const cordX = isLeftDock ? 34 : 58;

  // Organic vertical spacing along the minimal braided cord shaft (grows naturally as knots accumulate)
  const knotSlots: KnotRenderSlot[] = useMemo(() => {
    const slots: KnotRenderSlot[] = [];
    let cursorY = 74;
    for (const task of tasks) {
      const meta = getTaskVisualMeta(task, agentProfiles, connectedAgents, lang);
      slots.push({
        task,
        y: cursorY,
        kind: meta.knotKind,
        isHighPriority: hasHighPriorityCordThread(task),
        agentActivity: getEffectiveAgentActivity(task),
      });
      cursorY += meta.knotKind === 'tight-knot' ? 34 : 46;
    }
    return slots;
  }, [tasks, agentProfiles, connectedAgents, lang]);

  const lastKnotY = knotSlots.length > 0 ? knotSlots[knotSlots.length - 1].y : 126;
  const tasselStartY = Math.max(lastKnotY + 42, 168);
  const totalSvgHeight = tasselStartY + 56;

  useEffect(() => {
    onCordHeightChange?.(Math.ceil(totalSvgHeight));
  }, [totalSvgHeight, onCordHeightChange]);

  const effectiveOpacity = computeEffectiveCordOpacity(settings, {
    isHovering: isHoveringCord,
    isExpanded: false,
  });

  // Always show the beloved hover micro-tooltip bubble when hovering a knot on the minimal floating cord
  const hoveredSlot = hoveredTaskId
    ? knotSlots.find((s) => s.task.id === hoveredTaskId) ?? null
    : null;

  const handleWheel = (e: React.WheelEvent) => {
    if (!e.altKey) return;
    e.preventDefault();
    const deltaSteps = e.deltaY < 0 ? 1 : -1;
    const next = stepOpacity(settings.cordOpacity, deltaSteps, 0.05);
    onOpacityChange(next);
    setOpacityHud(Math.round(next * 100));
    if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    hudTimerRef.current = setTimeout(() => setOpacityHud(null), 1350);
  };

  const handleCordEnter = () => {
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    setIsHoveringCord(true);
  };

  const handleCordLeave = () => {
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current);
    }
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = null;
      setIsHoveringCord(false);
      setHoveredTaskId(null);
    }, 80);
  };

  const swayClass =
    swayDirection === 'left'
      ? 'knotty-cord-sway swaying-left'
      : swayDirection === 'right'
        ? 'knotty-cord-sway swaying-right'
        : 'knotty-cord-sway';

  return (
    <div
      className="knotty-cord-column"
      style={{ opacity: effectiveOpacity }}
      onWheel={handleWheel}
      data-testid="knotty-cord"
      data-effective-opacity={effectiveOpacity.toFixed(2)}
    >
      {/* Standalone Quick-Add "+" Button beside the Top Metallic Pin */}
      <button
        type="button"
        className={`knotty-cord-add-btn ${isLeftDock ? 'is-left-dock' : 'is-right-dock'}`}
        data-knotty-interactive="true"
        data-testid="cord-new-task-btn"
        aria-label={t(lang, 'New Task', '新建任务')}
        title={t(lang, 'Open standalone New Task window (⌘⇧K)', '打开独立新建任务窗口 (⌘⇧K)')}
        onClick={(e) => {
          e.stopPropagation();
          setHoveredTaskId(null);
          onOpenCreateTask();
        }}
        onMouseEnter={handleCordEnter}
        onMouseLeave={handleCordLeave}
      >
        <Plus size={12.5} strokeWidth={2.5} />
      </button>

      {/* Alt+Wheel Live Opacity HUD Pill */}
      {opacityHud !== null && (
        <div className="knotty-opacity-hud" role="status">
          {t(lang, `Cord Opacity ${opacityHud}%`, `绳结透明度 ${opacityHud}%`)}
        </div>
      )}

      {/* Hover Micro-Tooltip Bubble (clicking Open Window opens that task's independent window directly!) */}
      {hoveredSlot && (
        <div
          className="knotty-hover-bubble"
          data-knotty-interactive="true"
          data-testid="knotty-hover-bubble"
          style={{ top: `${Math.max(54, Math.min(hoveredSlot.y, totalSvgHeight - 60))}px` }}
          onMouseEnter={handleCordEnter}
          onMouseLeave={handleCordLeave}
        >
          {(() => {
            const meta = getTaskVisualMeta(hoveredSlot.task, agentProfiles, connectedAgents, lang);
            const activityMeta = getAgentActivityMeta(hoveredSlot.agentActivity, lang);
            const showActivityPill =
              hoveredSlot.task.status === 'in_progress' || hoveredSlot.agentActivity !== 'idle';
            const shortSessionId = formatShortSessionId(hoveredSlot.task.resumeSessionId);
            const dirName = formatDirBasename(hoveredSlot.task.workingDir);
            const isCompleted = hoveredSlot.task.status === 'completed';
            const isWindowOpen = openTaskIdSet.has(hoveredSlot.task.id);
            const activityDetail = hoveredSlot.task.agentActivityDetail?.trim() || null;
            const fallbackSnippet =
              substantiveProgressNote(hoveredSlot.task.progressNote, hoveredSlot.task.status) ||
              hoveredSlot.task.description.trim() ||
              null;
            const latestRun = runs?.find((r) => r.taskId === hoveredSlot.task.id);
            const hasLiveTmux = hasLiveTmuxAttachment(hoveredSlot.task, latestRun);
            const canSmartResume = Boolean(
              shortSessionId &&
                (hoveredSlot.task.status !== 'in_progress' ||
                  (runs !== undefined && !hasLiveTmux)),
            );
            return (
              <>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0, flexWrap: 'wrap' }}>
                    {showActivityPill ? (
                      <span
                        className={`knotty-activity-pill is-${activityMeta.tone}`}
                        data-testid="hover-bubble-activity-pill"
                      >
                        {activityMeta.pillLabel}
                      </span>
                    ) : (
                      <span
                        className={`knotty-status-label ${meta.knotKind}`}
                        style={{ fontSize: 10.5 }}
                      >
                        {meta.statusLabel}
                      </span>
                    )}
                    {shouldShowInlineRedThreadBadge(hoveredSlot.task) && (
                      <span
                        className="knotty-red-thread-micro"
                        data-testid="hover-bubble-red-thread-badge"
                        title={t(lang, 'Marked as high-priority red thread', '已标记为红绳高优任务')}
                      >
                        <Flame size={9.5} />
                        {t(lang, 'Priority', '红绳')}
                      </span>
                    )}
                    {isWindowOpen && (
                      <span className="knotty-window-open-badge">
                        <span className="dot" />
                        {t(lang, 'Open', '已开窗')}
                      </span>
                    )}
                  </div>
                  {dirName && (
                    <span className="knotty-dir-link" style={{ pointerEvents: 'none', padding: 0, margin: 0 }}>
                      <Folder size={9.5} />
                      <span>{dirName}</span>
                    </span>
                  )}
                </div>
                <div
                  style={{
                    fontSize: 12.5,
                    fontWeight: 600,
                    marginTop: 4,
                    color: 'var(--k-text-primary)',
                    textDecoration: isCompleted ? 'line-through' : 'none',
                    lineHeight: 1.35,
                  }}
                >
                  {hoveredSlot.task.title}
                </div>
                {shortSessionId && (
                  <div className="knotty-hover-session-row">
                    <span
                      className="knotty-session-micro"
                      data-testid="hover-bubble-session-pill"
                      title={t(
                        lang,
                        `Remembered session ID: ${hoveredSlot.task.resumeSessionId}`,
                        `已记忆会话 ID: ${hoveredSlot.task.resumeSessionId}`,
                      )}
                    >
                      🔗 {shortSessionId}
                    </span>
                  </div>
                )}
                {activityDetail ? (
                  <div
                    className={`knotty-hover-activity-detail is-${activityMeta.tone}`}
                    data-testid="hover-bubble-activity-detail"
                    title={activityDetail}
                  >
                    {activityDetail}
                  </div>
                ) : fallbackSnippet ? (
                  <div
                    style={{
                      fontSize: 10.5,
                      color: 'var(--k-text-secondary)',
                      marginTop: 3,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {fallbackSnippet}
                  </div>
                ) : null}
                <div style={{ display: 'flex', gap: 5, marginTop: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="knotty-mini-btn primary"
                    onClick={(e) => {
                      e.stopPropagation();
                      setHoveredTaskId(null);
                      onSelectTask(hoveredSlot.task);
                    }}
                    data-testid="hover-bubble-open-window-btn"
                  >
                    <ArrowUpRight size={10.5} />
                    {t(lang, 'Open Window', '打开窗口')}
                  </button>
                  <button
                    type="button"
                    className="knotty-mini-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleTask(hoveredSlot.task);
                    }}
                  >
                    <Check size={10.5} />
                    {isCompleted ? t(lang, 'Untie', '解开活结') : t(lang, 'Tie Knot', '打结')}
                  </button>
                  {canSmartResume ? (
                    <button
                      type="button"
                      className="knotty-mini-btn hover-indigo"
                      data-testid="hover-bubble-resume-btn"
                      title={t(
                        lang,
                        `Silently resume session (${shortSessionId})`,
                        `静默续接原对话 (${shortSessionId})`,
                      )}
                      onClick={(e) => {
                        e.stopPropagation();
                        setHoveredTaskId(null);
                        onDispatchTask(hoveredSlot.task.id);
                      }}
                    >
                      <RotateCcw size={10} />
                      {t(lang, 'Resume', '续接')}
                    </button>
                  ) : hoveredSlot.task.status === 'pending' ? (
                    <button
                      type="button"
                      className="knotty-mini-btn"
                      data-testid="hover-bubble-dispatch-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDispatchTask(hoveredSlot.task.id);
                      }}
                    >
                      <Play size={10} />
                      {t(lang, 'Dispatch', '派发')}
                    </button>
                  ) : null}
                </div>
              </>
            );
          })()}
        </div>
      )}

      <div className={swayClass}>
        <svg
          className="knotty-cord-svg"
          width={CORD_SVG_WIDTH}
          height={totalSvgHeight}
          viewBox={`0 0 ${CORD_SVG_WIDTH} ${totalSvgHeight}`}
          aria-label="Knotty braided task cord"
        >
          <defs>
            <linearGradient id="knottyLinenRopeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#A9906C" />
              <stop offset="28%" stopColor="#EFE4CE" />
              <stop offset="56%" stopColor="#DECAA6" />
              <stop offset="86%" stopColor="#B89F7A" />
              <stop offset="100%" stopColor="#8C7352" />
            </linearGradient>

            <radialGradient id="knottySilverPinGrad" cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#FFFFFF" />
              <stop offset="32%" stopColor="#E4E7EC" />
              <stop offset="72%" stopColor="#A3AAB6" />
              <stop offset="100%" stopColor="#656D7B" />
            </radialGradient>

            <radialGradient id="knottyActiveAura" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#5874FF" stopOpacity="0.65" />
              <stop offset="55%" stopColor="#F5A63B" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#4F6BF0" stopOpacity="0" />
            </radialGradient>

            <radialGradient id="knottyActivePriorityAura" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#E05A47" stopOpacity="0.7" />
              <stop offset="55%" stopColor="#5874FF" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#E05A47" stopOpacity="0" />
            </radialGradient>

            <radialGradient id="knottyNeedsInputAura" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.78" />
              <stop offset="55%" stopColor="#E08B1A" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#D97706" stopOpacity="0" />
            </radialGradient>

            <filter id="knottySoftShadow" x="-40%" y="-40%" width="180%" height="180%">
              <feDropShadow dx="1" dy="2.2" stdDeviation="2.2" floodColor="#141925" floodOpacity="0.26" />
            </filter>
          </defs>

          {/* 1. Hanging Cord Loop around Top Metallic Pin */}
          <g
            className="knotty-pin-hit"
            data-knotty-interactive="true"
            onPointerDown={onPinDragStart}
            onMouseEnter={handleCordEnter}
            onMouseLeave={handleCordLeave}
          >
            <title>
              {t(
                lang,
                'Drag pin to dock edge · Click to toggle Task Hub · Hold Option + Scroll for opacity',
                '拖动图钉贴边停靠 · 点击打开/隐藏任务中心 · 按住 Option + 滚轮调节透明度',
              )}
            </title>
            <circle cx={cordX} cy={22} r={22} fill="transparent" />
            <path
              d={`M ${cordX - 3.6} 46 C ${cordX - 10.5} 30, ${cordX - 8.5} 11, ${cordX} 11 C ${cordX + 8.5} 11, ${cordX + 10.5} 30, ${cordX + 3.6} 46`}
              stroke="#7E6749"
              strokeWidth="6.4"
              strokeLinecap="round"
              fill="none"
              filter="url(#knottySoftShadow)"
            />
            <path
              d={`M ${cordX - 3.6} 46 C ${cordX - 10.5} 30, ${cordX - 8.5} 11, ${cordX} 11 C ${cordX + 8.5} 11, ${cordX + 10.5} 30, ${cordX + 3.6} 46`}
              stroke="url(#knottyLinenRopeGrad)"
              strokeWidth="4.6"
              strokeLinecap="round"
              fill="none"
            />
            <rect
              x={cordX - 5.6}
              y={42.5}
              width={11.2}
              height={5.4}
              rx={2.5}
              fill="#D4BE9A"
              stroke="#7F684A"
              strokeWidth="1.2"
            />
            <circle cx={cordX} cy={20.5} r={8.6} fill="rgba(16, 20, 30, 0.24)" />
            <circle
              cx={cordX}
              cy={19.5}
              r={8.2}
              fill="url(#knottySilverPinGrad)"
              stroke="#68707E"
              strokeWidth="0.9"
            />
            <circle
              cx={cordX - 2.2}
              cy={16.8}
              r={2.4}
              fill="#FFFFFF"
              fillOpacity="0.72"
            />
          </g>

          {/* 2. Clickable Braided Vertical Cord Spine (click to open/toggle independent workspace) */}
          <g
            className="knotty-cord-hit"
            data-knotty-interactive="true"
            onClick={onOpenWorkspace}
            onMouseEnter={handleCordEnter}
            onMouseLeave={handleCordLeave}
          >
            <title>{t(lang, 'Click cord to toggle compact Task Hub', '点击绳身打开 / 隐藏紧凑任务中心')}</title>
            <rect
              x={cordX - 17}
              y={46}
              width={34}
              height={tasselStartY - 40}
              fill="transparent"
            />
            {renderVerticalRopeSegment(cordX, 46, tasselStartY, 'main-spine', 7.8)}
          </g>

          {/* 3. Interactive Knot Nodes along the Braided Cord (click directly opens that task's independent window!) */}
          {knotSlots.map((slot) => {
            const meta = getTaskVisualMeta(slot.task, agentProfiles, connectedAgents, lang);
            const activityMeta = getAgentActivityMeta(slot.agentActivity, lang);
            const isRecentlyTied = recentlyTiedTaskId === slot.task.id;
            const isWindowOpen = openTaskIdSet.has(slot.task.id);
            const activitySuffix =
              slot.kind === 'active-weave' || slot.agentActivity !== 'idle'
                ? ` · ${activityMeta.label}`
                : '';
            const prioritySuffix =
              slot.isHighPriority && slot.kind !== 'accent-tie'
                ? t(lang, ' · High Priority', ' · 红绳高优')
                : '';
            return (
              <g
                key={slot.task.id}
                className={`knotty-knot-node ${isRecentlyTied ? 'just-tied' : ''} ${isWindowOpen ? 'has-open-window' : ''}`}
                data-knotty-interactive="true"
                data-task-id={slot.task.id}
                data-window-open={isWindowOpen ? 'true' : 'false'}
                data-priority={slot.task.priority}
                data-high-priority-thread={slot.isHighPriority ? 'true' : 'false'}
                data-agent-activity={slot.agentActivity}
                onClick={(e) => {
                  e.stopPropagation();
                  setHoveredTaskId(null);
                  onSelectTask(slot.task);
                }}
                onMouseEnter={() => {
                  handleCordEnter();
                  setHoveredTaskId(slot.task.id);
                }}
                onMouseLeave={handleCordLeave}
              >
                <title>
                  {`${slot.task.title} (${meta.statusLabel}${activitySuffix}${prioritySuffix}) — ${t(lang, 'Click to open task window', '点击打开该任务的独立窗口')}`}
                </title>
                <circle cx={cordX} cy={slot.y} r={19} fill="transparent" />
                {isWindowOpen && (
                  <circle
                    cx={cordX}
                    cy={slot.y}
                    r={16.5}
                    fill="none"
                    stroke="#4F6BF0"
                    strokeOpacity="0.72"
                    strokeWidth="1.6"
                    strokeDasharray="3 2.5"
                    className="knotty-open-window-ring"
                  />
                )}
                {renderKnotGlyph(cordX, slot.y, slot.kind, slot.isHighPriority, slot.agentActivity)}
              </g>
            );
          })}

          {/* 4. Bound Whip-Wrap Neck & Multi-Strand Frayed Natural Linen Tassel */}
          <g
            className="knotty-cord-hit"
            data-knotty-interactive="true"
            onClick={onOpenWorkspace}
            onMouseEnter={handleCordEnter}
            onMouseLeave={handleCordLeave}
            filter="url(#knottySoftShadow)"
          >
            <rect
              x={cordX - 5.8}
              y={tasselStartY - 2}
              width={11.6}
              height={7.5}
              rx={2.8}
              fill="#CEB792"
              stroke="#7C6547"
              strokeWidth="1.2"
            />
            <line
              x1={cordX - 5.2}
              y1={tasselStartY + 1.8}
              x2={cordX + 5.2}
              y2={tasselStartY + 1.8}
              stroke="#8C7352"
              strokeWidth="1"
            />
            {[
              { dx: -11.5, dy: 38, ctrl: -6, color: '#BFA681', w: 2.1 },
              { dx: -8.5, dy: 43, ctrl: -4.5, color: '#E8DAC0', w: 2.3 },
              { dx: -5.5, dy: 45, ctrl: -2.5, color: '#CBB38D', w: 2.2 },
              { dx: -2.6, dy: 47, ctrl: -1.2, color: '#F1E6D2', w: 2.4 },
              { dx: 0.4, dy: 48, ctrl: 0.2, color: '#D6C09D', w: 2.5 },
              { dx: 3.4, dy: 46, ctrl: 1.5, color: '#EFE4CE', w: 2.3 },
              { dx: 6.4, dy: 44, ctrl: 3.1, color: '#C2A983', w: 2.2 },
              { dx: 9.2, dy: 41, ctrl: 4.8, color: '#E6D6BA', w: 2.1 },
              { dx: 11.8, dy: 36, ctrl: 6.2, color: '#B69D77', w: 1.9 },
            ].map((strand, idx) => (
              <path
                key={`tassel-${idx}`}
                d={`M ${cordX + strand.ctrl * 0.45} ${tasselStartY + 5} Q ${cordX + strand.ctrl} ${tasselStartY + 23} ${cordX + strand.dx} ${tasselStartY + strand.dy}`}
                stroke={strand.color}
                strokeWidth={strand.w}
                strokeLinecap="round"
                fill="none"
              />
            ))}
          </g>
        </svg>
      </div>
    </div>
  );
};
