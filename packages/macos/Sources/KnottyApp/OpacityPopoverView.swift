import KnottyCore
import SwiftUI

/// Translucent controls popover for tuning braided cord opacity, frosted glass panel opacity,
/// preset chips, and hover auto-boost.
struct OpacityPopoverView: View {
    @ObservedObject var store: KnottyStore
    @ObservedObject var uiState: KnottyUIState
    let palette: KnottyPalette

    private var cordPct: Int {
        Int((store.settings.cordOpacity * 100).rounded())
    }

    private var panelPct: Int {
        Int((store.settings.panelOpacity * 100).rounded())
    }

    private var lang: AppLanguage {
        store.language
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            HStack {
                Label(
                    L10n.tr("Opacity & Appearance", "透明度与视觉调校", lang: lang),
                    systemImage: "drop.halffull"
                )
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(palette.textPrimary)
                Spacer()
                Button {
                    withAnimation(.easeOut(duration: 0.14)) {
                        uiState.showOpacityPopover = false
                    }
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(palette.textMuted)
                        .frame(width: 20, height: 20)
                        .background(Circle().fill(palette.chipBackground))
                }
                .buttonStyle(.plain)
            }

            // 1. Cord Opacity Slider
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    Text(L10n.tr("Cord Opacity", "绳结透明度", lang: lang))
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(palette.textSecondary)
                    Spacer()
                    Text("\(cordPct)%")
                        .font(.system(size: 11, weight: .semibold, design: .monospaced))
                        .foregroundStyle(palette.textPrimary)
                }

                Slider(
                    value: Binding(
                        get: { store.settings.cordOpacity },
                        set: { newVal in
                            store.setCordOpacity(newVal, immediate: false)
                            uiState.flashOpacityHud(Int((newVal * 100).rounded()))
                        }
                    ),
                    in: KnottyConstants.cordOpacityMin...KnottyConstants.cordOpacityMax
                )
                .tint(palette.indigo)

                // Preset Chips (25% / 50% / 75% / 100%)
                HStack(spacing: 5) {
                    ForEach([25, 50, 75, 100], id: \.self) { preset in
                        let selected = abs(cordPct - preset) <= 3
                        Button {
                            store.setCordOpacity(Double(preset) / 100.0, immediate: true)
                            uiState.flashOpacityHud(preset)
                        } label: {
                            Text("\(preset)%")
                                .font(.system(size: 10.5, weight: .semibold))
                                .monospacedDigit()
                                .foregroundStyle(selected ? Color.white : palette.textSecondary)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 4)
                                .background(
                                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                                        .fill(selected ? palette.navyKnot : palette.chipBackground)
                                )
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            Divider().overlay(palette.divider)

            // 2. Frosted Glass Panel Opacity Slider
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    Text(L10n.tr("Glass Panel Opacity", "毛玻璃面板透明度", lang: lang))
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(palette.textSecondary)
                    Spacer()
                    Text("\(panelPct)%")
                        .font(.system(size: 11, weight: .semibold, design: .monospaced))
                        .foregroundStyle(palette.textPrimary)
                }

                Slider(
                    value: Binding(
                        get: { store.settings.panelOpacity },
                        set: { store.setPanelOpacity($0, immediate: false) }
                    ),
                    in: KnottyConstants.panelOpacityMin...KnottyConstants.panelOpacityMax
                )
                .tint(palette.linenStone)
            }

            Divider().overlay(palette.divider)

            // 3. Hover Auto-Boost Toggle
            HStack {
                VStack(alignment: .leading, spacing: 1.5) {
                    Text(L10n.tr("Boost on Hover", "悬停自动提亮", lang: lang))
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(palette.textPrimary)
                    Text(
                        L10n.tr(
                            "Brightens translucent cord when hovered",
                            "鼠标移到半透明绳结时自动恢复清晰",
                            lang: lang
                        )
                    )
                    .font(.system(size: 9.8))
                    .foregroundStyle(palette.textMuted)
                }
                Spacer()
                Toggle(
                    "",
                    isOn: Binding(
                        get: { store.settings.hoverOpacityBoost },
                        set: { store.setHoverOpacityBoost($0, immediate: true) }
                    )
                )
                .labelsHidden()
                .toggleStyle(.switch)
                .controlSize(.mini)
            }

            // 4. Option + Scroll Shortcut Tip
            HStack(spacing: 6) {
                Image(systemName: "computermouse.fill")
                    .font(.system(size: 10))
                    .foregroundStyle(palette.indigo)
                Text(
                    L10n.tr(
                        "Tip: Hover cord + Option-Scroll to adjust opacity ±5%",
                        "快捷键：悬停绳结按住 Option + 滚轮实时调节 ±5%",
                        lang: lang
                    )
                )
                .font(.system(size: 10))
                .foregroundStyle(palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(palette.indigo.opacity(0.08))
            )
        }
        .padding(12)
        .frame(width: 268)
        .background(
            ZStack {
                VisualEffectBackdrop(
                    isDark: palette.isDark,
                    panelOpacity: 0.98,
                    cornerRadius: 14,
                    isSnapshotMode: uiState.isSnapshotMode
                )
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(palette.isDark ? Color(hex: "#191E2A").opacity(0.90) : Color(hex: "#FCFBF9").opacity(0.92))
            }
            .shadow(color: Color.black.opacity(palette.isDark ? 0.44 : 0.22), radius: 18, y: 7)
        )
    }
}
