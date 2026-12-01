export type SettingsCategoryId = 'appearance' | 'inference' | 'context' | 'tools' | 'security';

export interface SettingsCategoryMeta {
  id: SettingsCategoryId;
  label: string;
  title: string;
  description: string;
}

export const DEFAULT_SETTINGS_CATEGORY: SettingsCategoryId = 'appearance';

export const SETTINGS_CATEGORIES: readonly SettingsCategoryMeta[] = [
  {
    id: 'appearance',
    label: 'Appearance',
    title: 'Appearance & Layout',
    description:
      'Choose a theme preset, customize workspace colors, and adjust the chat reading width.',
  },
  {
    id: 'inference',
    label: 'Inference',
    title: 'Inference & Prompting',
    description:
      'Configure the local inference backend, LM Studio server, model display overrides, and prompt effort fallbacks.',
  },
  {
    id: 'context',
    label: 'Context & Output',
    title: 'Context & Output Budget',
    description:
      'Control output reply reserves, overflow safety margins, working context caps, and continuation safeguards.',
  },
  {
    id: 'tools',
    label: 'Files & Tools',
    title: 'Files, Folder Tools & MCP',
    description:
      'Manage workspace file edit permissions, scoped local project folder tools, check runner, and loopback MCP servers.',
  },
  {
    id: 'security',
    label: 'Security & Privacy',
    title: 'Security, Vault & Diagnostics',
    description:
      'Seal local data with AES-256-GCM encryption, configure redacted diagnostic logs, and inspect privacy boundaries.',
  },
] as const;

export function isSettingsCategoryId(value: unknown): value is SettingsCategoryId {
  return (
    typeof value === 'string' &&
    SETTINGS_CATEGORIES.some((category) => category.id === value)
  );
}

export function resolveSettingsCategory(value?: string | null): SettingsCategoryId {
  return isSettingsCategoryId(value) ? value : DEFAULT_SETTINGS_CATEGORY;
}

export function getSettingsCategoryMeta(id: SettingsCategoryId): SettingsCategoryMeta {
  return (
    SETTINGS_CATEGORIES.find((category) => category.id === id) ?? SETTINGS_CATEGORIES[0]
  );
}

export function getAdjacentSettingsCategory(
  current: SettingsCategoryId,
  direction: 'next' | 'prev',
): SettingsCategoryId {
  const index = SETTINGS_CATEGORIES.findIndex((category) => category.id === current);
  const safeIndex = index >= 0 ? index : 0;
  const delta = direction === 'next' ? 1 : -1;
  const nextIndex =
    (safeIndex + delta + SETTINGS_CATEGORIES.length) % SETTINGS_CATEGORIES.length;
  return SETTINGS_CATEGORIES[nextIndex].id;
}
