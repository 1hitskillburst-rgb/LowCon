const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const MAX_VOICE_WAV_BYTES = 20 * 1024 * 1024; // 20 MB cap
const DEFAULT_TRANSCRIBE_TIMEOUT_MS = 90_000;
const UNSLOTH_PYTHON_EXE = 'C:\\Users\\augpo\\.unsloth\\studio\\unsloth_studio\\Scripts\\python.exe';

const PREFERRED_WHISPER_NAMES = [
  'base.en',
  'base',
  'small.en',
  'small',
  'tiny.en',
  'tiny',
  'medium.en',
  'medium',
  'turbo',
  'large-v3-turbo',
  'large-v3',
  'large-v2',
  'large',
];

function isValidWavBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44) return false;
  return (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE'
  );
}

function normalizeLanguageCode(rawLang) {
  const cleaned = String(rawLang || '').trim();
  if (!cleaned) return '';
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(cleaned)) return '';
  return cleaned;
}

function scoreWhisperModelFilename(filename) {
  const lower = String(filename || '').toLowerCase();
  const base = lower.replace(/\.(pt|bin)$/i, '').replace(/^ggml-/, '');
  const idx = PREFERRED_WHISPER_NAMES.indexOf(base);
  return idx >= 0 ? idx : PREFERRED_WHISPER_NAMES.length + 1;
}

function listMatchingFiles(dirPath, ext) {
  try {
    if (!dirPath || !fs.existsSync(dirPath)) return [];
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(ext))
      .map((entry) => path.join(dirPath, entry.name))
      .sort((a, b) => scoreWhisperModelFilename(path.basename(a)) - scoreWhisperModelFilename(path.basename(b)));
  } catch {
    return [];
  }
}

/**
 * Discovers locally cached Whisper models without ever triggering network downloads.
 */
function findCachedWhisperModels(homeDir = os.homedir()) {
  const cacheDir =
    process.env.LOWCON_WHISPER_CACHE_DIR && process.env.LOWCON_WHISPER_CACHE_DIR.trim()
      ? process.env.LOWCON_WHISPER_CACHE_DIR.trim()
      : path.join(homeDir, '.cache', 'whisper');

  const ptModels = listMatchingFiles(cacheDir, '.pt');
  const binSearchDirs = [
    cacheDir,
    path.join(homeDir, '.local', 'share', 'whisper'),
    path.join(homeDir, '.cache', 'whisper.cpp'),
  ];

  const binModels = [];
  const envBinModel = String(process.env.LOWCON_WHISPER_GGML_MODEL || '').trim();
  if (envBinModel && envBinModel.toLowerCase().endsWith('.bin') && fs.existsSync(envBinModel)) {
    binModels.push(envBinModel);
  }
  for (const dir of binSearchDirs) {
    for (const file of listMatchingFiles(dir, '.bin')) {
      if (!binModels.includes(file)) {
        binModels.push(file);
      }
    }
  }

  return { cacheDir, ptModels, binModels };
}

function findExecutableInPath(names) {
  const pathEnv = process.env.PATH || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const name of names) {
    if (path.isAbsolute(name) && fs.existsSync(name)) {
      return name;
    }
    for (const dir of dirs) {
      const candidate = path.join(dir, name);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // Ignore inaccessible PATH entry
      }
    }
  }
  return null;
}

function findWhisperCliBinary(homeDir = os.homedir()) {
  const envCli = String(process.env.LOWCON_WHISPER_CLI || '').trim();
  if (envCli && fs.existsSync(envCli)) {
    return envCli;
  }
  const names =
    process.platform === 'win32'
      ? [
          path.join(homeDir, '.local', 'bin', 'whisper-cli.exe'),
          path.join(homeDir, '.local', 'bin', 'whisper.exe'),
          'whisper-cli.exe',
          'whisper.exe',
        ]
      : [
          path.join(homeDir, '.local', 'bin', 'whisper-cli'),
          path.join(homeDir, '.local', 'bin', 'whisper'),
          'whisper-cli',
          'whisper',
        ];
  return findExecutableInPath(names);
}

function execFileAsync(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, options, (err, stdout, stderr) => {
      if (err) {
        const detail = String(stderr || err.message || err).trim();
        reject(new Error(detail || `Process ${file} failed`));
        return;
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

async function transcribeWithWhisperCli(wavPath, { binModelPath, cliPath, language, timeoutMs }) {
  const shortLang = language ? language.split('-')[0].toLowerCase() : '';
  const args = ['-m', binModelPath, '-f', wavPath, '-nt', '-np'];
  if (shortLang) {
    args.push('-l', shortLang);
  }
  const { stdout } = await execFileAsync(cliPath, args, {
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  });
  return {
    text: stdout.replace(/\s+/g, ' ').trim(),
    engine: 'whisper-cli',
  };
}

async function transcribeWithWhisperPython(wavPath, { ptModelPath, language, timeoutMs }) {
  const candidates = [];
  if (fs.existsSync(UNSLOTH_PYTHON_EXE)) {
    candidates.push(UNSLOTH_PYTHON_EXE);
  }
  const pathPython = findExecutableInPath(
    process.platform === 'win32' ? ['python.exe', 'python3.exe'] : ['python3', 'python'],
  );
  if (pathPython && !candidates.includes(pathPython)) {
    candidates.push(pathPython);
  }
  if (candidates.length === 0) {
    throw new Error('No local Python executable found for cached Whisper model.');
  }

  const pyScript = [
    'import os, sys, whisper',
    'os.environ["HF_HUB_OFFLINE"] = "1"',
    'os.environ["TRANSFORMERS_OFFLINE"] = "1"',
    'model_path = sys.argv[1]',
    'wav_path = sys.argv[2]',
    'lang = sys.argv[3].strip() or None',
    'model = whisper.load_model(model_path)',
    'kwargs = {"fp16": False}',
    'if lang:',
    '    kwargs["language"] = lang',
    'result = model.transcribe(wav_path, **kwargs)',
    'print((result.get("text") or "").strip())',
  ].join('\n');

  const shortLang = language ? language.split('-')[0].toLowerCase() : '';
  let lastErr = null;
  for (const pyBin of candidates) {
    try {
      const { stdout } = await execFileAsync(
        pyBin,
        ['-c', pyScript, ptModelPath, wavPath, shortLang],
        {
          timeout: timeoutMs,
          windowsHide: true,
          maxBuffer: 4 * 1024 * 1024,
          env: {
            ...process.env,
            PYTHONIOENCODING: 'utf-8',
            HF_HUB_OFFLINE: '1',
            TRANSFORMERS_OFFLINE: '1',
          },
        },
      );
      return {
        text: stdout.replace(/\s+/g, ' ').trim(),
        engine: 'whisper-python',
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Local Python Whisper transcription failed.');
}

function findCachedFasterWhisperModels(homeDir = os.homedir()) {
  const hfHome =
    process.env.HF_HOME && process.env.HF_HOME.trim()
      ? process.env.HF_HOME.trim()
      : path.join(homeDir, '.cache', 'huggingface');
  const hubDir = path.join(hfHome, 'hub');
  const results = [];
  try {
    if (!fs.existsSync(hubDir)) return results;
    const entries = fs.readdirSync(hubDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (!/^models--.*faster-whisper-/i.test(entry.name)) continue;
      const snapshotsDir = path.join(hubDir, entry.name, 'snapshots');
      if (!fs.existsSync(snapshotsDir)) continue;
      const snaps = fs.readdirSync(snapshotsDir, { withFileTypes: true }).filter((s) => s.isDirectory());
      for (const snap of snaps) {
        const snapPath = path.join(snapshotsDir, snap.name);
        if (fs.existsSync(path.join(snapPath, 'model.bin'))) {
          results.push(snapPath);
        }
      }
    }
  } catch {
    return [];
  }
  return results;
}

async function transcribeWithFasterWhisperPython(wavPath, { modelDir, language, timeoutMs }) {
  const candidates = [];
  if (fs.existsSync(UNSLOTH_PYTHON_EXE)) {
    candidates.push(UNSLOTH_PYTHON_EXE);
  }
  const pathPython = findExecutableInPath(
    process.platform === 'win32' ? ['python.exe', 'python3.exe'] : ['python3', 'python'],
  );
  if (pathPython && !candidates.includes(pathPython)) {
    candidates.push(pathPython);
  }
  if (candidates.length === 0) {
    throw new Error('No local Python executable found for cached faster-whisper model.');
  }

  const pyScript = [
    'import os, sys',
    'os.environ["HF_HUB_OFFLINE"] = "1"',
    'os.environ["TRANSFORMERS_OFFLINE"] = "1"',
    'from faster_whisper import WhisperModel',
    'model_dir = sys.argv[1]',
    'wav_path = sys.argv[2]',
    'lang = sys.argv[3].strip() or None',
    'model = WhisperModel(model_dir, device="cpu", compute_type="int8", local_files_only=True)',
    'kwargs = {"vad_filter": True}',
    'if lang:',
    '    kwargs["language"] = lang',
    'segments, _ = model.transcribe(wav_path, **kwargs)',
    'text = " ".join((seg.text or "").strip() for seg in segments if (seg.text or "").strip())',
    'print(text.strip())',
  ].join('\n');

  const shortLang = language ? language.split('-')[0].toLowerCase() : '';
  let lastErr = null;
  for (const pyBin of candidates) {
    try {
      const { stdout } = await execFileAsync(
        pyBin,
        ['-c', pyScript, modelDir, wavPath, shortLang],
        {
          timeout: timeoutMs,
          windowsHide: true,
          maxBuffer: 4 * 1024 * 1024,
          env: {
            ...process.env,
            PYTHONIOENCODING: 'utf-8',
            HF_HUB_OFFLINE: '1',
            TRANSFORMERS_OFFLINE: '1',
          },
        },
      );
      return {
        text: stdout.replace(/\s+/g, ' ').trim(),
        engine: 'faster-whisper',
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Local faster-whisper transcription failed.');
}

function buildWindowsSpeechPsScript() {
  return [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Speech',
    '$wavPath = $env:LOWCON_VOICE_WAV',
    '$lang = $env:LOWCON_VOICE_LANG',
    '$installed = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()',
    'if (-not $installed -or $installed.Count -eq 0) {',
    "  throw 'No offline Windows Speech Recognition recognizer is installed.'",
    '}',
    '$chosen = $null',
    'if ($lang) {',
    '  $chosen = $installed | Where-Object { $_.Culture.Name -ieq $lang } | Select-Object -First 1',
    '  if (-not $chosen) {',
    "    $prefix = ($lang -split '-')[0]",
    '    $chosen = $installed | Where-Object { $_.Culture.TwoLetterISOLanguageName -ieq $prefix } | Select-Object -First 1',
    '  }',
    '}',
    'if (-not $chosen) { $chosen = $installed | Select-Object -First 1 }',
    '$engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($chosen.Culture)',
    '$recId = "LowConSpeechRec_" + [guid]::NewGuid().ToString("N")',
    '$doneId = "LowConSpeechDone_" + [guid]::NewGuid().ToString("N")',
    'try {',
    '  $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))',
    '  $engine.InitialSilenceTimeout = [TimeSpan]::Zero',
    '  $engine.BabbleTimeout = [TimeSpan]::Zero',
    '  $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(450)',
    '  $engine.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(600)',
    '  $engine.SetInputToWaveFile($wavPath)',
    '  $parts = New-Object System.Collections.Generic.List[string]',
    '  $null = Register-ObjectEvent -InputObject $engine -EventName SpeechRecognized -SourceIdentifier $recId',
    '  $null = Register-ObjectEvent -InputObject $engine -EventName RecognizeCompleted -SourceIdentifier $doneId',
    '  $engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)',
    '  $deadline = (Get-Date).AddSeconds(60)',
    '  while ((Get-Date) -lt $deadline) {',
    '    $ev = Wait-Event -Timeout 1',
    '    if ($null -eq $ev) { continue }',
    '    try {',
    '      if ($ev.SourceIdentifier -eq $recId) {',
    '        $res = $ev.SourceEventArgs.Result',
    '        if ($null -ne $res -and $res.Text) { [void]$parts.Add($res.Text) }',
    '      } elseif ($ev.SourceIdentifier -eq $doneId) {',
    '        break',
    '      }',
    '    } finally {',
    '      Remove-Event -EventIdentifier $ev.EventIdentifier -ErrorAction SilentlyContinue',
    '    }',
    '  }',
    '  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    "  Write-Output ($parts -join ' ')",
    '} finally {',
    '  try { $engine.RecognizeAsyncCancel() } catch {}',
    '  Unregister-Event -SourceIdentifier $recId -ErrorAction SilentlyContinue',
    '  Unregister-Event -SourceIdentifier $doneId -ErrorAction SilentlyContinue',
    '  Get-Event -SourceIdentifier $recId -ErrorAction SilentlyContinue | Remove-Event -ErrorAction SilentlyContinue',
    '  Get-Event -SourceIdentifier $doneId -ErrorAction SilentlyContinue | Remove-Event -ErrorAction SilentlyContinue',
    '  try { $engine.SetInputToNull() } catch {}',
    '  $engine.Dispose()',
    '}',
  ].join('\n');
}

async function transcribeWithWindowsSpeech(wavPath, { language, timeoutMs }) {
  if (process.platform !== 'win32') {
    throw new Error('Windows Speech Recognition fallback is only available on Windows.');
  }
  const encodedCommand = Buffer.from(buildWindowsSpeechPsScript(), 'utf16le').toString('base64');
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedCommand],
    {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
      env: {
        ...process.env,
        LOWCON_VOICE_WAV: wavPath,
        LOWCON_VOICE_LANG: language || '',
      },
    },
  );
  return {
    text: stdout.replace(/\s+/g, ' ').trim(),
    engine: 'windows-speech',
  };
}

function getVoiceEngineStatus(homeDir = os.homedir()) {
  const { ptModels, binModels } = findCachedWhisperModels(homeDir);
  const fasterWhisperModels = findCachedFasterWhisperModels(homeDir);
  const cliPath = findWhisperCliBinary(homeDir);
  const engines = [];
  if (cliPath && binModels.length > 0) engines.push('whisper-cli');
  if (fasterWhisperModels.length > 0) engines.push('faster-whisper');
  if (ptModels.length > 0) engines.push('whisper-python');
  if (process.platform === 'win32') engines.push('windows-speech');
  return {
    available: engines.length > 0,
    engines,
    preferredEngine: engines[0] || null,
    platform: process.platform,
  };
}

/**
 * Transcribes a PCM WAV Buffer 100% offline:
 * 1. Cached local whisper-cli.exe / whisper.exe + local .bin model (never downloads)
 * 2. Cached local faster-whisper snapshot in ~/.cache/huggingface/hub (strictly offline)
 * 3. Local Python whisper ONLY when a cached ~/.cache/whisper/*.pt model already exists
 * 4. Zero-install Windows offline System.Speech.Recognition.SpeechRecognitionEngine
 */
async function transcribeWavBuffer(wavBuffer, options = {}) {
  if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length === 0) {
    return { ok: false, error: 'Empty audio payload.' };
  }
  if (wavBuffer.length > MAX_VOICE_WAV_BYTES) {
    return { ok: false, error: 'Audio recording exceeds the 20MB limit.' };
  }
  if (!isValidWavBuffer(wavBuffer)) {
    return { ok: false, error: 'Invalid audio format: expected a RIFF/WAVE PCM file.' };
  }

  const language = normalizeLanguageCode(options.language);
  const timeoutMs =
    typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_TRANSCRIBE_TIMEOUT_MS;
  const homeDir = options.homeDir || os.homedir();

  const tempWavPath = path.join(
    os.tmpdir(),
    `lowcon-voice-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`,
  );

  try {
    fs.writeFileSync(tempWavPath, wavBuffer);

    const { ptModels, binModels } = findCachedWhisperModels(homeDir);
    const fasterWhisperModels = findCachedFasterWhisperModels(homeDir);
    const cliPath = findWhisperCliBinary(homeDir);
    const errors = [];

    if (cliPath && binModels.length > 0) {
      try {
        const res = await transcribeWithWhisperCli(tempWavPath, {
          binModelPath: binModels[0],
          cliPath,
          language,
          timeoutMs,
        });
        return { ok: true, text: res.text, engine: res.engine };
      } catch (err) {
        errors.push(`whisper-cli: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (fasterWhisperModels.length > 0) {
      try {
        const res = await transcribeWithFasterWhisperPython(tempWavPath, {
          modelDir: fasterWhisperModels[0],
          language,
          timeoutMs,
        });
        return { ok: true, text: res.text, engine: res.engine };
      } catch (err) {
        errors.push(`faster-whisper: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (ptModels.length > 0) {
      try {
        const res = await transcribeWithWhisperPython(tempWavPath, {
          ptModelPath: ptModels[0],
          language,
          timeoutMs,
        });
        return { ok: true, text: res.text, engine: res.engine };
      } catch (err) {
        errors.push(`whisper-python: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (process.platform === 'win32') {
      try {
        const res = await transcribeWithWindowsSpeech(tempWavPath, {
          language,
          timeoutMs,
        });
        return { ok: true, text: res.text, engine: res.engine };
      } catch (err) {
        errors.push(`windows-speech: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const detail = errors.length > 0 ? ` (${errors.join('; ')})` : '';
    return {
      ok: false,
      error: `Offline speech transcription unavailable${detail}. Cache a local Whisper model in ~/.cache/whisper or use Windows Speech Recognition.`,
    };
  } finally {
    try {
      if (fs.existsSync(tempWavPath)) {
        fs.unlinkSync(tempWavPath);
      }
    } catch {
      // Best-effort temp cleanup
    }
  }
}

module.exports = {
  MAX_VOICE_WAV_BYTES,
  UNSLOTH_PYTHON_EXE,
  isValidWavBuffer,
  normalizeLanguageCode,
  findCachedWhisperModels,
  findCachedFasterWhisperModels,
  findWhisperCliBinary,
  buildWindowsSpeechPsScript,
  getVoiceEngineStatus,
  transcribeWavBuffer,
};
