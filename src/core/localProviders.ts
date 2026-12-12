import type { ModelOrigin } from './modelNames';
import type { AppSettings, BackendType, ModelProfile } from './types';

export interface LocalProviderMeta {
  id: BackendType;
  name: string;
  shortName: string;
  defaultEndpoint: string;
  tagline: string;
  iconOrigin: ModelOrigin;
}

export const LOCAL_PROVIDER_PRESETS: readonly LocalProviderMeta[] = [
  {
    id: 'lm_studio',
    name: 'LM Studio',
    shortName: 'LM Studio',
    defaultEndpoint: 'http://127.0.0.1:1234/v1',
    tagline: 'Local desktop runtime & GGUF/MLX server (port 1234)',
    iconOrigin: 'lmstudio',
  },
  {
    id: 'lowcon_local',
    name: 'LowCon Runner (GGUF)',
    shortName: 'LowCon Runner',
    defaultEndpoint: 'http://127.0.0.1:41740/v1',
    tagline: 'Direct GGUF folder runner via local llama-server (no LM Studio required)',
    iconOrigin: 'lowcon',
  },
  {
    id: 'ollama',
    name: 'Ollama',
    shortName: 'Ollama',
    defaultEndpoint: 'http://127.0.0.1:11434/v1',
    tagline: 'Offline local runner (`ollama serve`, port 11434)',
    iconOrigin: 'ollama',
  },
  {
    id: 'llama_cpp',
    name: 'llama.cpp',
    shortName: 'llama.cpp',
    defaultEndpoint: 'http://127.0.0.1:8080/v1',
    tagline: 'Native `llama-server` local GGUF engine (port 8080)',
    iconOrigin: 'default',
  },
  {
    id: 'koboldcpp',
    name: 'KoboldCpp',
    shortName: 'KoboldCpp',
    defaultEndpoint: 'http://127.0.0.1:5001/v1',
    tagline: 'Single-binary local GGUF inference server (port 5001)',
    iconOrigin: 'generic_spark',
  },
  {
    id: 'jan',
    name: 'Jan',
    shortName: 'Jan',
    defaultEndpoint: 'http://127.0.0.1:1337/v1',
    tagline: 'Local offline desktop AI server (port 1337)',
    iconOrigin: 'generic_bot',
  },
  {
    id: 'custom_local',
    name: 'Custom Local',
    shortName: 'Custom',
    defaultEndpoint: 'http://127.0.0.1:1234/v1',
    tagline: 'Any local loopback server (vLLM, LocalAI, Foundry, MLX-LM)',
    iconOrigin: 'default',
  },
] as const;

const VALID_BACKENDS = new Set<BackendType>(LOCAL_PROVIDER_PRESETS.map((p) => p.id));

/** Checks whether an unknown string is a supported local loopback provider ID. */
export function isValidBackendType(value: unknown): value is BackendType {
  return typeof value === 'string' && VALID_BACKENDS.has(value as BackendType);
}

/** Resolves stored backend settings (migrating legacy mock backends to LM Studio). */
export function resolveBackendType(value: unknown): BackendType {
  return isValidBackendType(value) ? value : 'lm_studio';
}

/** Returns UI and connection metadata for a local provider preset. */
export function getLocalProviderMeta(backend: BackendType | string | undefined): LocalProviderMeta {
  return (
    LOCAL_PROVIDER_PRESETS.find((p) => p.id === backend) ?? LOCAL_PROVIDER_PRESETS[0]
  );
}

/** Builds the default endpoint map for all local loopback inference providers. */
export function createDefaultProviderEndpoints(): Record<BackendType, string> {
  return {
    lowcon_local: 'http://127.0.0.1:41740/v1',
    lm_studio: 'http://127.0.0.1:1234/v1',
    ollama: 'http://127.0.0.1:11434/v1',
    llama_cpp: 'http://127.0.0.1:8080/v1',
    koboldcpp: 'http://127.0.0.1:5001/v1',
    jan: 'http://127.0.0.1:1337/v1',
    custom_local: 'http://127.0.0.1:1234/v1',
  };
}

/** Resolves the configured loopback endpoint for a given local provider. */
export function getEndpointForProvider(
  settings: Pick<AppSettings, 'activeBackendType' | 'lmStudioEndpoint' | 'providerEndpoints'>,
  backend: BackendType,
): string {
  const mapped = settings.providerEndpoints?.[backend]?.trim();
  if (mapped) return mapped;
  if (settings.activeBackendType === backend && settings.lmStudioEndpoint.trim()) {
    return settings.lmStudioEndpoint.trim();
  }
  return getLocalProviderMeta(backend).defaultEndpoint;
}

/** Returns a concise status label for the active loopback provider. */
export function getBackendDisplayLabel(backend: BackendType | string | undefined): string {
  return `${getLocalProviderMeta(backend).shortName} (Loopback)`;
}

/**
 * Internal helper distinguishing live local loopback HTTP models from
 * unit-test-only in-process fixtures (`in-process://...`).
 */
export function isInProcessTestProfile(profile?: Pick<ModelProfile, 'filePath'> | null): boolean {
  return Boolean(profile?.filePath && profile.filePath.startsWith('in-process://'));
}
