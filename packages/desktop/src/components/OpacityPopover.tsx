import {
  CORD_OPACITY_MAX,
  CORD_OPACITY_MIN,
  PANEL_OPACITY_MAX,
  PANEL_OPACITY_MIN,
  type AppLanguage,
  type AppearanceSettings,
  type UpdateAppearanceSettingsInput,
} from '@knotty/shared';
import { Sparkles } from 'lucide-react';
import React from 'react';
import { clampOpacity } from '../utils/cord';
import { resolveLanguage, t } from '../utils/i18n';

interface OpacityPopoverProps {
  settings: AppearanceSettings;
  language?: AppLanguage;
  onUpdate: (patch: UpdateAppearanceSettingsInput, immediate?: boolean) => void;
  onClose: () => void;
}

const OPACITY_PRESETS = [0.25, 0.5, 0.75, 1.0] as const;

export const OpacityPopover: React.FC<OpacityPopoverProps> = ({
  settings,
  language,
  onUpdate,
}) => {
  const lang = resolveLanguage(language ?? settings.language);
  const cordPct = Math.round(settings.cordOpacity * 100);
  const panelPct = Math.round(settings.panelOpacity * 100);
  const hoverTargetPct = Math.round(settings.hoverOpacityTarget * 100);

  return (
    <div
      className="knotty-popover"
      role="dialog"
      aria-label={t(lang, 'Opacity Controls', '透明度调节')}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 10,
        }}
      >
        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--k-text-primary)' }}>
          {t(lang, 'Cord & Panel Opacity', '绳结与面板透明度')}
        </span>
        <span style={{ fontSize: 10, color: 'var(--k-text-muted)' }}>
          {t(lang, 'Live', '实时生效')}
        </span>
      </div>

      {/* Cord Opacity */}
      <div className="knotty-slider-group">
        <div className="knotty-slider-header">
          <span>{t(lang, 'Cord Opacity', '绳结透明度 (Cord)')}</span>
          <span className="knotty-slider-value">{cordPct}%</span>
        </div>
        <input
          type="range"
          className="knotty-range"
          min={Math.round(CORD_OPACITY_MIN * 100)}
          max={Math.round(CORD_OPACITY_MAX * 100)}
          step={1}
          value={cordPct}
          onChange={(e) =>
            onUpdate({
              cordOpacity: clampOpacity(
                Number(e.target.value) / 100,
                CORD_OPACITY_MIN,
                CORD_OPACITY_MAX,
              ),
            })
          }
          aria-label={t(lang, 'Cord Opacity', '绳结透明度')}
        />
        <div className="knotty-preset-row">
          {OPACITY_PRESETS.map((preset) => {
            const pct = Math.round(preset * 100);
            const active = Math.abs(settings.cordOpacity - preset) < 0.025;
            return (
              <button
                key={preset}
                type="button"
                className={`knotty-preset-btn ${active ? 'active' : ''}`}
                onClick={() => onUpdate({ cordOpacity: preset }, true)}
              >
                {pct}%
              </button>
            );
          })}
        </div>
      </div>

      {/* Panel Opacity */}
      <div className="knotty-slider-group" style={{ marginTop: 11 }}>
        <div className="knotty-slider-header">
          <span>{t(lang, 'Glass Panel Opacity', '毛玻璃面板透明度 (Panel)')}</span>
          <span className="knotty-slider-value">{panelPct}%</span>
        </div>
        <input
          type="range"
          className="knotty-range"
          min={Math.round(PANEL_OPACITY_MIN * 100)}
          max={Math.round(PANEL_OPACITY_MAX * 100)}
          step={1}
          value={panelPct}
          onChange={(e) =>
            onUpdate({
              panelOpacity: clampOpacity(
                Number(e.target.value) / 100,
                PANEL_OPACITY_MIN,
                PANEL_OPACITY_MAX,
              ),
            })
          }
          aria-label={t(lang, 'Panel Opacity', '面板透明度')}
        />
      </div>

      {/* Hover Auto-Boost */}
      <div
        className="knotty-switch-row"
        style={{ borderTop: '1px solid var(--k-divider)', paddingTop: 9, marginTop: 6 }}
      >
        <div>
          <div style={{ fontWeight: 500, display: 'flex', alignItems: 'center', gap: 4 }}>
            <Sparkles size={12} color="var(--k-accent-indigo)" />
            {t(lang, 'Hover Auto-Boost', '悬停自动提亮')}
          </div>
          <div style={{ fontSize: 10, color: 'var(--k-text-muted)', marginTop: 1 }}>
            {t(
              lang,
              `Brighten cord to ${hoverTargetPct}% on hover`,
              `鼠标移至绳结时自动提亮至 ${hoverTargetPct}%`,
            )}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.hoverOpacityBoost}
          className={`knotty-switch ${settings.hoverOpacityBoost ? 'on' : ''}`}
          onClick={() =>
            onUpdate({ hoverOpacityBoost: !settings.hoverOpacityBoost }, true)
          }
        >
          <span className="knotty-switch-knob" />
        </button>
      </div>

      <div
        style={{
          marginTop: 7,
          fontSize: 10,
          color: 'var(--k-text-muted)',
          lineHeight: 1.4,
        }}
      >
        {t(
          lang,
          'Tip: Hold Option / Alt + Scroll over the cord to adjust opacity in ±5% steps.',
          '小技巧：悬停绳结时按住 Option / Alt + 滚轮可 ±5% 微调透明度',
        )}
      </div>
    </div>
  );
};
