import {
  detectModelOrigin,
  extractGgufRepoDisplayName,
  formatCleanModelName,
  MODEL_ICON_OPTIONS,
  sanitizePinnedModels,
  type ModelOrigin,
} from './modelNames';
import type { ModelProfile } from './types';

export const LOWCON_GGUF_PROFILE_PREFIX = 'lowcon_gguf_';

const VALID_ORIGINS = new Set<ModelOrigin>(MODEL_ICON_OPTIONS.map((opt) => opt.id));

/**
 * Returns the canonical settings key for a model profile or raw model ID.
 * Native GGUF profiles carry `lowcon_gguf_<relativePath>` as their `ModelProfile.id`,
 * while `connectedLmModels`, `selectedLmModel`, `modelDisplayAliases`, `modelIconOverrides`,
 * and `pinnedModels` use the raw `<relativePath>`.
 */
export function getCanonicalModelKey(
  profileOrId: Pick<ModelProfile, 'id' | 'backendType'> | string,
): string {
  if (typeof profileOrId === 'string') {
    const trimmed = profileOrId.trim();
    return trimmed.startsWith(LOWCON_GGUF_PROFILE_PREFIX)
      ? trimmed.slice(LOWCON_GGUF_PROFILE_PREFIX.length)
      : trimmed;
  }
  const id = profileOrId.id.trim();
  if (profileOrId.backendType === 'lowcon_local' && id.startsWith(LOWCON_GGUF_PROFILE_PREFIX)) {
    return id.slice(LOWCON_GGUF_PROFILE_PREFIX.length);
  }
  return id;
}

/**
 * Computes the clean default display name for any server or native GGUF model ID
 * without user overrides (using GGUF repo extraction for `.gguf` files).
 */
export function getDefaultModelDisplayName(
  rawModelId: string,
  matchingProfile?: Pick<ModelProfile, 'id' | 'name' | 'backendType' | 'localFilePath'>,
): string {
  const canonicalId = getCanonicalModelKey(rawModelId);
  if (!canonicalId) return matchingProfile?.name?.trim() || '';

  if (/\.gguf$/i.test(canonicalId)) {
    const repoName = extractGgufRepoDisplayName(canonicalId);
    if (repoName) return formatCleanModelName(repoName) || repoName;
  }
  if (matchingProfile?.localFilePath && /\.gguf$/i.test(matchingProfile.localFilePath)) {
    const repoName = extractGgufRepoDisplayName(matchingProfile.localFilePath);
    if (repoName) return formatCleanModelName(repoName) || repoName;
  }

  return formatCleanModelName(canonicalId) || canonicalId;
}

/**
 * Resolves the active display name for a `ModelProfile`, preferring any custom
 * alias stored under either its canonical key or profile ID.
 */
export function resolveProfileDisplayName(
  profile: Pick<ModelProfile, 'id' | 'name' | 'backendType' | 'localFilePath'>,
  aliases?: Record<string, string>,
): string {
  const canonicalKey = getCanonicalModelKey(profile);
  const canonicalAlias = aliases?.[canonicalKey]?.trim();
  if (canonicalAlias) return canonicalAlias;
  const legacyAlias = aliases?.[profile.id]?.trim();
  if (legacyAlias) return legacyAlias;
  return profile.name.trim() || getDefaultModelDisplayName(canonicalKey, profile);
}

/**
 * Resolves the active and auto-detected `ModelOrigin` symbol for a `ModelProfile`,
 * checking canonical and legacy keys in `modelIconOverrides`.
 */
export function resolveProfileIconOrigin(
  profile: Pick<ModelProfile, 'id' | 'name' | 'architecture' | 'backendType' | 'localFilePath'>,
  iconOverrides?: Record<string, ModelOrigin>,
): {
  activeOrigin: ModelOrigin;
  autoOrigin: ModelOrigin;
  hasCustomIcon: boolean;
} {
  const canonicalKey = getCanonicalModelKey(profile);
  const autoOrigin = detectModelOrigin({
    modelId: canonicalKey,
    profileName: profile.name,
    architecture: profile.architecture,
    backendType: profile.backendType,
  });

  const override = iconOverrides?.[canonicalKey] ?? iconOverrides?.[profile.id];
  if (override && VALID_ORIGINS.has(override)) {
    return { activeOrigin: override, autoOrigin, hasCustomIcon: true };
  }
  return { activeOrigin: autoOrigin, autoOrigin, hasCustomIcon: false };
}

/**
 * Checks whether a profile has a custom display name alias distinct from its default name.
 */
export function hasCustomProfileAlias(
  profile: Pick<ModelProfile, 'id' | 'name' | 'backendType' | 'localFilePath'>,
  aliases?: Record<string, string>,
): boolean {
  const canonicalKey = getCanonicalModelKey(profile);
  const defaultName = getDefaultModelDisplayName(canonicalKey, profile);
  const raw = aliases?.[canonicalKey]?.trim() || aliases?.[profile.id]?.trim() || '';
  return Boolean(raw && raw !== defaultName);
}

/**
 * Atomically updates a model's custom display name and/or symbol across
 * `modelDisplayAliases`, `modelIconOverrides`, and `workspace.models` while
 * pruning any legacy `lowcon_gguf_` duplicate map keys so Servers, Settings,
 * and the Chat model picker always stay in sync.
 */
export function syncModelIdentityUpdate(
  state: {
    models: readonly ModelProfile[];
    modelDisplayAliases?: Record<string, string>;
    modelIconOverrides?: Record<string, ModelOrigin>;
  },
  input: {
    targetKeyOrProfileId: string;
    /** Pass a non-empty string to set alias, `null` or `""` to reset, or `undefined` to leave untouched */
    alias?: string | null;
    /** Pass a `ModelOrigin` to set override, `null` to reset to Auto, or `undefined` to leave untouched */
    iconOrigin?: ModelOrigin | null;
  },
): {
  models: ModelProfile[];
  modelDisplayAliases: Record<string, string>;
  modelIconOverrides: Record<string, ModelOrigin>;
} {
  const rawTarget = input.targetKeyOrProfileId.trim();
  const canonicalKey = getCanonicalModelKey(rawTarget);
  const ggufProfileId = `${LOWCON_GGUF_PROFILE_PREFIX}${canonicalKey}`;

  const matchingProfile = state.models.find(
    (m) => m.id === rawTarget || m.id === ggufProfileId || getCanonicalModelKey(m) === canonicalKey,
  );
  const defaultName = getDefaultModelDisplayName(canonicalKey, matchingProfile);

  const nextAliases: Record<string, string> = { ...(state.modelDisplayAliases ?? {}) };
  const nextIcons: Record<string, ModelOrigin> = { ...(state.modelIconOverrides ?? {}) };

  // Migrate and prune any legacy `lowcon_gguf_` duplicate key
  if (ggufProfileId !== canonicalKey) {
    if (input.alias === undefined && nextAliases[ggufProfileId] && !nextAliases[canonicalKey]) {
      nextAliases[canonicalKey] = nextAliases[ggufProfileId];
    }
    delete nextAliases[ggufProfileId];

    if (input.iconOrigin === undefined && nextIcons[ggufProfileId] && !nextIcons[canonicalKey]) {
      nextIcons[canonicalKey] = nextIcons[ggufProfileId];
    }
    delete nextIcons[ggufProfileId];
  }

  if (input.alias !== undefined) {
    const trimmed = typeof input.alias === 'string' ? input.alias.trim() : '';
    if (trimmed && trimmed !== defaultName) {
      nextAliases[canonicalKey] = trimmed;
    } else {
      delete nextAliases[canonicalKey];
    }
  }

  if (input.iconOrigin !== undefined) {
    if (input.iconOrigin && VALID_ORIGINS.has(input.iconOrigin)) {
      nextIcons[canonicalKey] = input.iconOrigin;
    } else {
      delete nextIcons[canonicalKey];
    }
  }

  const nextModels = state.models.map((m) => {
    const isMatch =
      m.id === rawTarget || m.id === ggufProfileId || getCanonicalModelKey(m) === canonicalKey;
    if (!isMatch || input.alias === undefined) return m;
    const resolvedName = nextAliases[canonicalKey] || defaultName || m.name;
    return m.name === resolvedName ? m : { ...m, name: resolvedName };
  });

  return {
    models: nextModels,
    modelDisplayAliases: nextAliases,
    modelIconOverrides: nextIcons,
  };
}

/**
 * Reconciles `workspace.models` names and cleans legacy `lowcon_gguf_` keys whenever
 * `SettingsView` updates `modelDisplayAliases` or `modelIconOverrides` directly.
 */
export function syncWorkspaceModelsWithSettingsIdentity(
  models: readonly ModelProfile[],
  aliases?: Record<string, string>,
  iconOverrides?: Record<string, ModelOrigin>,
): {
  models: ModelProfile[];
  modelDisplayAliases: Record<string, string>;
  modelIconOverrides: Record<string, ModelOrigin>;
} {
  const cleanedAliases: Record<string, string> = {};
  if (aliases) {
    for (const [key, val] of Object.entries(aliases)) {
      const trimmedVal = typeof val === 'string' ? val.trim() : '';
      if (!trimmedVal) continue;
      if (key.startsWith(LOWCON_GGUF_PROFILE_PREFIX)) {
        const canonical = key.slice(LOWCON_GGUF_PROFILE_PREFIX.length);
        // Only migrate legacy key if canonical key wasn't explicitly set/deleted by SettingsView
        if (!(canonical in aliases) && !cleanedAliases[canonical]) {
          cleanedAliases[canonical] = trimmedVal;
        }
        continue;
      }
      cleanedAliases[key] = trimmedVal;
    }
  }

  const cleanedIcons: Record<string, ModelOrigin> = {};
  if (iconOverrides) {
    for (const [key, val] of Object.entries(iconOverrides)) {
      if (!val || !VALID_ORIGINS.has(val)) continue;
      if (key.startsWith(LOWCON_GGUF_PROFILE_PREFIX)) {
        const canonical = key.slice(LOWCON_GGUF_PROFILE_PREFIX.length);
        if (!(canonical in iconOverrides) && !cleanedIcons[canonical]) {
          cleanedIcons[canonical] = val;
        }
        continue;
      }
      cleanedIcons[key] = val;
    }
  }

  const syncedModels = models.map((m) => {
    if (m.backendType !== 'lowcon_local') return m;
    const canonicalKey = getCanonicalModelKey(m);
    const defaultName = getDefaultModelDisplayName(canonicalKey, m);
    const targetName = cleanedAliases[canonicalKey] || defaultName;
    if (!targetName || m.name === targetName) return m;
    return { ...m, name: targetName };
  });

  return {
    models: syncedModels,
    modelDisplayAliases: cleanedAliases,
    modelIconOverrides: cleanedIcons,
  };
}

export type GgufLibraryFilter = 'all' | 'vision' | 'pinned';

/**
 * Filters and orders discovered Native GGUF models by search query, filter tab,
 * and pinned status (keeping pinned models at the top).
 */
export function filterGgufModels(
  models: readonly ModelProfile[],
  options: {
    query?: string;
    filter?: GgufLibraryFilter;
    aliases?: Record<string, string>;
    pinnedModels?: readonly string[];
  } = {},
): ModelProfile[] {
  const query = (options.query ?? '').trim().toLowerCase();
  const filter = options.filter ?? 'all';
  const pinnedList = sanitizePinnedModels(options.pinnedModels);
  const pinnedOrder = new Map<string, number>();
  pinnedList.forEach((id, idx) => pinnedOrder.set(id, idx));

  const getPinRank = (m: ModelProfile): number | null => {
    const canonical = getCanonicalModelKey(m);
    if (pinnedOrder.has(canonical)) return pinnedOrder.get(canonical) as number;
    if (pinnedOrder.has(m.id)) return pinnedOrder.get(m.id) as number;
    return null;
  };

  const filtered = models.filter((m) => {
    if (filter === 'vision' && !m.mmprojPath) return false;
    if (filter === 'pinned' && getPinRank(m) === null) return false;
    if (!query) return true;

    const displayName = resolveProfileDisplayName(m, options.aliases).toLowerCase();
    const canonicalKey = getCanonicalModelKey(m).toLowerCase();
    const haystack = [
      displayName,
      canonicalKey,
      m.architecture ?? '',
      m.quantization ?? '',
      m.localFilePath ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });

  return [...filtered].sort((a, b) => {
    const rankA = getPinRank(a);
    const rankB = getPinRank(b);
    if (rankA !== null && rankB !== null) return rankA - rankB;
    if (rankA !== null) return -1;
    if (rankB !== null) return 1;
    return 0;
  });
}
