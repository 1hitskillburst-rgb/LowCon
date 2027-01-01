import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Mic, RefreshCw } from 'lucide-react';
import {
  fetchVoiceEngineStatus,
  getSpeechRecognitionConstructor,
  type VoiceEngineStatus,
} from '../../core/voiceDictation';
import type { VoiceDictationMode, VoiceDictationSettings } from '../../core/types';
import { SelectField } from '../ui/SelectField';

const INPUT_CLASS =
  'rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12.5px] text-[var(--lc-surf-ink)] placeholder:text-[var(--lc-mute)] focus:border-[var(--lc-accent)] focus:outline-none';

const SECONDARY_BTN_CLASS =
  'inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--lc-line)] bg-[var(--lc-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--lc-surf-ink)] transition-colors hover:bg-[var(--lc-surf-hover)] disabled:cursor-not-allowed disabled:opacity-45';

const VOICE_MODE_OPTIONS: Array<{
  id: VoiceDictationMode;
  label: string;
  hint: string;
}> = [
  {
    id: 'auto',
    label: 'Auto (Recommended)',
    hint: 'Instant live words as you speak, refined by local Whisper on finish when installed',
  },
  {
    id: 'local_whisper',
    label: 'Local Whisper',
    hint: '100% offline local Whisper transcription only (highest accuracy, no browser cloud speech)',
  },
  {
    id: 'browser',
    label: 'Browser Live',
    hint: 'Instant browser speech recognition only (zero local model needed)',
  },
];

const RECOMMENDED_WHISPER_MODELS = [
  { name: 'ggml-tiny.en.bin', size: '75 MB', note: 'Fastest, lowest CPU/RAM' },
  { name: 'ggml-base.en.bin', size: '142 MB', note: 'Best everyday speed & accuracy' },
  { name: 'ggml-small.en.bin', size: '466 MB', note: 'Strong punctuation & technical terms' },
  { name: 'ggml-large-v3-turbo-q5_0.bin', size: '547 MB', note: 'Near-cloud accuracy, quantized' },
] as const;

function formatCompactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${Math.round(bytes / (1024 * 1024))} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export interface VoiceDictationSettingsSectionProps {
  settings?: VoiceDictationSettings;
  onUpdateVoiceDictation: (next: VoiceDictationSettings) => void;
  initialStatus?: VoiceEngineStatus | null;
}

export const VoiceDictationSettingsSection: React.FC<VoiceDictationSettingsSectionProps> = ({
  settings,
  onUpdateVoiceDictation,
  initialStatus = null,
}) => {
  const voiceCfg: VoiceDictationSettings = {
    mode: settings?.mode ?? 'auto',
    whisperCliPath: settings?.whisperCliPath ?? '',
    whisperModelPath: settings?.whisperModelPath ?? '',
    selectedLocalModel: settings?.selectedLocalModel ?? '',
    language: settings?.language ?? '',
  };

  const [status, setStatus] = useState<VoiceEngineStatus | null>(initialStatus);
  const [isChecking, setIsChecking] = useState(false);
  const [showSetupGuide, setShowSetupGuide] = useState(false);

  const hasBrowserSpeech =
    typeof window !== 'undefined' && Boolean(getSpeechRecognitionConstructor(window));

  const checkVoiceStatus = useCallback(
    async (override?: Partial<VoiceDictationSettings>, signal?: AbortSignal) => {
      const cliPath =
        override?.whisperCliPath !== undefined ? override.whisperCliPath : voiceCfg.whisperCliPath;
      const modelPath =
        override?.whisperModelPath !== undefined
          ? override.whisperModelPath
          : voiceCfg.whisperModelPath;
      const selectedLocalModel =
        override?.selectedLocalModel !== undefined
          ? override.selectedLocalModel
          : voiceCfg.selectedLocalModel;

      setIsChecking(true);
      try {
        const res = await fetchVoiceEngineStatus({
          whisperCliPath: cliPath,
          whisperModelPath: modelPath,
          selectedLocalModel,
          signal,
        });
        if (!signal?.aborted) {
          setStatus(res);
        }
      } finally {
        if (!signal?.aborted) {
          setIsChecking(false);
        }
      }
    },
    [voiceCfg.selectedLocalModel, voiceCfg.whisperCliPath, voiceCfg.whisperModelPath],
  );

  useEffect(() => {
    if (initialStatus) return;
    const controller = new AbortController();
    void checkVoiceStatus(undefined, controller.signal);
    return () => controller.abort();
  }, [checkVoiceStatus, initialStatus]);

  const updateField = (patch: Partial<VoiceDictationSettings>) => {
    onUpdateVoiceDictation({
      ...voiceCfg,
      ...patch,
    });
  };

  const hasWhisper = Boolean(status?.hasWhisper);
  const readyModels = (status?.models ?? []).filter((m) => m.ready);
  const unreadyBinModels = (status?.models ?? []).filter(
    (m) => !m.ready && m.engine === 'whisper-cli',
  );
  const hasPathError = Boolean(status?.cliError || status?.modelError);

  const statusSummary = (() => {
    if (isChecking && !status) return 'Checking local voice engines...';
    if (hasPathError) {
      return status?.cliError || status?.modelError || 'Custom Whisper path invalid';
    }
    if (hasWhisper) {
      const modelLabel = status?.selectedModelLabel || status?.preferredEngine || 'Whisper';
      if (voiceCfg.mode === 'auto' && hasBrowserSpeech) {
        return `Live preview + Local Whisper ready · ${modelLabel}`;
      }
      if (voiceCfg.mode === 'browser') {
        return hasBrowserSpeech
          ? `Browser Live active (Local Whisper installed: ${modelLabel})`
          : `Local Whisper fallback · ${modelLabel}`;
      }
      return `Local Whisper ready · ${modelLabel}`;
    }
    if (unreadyBinModels.length > 0) {
      return `Found ${unreadyBinModels.length} GGML model(s), but whisper-cli binary was not detected`;
    }
    if (hasBrowserSpeech) {
      return 'Browser Live Speech active (no local Whisper model cached yet)';
    }
    if (status?.preferredEngine === 'windows-speech') {
      return 'Windows offline Speech fallback (add a local Whisper model for higher accuracy)';
    }
    return 'No local Whisper model detected — configure below or use a browser with SpeechRecognition';
  })();

  const statusDotClass = hasPathError
    ? 'bg-[var(--lc-danger)]'
    : hasWhisper
      ? 'bg-[var(--lc-green)]'
      : hasBrowserSpeech
        ? 'bg-[var(--lc-accent)]'
        : 'bg-[var(--lc-warn)]';

  return (
    <section
      className="py-6"
      data-testid="voice-dictation-settings-section"
      aria-label="Voice Dictation and Local Whisper settings"
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Mic className="h-4 w-4 text-[var(--lc-mute)]" aria-hidden="true" />
            <h2 className="text-[14.5px] font-semibold tracking-tight text-[var(--lc-ink)]">
              Voice Dictation &amp; Local Whisper
            </h2>
          </div>
          <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--lc-mute)]">
            Words stream live into the type bar as you speak. Add a local Whisper model for
            high-accuracy transcription with zero background RAM — Whisper runs only on demand when
            you finish speaking.
          </p>
        </div>
        <button
          type="button"
          data-testid="voice-status-refresh-btn"
          disabled={isChecking}
          onClick={() => void checkVoiceStatus()}
          className={SECONDARY_BTN_CLASS}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isChecking ? 'animate-spin' : ''}`} />
          <span>{isChecking ? 'Checking...' : 'Re-check'}</span>
        </button>
      </div>

      <div className="divide-y divide-[var(--lc-line-soft)]/60">
        {/* Live Engine Status */}
        <div className="py-3.5 first:pt-1" data-testid="voice-engine-status-strip">
          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-medium text-[var(--lc-ink)]">
                Active Speech Engine
              </div>
              <div className="mt-1 flex items-center gap-2 text-[12px] text-[var(--lc-ink2)]">
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass}`}
                />
                <span className={hasPathError ? 'text-[var(--lc-danger)]' : ''}>
                  {statusSummary}
                </span>
              </div>
              {status?.cliPath && !status.cliError && (
                <p className="mt-1 truncate font-mono text-[11px] text-[var(--lc-mute)]">
                  CLI: {status.cliPath}
                </p>
              )}
            </div>
            <div className="shrink-0 text-[11.5px] text-[var(--lc-mute)] tabular-nums">
              {hasWhisper
                ? `${readyModels.length} local model${readyModels.length === 1 ? '' : 's'} · 0 MB idle`
                : '0 MB bundled'}
            </div>
          </div>
        </div>

        {/* Engine Mode */}
        <div className="py-3.5">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-medium text-[var(--lc-ink)]">Dictation Mode</div>
              <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--lc-mute)]">
                {VOICE_MODE_OPTIONS.find((o) => o.id === voiceCfg.mode)?.hint}
              </p>
            </div>
            <div
              className="inline-flex flex-wrap items-center gap-1 rounded-[9px] bg-[var(--lc-surface)] p-1"
              role="group"
              aria-label="Voice dictation mode"
              data-testid="voice-mode-group"
            >
              {VOICE_MODE_OPTIONS.map((opt) => {
                const isActive = voiceCfg.mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`voice-mode-${opt.id}`}
                    aria-pressed={isActive}
                    title={opt.hint}
                    onClick={() => updateField({ mode: opt.id })}
                    className={`rounded-[7px] px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                      isActive
                        ? 'bg-[var(--lc-active-pill-bg)] text-[var(--lc-active-pill-fg)] shadow-xs'
                        : 'text-[var(--lc-surf-ink2)] hover:text-[var(--lc-surf-ink)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Local Whisper Model Picker / Lightweight Setup Guide */}
        <div className="py-3.5">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
            <div className="min-w-0 flex-1">
              <label
                htmlFor="voice-local-model-select"
                className="block text-[13.5px] font-medium text-[var(--lc-ink)]"
              >
                Local Whisper Model
              </label>
              <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--lc-mute)]">
                {readyModels.length > 0
                  ? 'Models stay completely outside the app bundle and load only while transcribing.'
                  : `Drop a GGML .bin model into ${status?.cacheDir || '~/.cache/whisper'} (no downloads are ever triggered automatically).`}
              </p>
            </div>
            {readyModels.length > 0 ? (
              <SelectField
                id="voice-local-model-select"
                data-testid="voice-local-model-select"
                value={voiceCfg.selectedLocalModel || status?.selectedModelId || ''}
                onChange={(e) => updateField({ selectedLocalModel: e.target.value })}
                containerClassName="min-w-[220px] max-w-[340px]"
                className={`${INPUT_CLASS} h-[34px] w-full tabular-nums`}
              >
                {readyModels.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.label} · {formatCompactBytes(model.sizeBytes)}
                  </option>
                ))}
              </SelectField>
            ) : (
              <button
                type="button"
                data-testid="voice-whisper-setup-toggle"
                aria-expanded={showSetupGuide}
                onClick={() => setShowSetupGuide((prev) => !prev)}
                className={SECONDARY_BTN_CLASS}
              >
                {showSetupGuide ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
                <span>Lightweight Setup Guide</span>
              </button>
            )}
          </div>

          {showSetupGuide && readyModels.length === 0 && (
            <div
              data-testid="voice-whisper-setup-guide"
              className="mt-3 rounded-[9px] border border-[var(--lc-line-soft)] bg-[var(--lc-surface)]/70 p-3.5 text-[12px] text-[var(--lc-ink2)]"
            >
              <p className="font-medium text-[var(--lc-ink)]">
                Keep LowCon lightweight — install Whisper externally on demand:
              </p>
              <ol className="mt-2 list-decimal space-y-1.5 pl-4 text-[12px] leading-relaxed text-[var(--lc-ink2)]">
                <li>
                  Install{' '}
                  <code className="font-mono text-[11.5px] text-[var(--lc-ink)]">whisper-cli</code>{' '}
                  (from <code className="font-mono text-[11.5px]">whisper.cpp</code>) and place it
                  on your PATH or point to it below.
                </li>
                <li>
                  Place one compact GGML model file in{' '}
                  <code className="font-mono text-[11.5px] text-[var(--lc-ink)]">
                    {status?.cacheDir || '~/.cache/whisper'}
                  </code>{' '}
                  (or select a custom file path below), then click <strong>Re-check</strong>.
                </li>
              </ol>
              <div className="mt-3 space-y-1.5 border-t border-[var(--lc-line-soft)]/70 pt-2.5">
                {RECOMMENDED_WHISPER_MODELS.map((item) => (
                  <div
                    key={item.name}
                    className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 text-[11.5px]"
                  >
                    <span className="font-mono font-medium text-[var(--lc-ink)]">{item.name}</span>
                    <span className="text-[var(--lc-mute)] tabular-nums">
                      <strong className="font-medium text-[var(--lc-ink2)]">{item.size}</strong> ·{' '}
                      {item.note}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Custom whisper-cli Path */}
        <div className="py-3.5">
          <div className="min-w-0">
            <label
              htmlFor="voice-whisper-cli-input"
              className="block text-[13.5px] font-medium text-[var(--lc-ink)]"
            >
              whisper-cli Binary Path (Optional)
            </label>
            <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--lc-mute)]">
              Leave blank to auto-detect <code className="font-mono text-[11px]">whisper-cli</code>{' '}
              on PATH. Only Whisper binaries (<code className="font-mono text-[11px]">whisper-cli</code>,{' '}
              <code className="font-mono text-[11px]">whisper</code>,{' '}
              <code className="font-mono text-[11px]">main</code>) are allowed.
            </p>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <input
              id="voice-whisper-cli-input"
              data-testid="voice-whisper-cli-input"
              type="text"
              value={voiceCfg.whisperCliPath ?? ''}
              placeholder="Auto-detect whisper-cli (e.g. C:\Tools\whisper\whisper-cli.exe)"
              onChange={(e) => updateField({ whisperCliPath: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void checkVoiceStatus();
              }}
              className={`${INPUT_CLASS} min-w-[240px] flex-1 font-mono`}
            />
            <button
              type="button"
              data-testid="voice-verify-paths-btn"
              disabled={isChecking}
              onClick={() => void checkVoiceStatus()}
              className={SECONDARY_BTN_CLASS}
            >
              Verify
            </button>
          </div>
          {status?.cliError && (
            <p
              data-testid="voice-cli-error"
              className="mt-1.5 text-[11.5px] text-[var(--lc-danger)]"
            >
              {status.cliError}
            </p>
          )}
        </div>

        {/* Custom Model File Path */}
        <div className="py-3.5">
          <div className="min-w-0">
            <label
              htmlFor="voice-whisper-model-input"
              className="block text-[13.5px] font-medium text-[var(--lc-ink)]"
            >
              Custom Whisper Model File (Optional)
            </label>
            <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--lc-mute)]">
              Point directly to a <code className="font-mono text-[11px]">.bin</code> (whisper.cpp),{' '}
              <code className="font-mono text-[11px]">.pt</code> (Python Whisper), or{' '}
              <code className="font-mono text-[11px]">faster-whisper</code> snapshot folder.
            </p>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <input
              id="voice-whisper-model-input"
              data-testid="voice-whisper-model-input"
              type="text"
              value={voiceCfg.whisperModelPath ?? ''}
              placeholder="Auto-detect from ~/.cache/whisper (e.g. D:\Models\ggml-base.en.bin)"
              onChange={(e) => updateField({ whisperModelPath: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void checkVoiceStatus();
              }}
              className={`${INPUT_CLASS} min-w-[240px] flex-1 font-mono`}
            />
            <button
              type="button"
              data-testid="voice-verify-model-btn"
              disabled={isChecking}
              onClick={() => void checkVoiceStatus()}
              className={SECONDARY_BTN_CLASS}
            >
              Verify
            </button>
          </div>
          {status?.modelError && (
            <p
              data-testid="voice-model-error"
              className="mt-1.5 text-[11.5px] text-[var(--lc-danger)]"
            >
              {status.modelError}
            </p>
          )}
        </div>

        {/* Optional Language Pin */}
        <div className="py-3.5 last:pb-0">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
            <div className="min-w-0 flex-1">
              <label
                htmlFor="voice-language-input"
                className="block text-[13.5px] font-medium text-[var(--lc-ink)]"
              >
                Dictation Language
              </label>
              <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--lc-mute)]">
                Leave blank to use your system locale, or set a BCP-47 code (e.g.{' '}
                <code className="font-mono text-[11px]">en-US</code>,{' '}
                <code className="font-mono text-[11px]">es</code>,{' '}
                <code className="font-mono text-[11px]">fr</code>).
              </p>
            </div>
            <input
              id="voice-language-input"
              data-testid="voice-language-input"
              type="text"
              value={voiceCfg.language ?? ''}
              placeholder="Auto (en-US)"
              onChange={(e) => updateField({ language: e.target.value })}
              className={`${INPUT_CLASS} w-40 font-mono`}
            />
          </div>
        </div>
      </div>
    </section>
  );
};
