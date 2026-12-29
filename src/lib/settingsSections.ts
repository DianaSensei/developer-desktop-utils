import type { TranslationKey } from '@/lib/i18n';

// Settings sections, listed in the left nav of Settings and found by ⌘K.
// Labels reuse each section's title key, so nav, heading and search match.
// Ordered by frequency of use: everyday customization, then plugins,
// extensions and integrations, then rarely used information. Built-in plugin
// permissions live under Tools, and storage location under About.
export const SETTINGS_SECTIONS = [
  { id: 'appearance', label: 'settings.section.appearance' },
  { id: 'tools', label: 'settings.section.tools' },
  { id: 'shortcuts', label: 'settings.section.shortcuts' },
  { id: 'backup', label: 'settings.section.backup' },
  { id: 'extensions', label: 'settings.section.extensions' },
  { id: 'mcp', label: 'settings.mcp.title' },
  { id: 'permissions', label: 'settings.permissions.title' },
  { id: 'about', label: 'settings.about.title' },
  { id: 'config', label: 'settings.config.title' },
] as const satisfies ReadonlyArray<{ id: string; label: TranslationKey }>;

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id'];

export function isSettingsSectionId(value: unknown): value is SettingsSectionId {
  return typeof value === 'string' && SETTINGS_SECTIONS.some((s) => s.id === value);
}
