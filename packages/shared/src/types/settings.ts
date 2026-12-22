import { z } from 'zod';

export const DOCK_EDGES = ['right', 'left'] as const;
export const DockEdgeSchema = z.enum(DOCK_EDGES);
export type DockEdge = z.infer<typeof DockEdgeSchema>;

export const KNOT_LAYOUTS = ['settled-bottom', 'settled-top', 'chronological'] as const;
export const KnotLayoutSchema = z.enum(KNOT_LAYOUTS);
export type KnotLayout = z.infer<typeof KnotLayoutSchema>;

export const THEMES = ['light', 'dark', 'system'] as const;
export const ThemeSchema = z.enum(THEMES);
export type Theme = z.infer<typeof ThemeSchema>;

export const EXECUTION_MODES = ['tmux', 'background'] as const;
export const ExecutionModeSchema = z.enum(EXECUTION_MODES);
export type ExecutionMode = z.infer<typeof ExecutionModeSchema>;

export const PANEL_WIDTH_MODES = ['wide', 'compact'] as const;
export const PanelWidthModeSchema = z.enum(PANEL_WIDTH_MODES);
export type PanelWidthMode = z.infer<typeof PanelWidthModeSchema>;

export const APP_LANGUAGES = ['en', 'zh-CN'] as const;
export const AppLanguageSchema = z.enum(APP_LANGUAGES);
export type AppLanguage = z.infer<typeof AppLanguageSchema>;

export const CORD_OPACITY_MIN = 0.1;
export const CORD_OPACITY_MAX = 1.0;
export const PANEL_OPACITY_MIN = 0.3;
export const PANEL_OPACITY_MAX = 1.0;

export const AppearanceSettingsSchema = z.object({
  cordOpacity: z.number().min(CORD_OPACITY_MIN).max(CORD_OPACITY_MAX).default(0.85),
  panelOpacity: z.number().min(PANEL_OPACITY_MIN).max(PANEL_OPACITY_MAX).default(0.88),
  hoverOpacityBoost: z.boolean().default(true),
  hoverOpacityTarget: z.number().min(CORD_OPACITY_MIN).max(CORD_OPACITY_MAX).default(0.96),
  dockEdge: DockEdgeSchema.default('right'),
  cordX: z.number().finite().nullable().default(null),
  cordY: z.number().finite().default(28),
  soundEnabled: z.boolean().default(true),
  knotLayout: KnotLayoutSchema.default('settled-bottom'),
  theme: ThemeSchema.default('light'),
  globalShortcut: z.string().min(1).default('CommandOrControl+Shift+K'),
  defaultWorkingDir: z.string().default(''),
  executionMode: ExecutionModeSchema.default('tmux'),
  panelWidthMode: PanelWidthModeSchema.default('wide'),
  language: AppLanguageSchema.default('en'),
});
export type AppearanceSettings = z.infer<typeof AppearanceSettingsSchema>;

export const UpdateAppearanceSettingsInputSchema = z.object({
  cordOpacity: z.number().min(CORD_OPACITY_MIN).max(CORD_OPACITY_MAX).optional(),
  panelOpacity: z.number().min(PANEL_OPACITY_MIN).max(PANEL_OPACITY_MAX).optional(),
  hoverOpacityBoost: z.boolean().optional(),
  hoverOpacityTarget: z.number().min(CORD_OPACITY_MIN).max(CORD_OPACITY_MAX).optional(),
  dockEdge: DockEdgeSchema.optional(),
  cordX: z.number().finite().nullable().optional(),
  cordY: z.number().finite().optional(),
  soundEnabled: z.boolean().optional(),
  knotLayout: KnotLayoutSchema.optional(),
  theme: ThemeSchema.optional(),
  globalShortcut: z.string().min(1).optional(),
  defaultWorkingDir: z.string().optional(),
  executionMode: ExecutionModeSchema.optional(),
  panelWidthMode: PanelWidthModeSchema.optional(),
  language: AppLanguageSchema.optional(),
});
export type UpdateAppearanceSettingsInput = z.infer<
  typeof UpdateAppearanceSettingsInputSchema
>;
