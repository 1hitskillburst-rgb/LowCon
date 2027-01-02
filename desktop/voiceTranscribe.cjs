const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

const MAX_VOICE_WAV_BYTES = 20 * 1024 * 1024; // 20 MB cap
const DEFAULT_TRANSCRIBE_TIMEOUT_MS = 90_000;
const MAX_CUSTOM_PATH_LENGTH = 1024;

function getOptionalConfiguredPython() {
  const custom = String(process.env.LOWCON_WHISPER_PYTHON || '').trim();
  return custom && custom.length <= MAX_CUSTOM_PATH_LENGTH && fs.existsSync(custom)
    ? custom
    : null;
}

// Allowlist executable basenames so custom CLI paths can only invoke Whisper binaries.
const ALLOWED_WHISPER_CLI_BASENAME = /^(?:whisper(?:-cli)?|main)(?:\.exe)?$/i;

const PREFERRED_WHISPER_NAMES = [
  'large-v3-turbo-q5_0',
  'large-v3-turbo',
  'turbo',
  'small.en',
  'small',
  'base.en',
  'base',
  'medium.en',
  'medium',
  'tiny.en',
  'tiny',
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

function hasUnsafePathChars(rawPath) {
  if (typeof rawPath !== 'string') return true;
  if (rawPath.length > MAX_CUSTOM_PATH_LENGTH) return true;
  // Reject null bytes and ASCII control characters
  return /[\0\r\n\t\x01-\x1f\x7f]/.test(rawPath);
}

/**
 * Strictly validates a user-supplied whisper-cli binary path:
 * - Must be an existing regular file
 * - Basename must match an allowed Whisper binary name (`whisper-cli`, `whisper`, `main`, with optional `.exe`)
 * - Rejects null bytes / control characters / overly long paths
 */
function validateWhisperCliPath(rawPath) {
  if (rawPath === undefined || rawPath === null) {
    return { provided: false, valid: false, resolved: null, error: null };
  }
  if (typeof rawPath !== 'string') {
    return { provided: true, valid: false, resolved: null, error: 'Whisper CLI path must be a string.' };
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return { provided: false, valid: false, resolved: null, error: null };
  }
  if (hasUnsafePathChars(trimmed)) {
    return { provided: true, valid: false, resolved: null, error: 'Whisper CLI path contains invalid characters.' };
  }

  const resolved = path.resolve(trimmed);
  const baseName = path.basename(resolved);
  if (!ALLOWED_WHISPER_CLI_BASENAME.test(baseName)) {
    return {
      provided: true,
      valid: false,
      resolved: null,
      error: 'Custom binary must be named whisper-cli, whisper, or main (.exe on Windows).',
    };
  }

  try {
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      return {
        provided: true,
        valid: false,
        resolved: null,
        error: `Whisper CLI binary not found at ${resolved}.`,
      };
    }
  } catch {
    return {
      provided: true,
      valid: false,
      resolved: null,
      error: `Unable to access Whisper CLI binary at ${resolved}.`,
    };
  }

  return { provided: true, valid: true, resolved, error: null };
}

/**
 * Strictly validates a user-supplied Whisper model path:
 * - Existing `.bin` (whisper.cpp GGML) file
 * - Existing `.pt` (OpenAI Whisper PyTorch) file
 * - Existing directory containing `model.bin` (faster-whisper CTranslate2 snapshot)
 */
function validateWhisperModelPath(rawPath) {
  if (rawPath === undefined || rawPath === null) {
    return { provided: false, valid: false, resolved: null, engine: null, sizeBytes: 0, error: null };
  }
  if (typeof rawPath !== 'string') {
    return {
      provided: true,
      valid: false,
      resolved: null,
      engine: null,
      sizeBytes: 0,
      error: 'Whisper model path must be a string.',
    };
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return { provided: false, valid: false, resolved: null, engine: null, sizeBytes: 0, error: null };
  }
  if (hasUnsafePathChars(trimmed)) {
    return {
      provided: true,
      valid: false,
      resolved: null,
      engine: null,
      sizeBytes: 0,
      error: 'Whisper model path contains invalid characters.',
    };
  }

  const resolved = path.resolve(trimmed);
  try {
    if (!fs.existsSync(resolved)) {
      return {
        provided: true,
        valid: false,
        resolved: null,
        engine: null,
        sizeBytes: 0,
        error: `Whisper model not found at ${resolved}.`,
      };
    }
    const stat = fs.statSync(resolved);
    if (stat.isFile()) {
      const lower = resolved.toLowerCase();
      if (lower.endsWith('.bin')) {
        return {
          provided: true,
          valid: true,
          resolved,
          engine: 'whisper-cli',
          sizeBytes: stat.size,
          error: null,
        };
      }
      if (lower.endsWith('.pt')) {
        return {
          provided: true,
          valid: true,
          resolved,
          engine: 'whisper-python',
          sizeBytes: stat.size,
          error: null,
        };
      }
      return {
        provided: true,
        valid: false,
        resolved: null,
        engine: null,
        sizeBytes: 0,
        error: 'Custom Whisper model file must end in .bin (whisper.cpp) or .pt (Python Whisper).',
      };
    }
    if (stat.isDirectory()) {
      const modelBin = path.join(resolved, 'model.bin');
      if (fs.existsSync(modelBin) && fs.statSync(modelBin).isFile()) {
        return {
          provided: true,
          valid: true,
          resolved,
          engine: 'faster-whisper',
          sizeBytes: fs.statSync(modelBin).size,
          error: null,
        };
      }
      return {
        provided: true,
        valid: false,
        resolved: null,
        engine: null,
        sizeBytes: 0,
        error: 'Custom folder must contain a faster-whisper model.bin file.',
      };
    }
  } catch {
    return {
      provided: true,
      valid: false,
      resolved: null,
      engine: null,
      sizeBytes: 0,
      error: `Unable to read Whisper model at ${resolved}.`,
    };
  }

  return {
    provided: true,
    valid: false,
    resolved: null,
    engine: null,
    sizeBytes: 0,
    error: 'Whisper model path must be an existing .bin/.pt file or faster-whisper folder.',
  };
}

function safeFileSize(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}

function formatWhisperModelLabel(filePath, engine) {
  if (engine === 'faster-whisper') {
    const parts = filePath.split(path.sep);
    const repoPart = parts.find((p) => /^models--.*faster-whisper-/i.test(p));
    if (repoPart) {
      const m = repoPart.match(/faster-whisper-(.+)$/i);
      if (m && m[1]) return `${m[1]} (faster-whisper)`;
    }
    return `${path.basename(filePath)} (faster-whisper)`;
  }
  const base = path.basename(filePath).replace(/\.(bin|pt)$/i, '').replace(/^ggml-/i, '');
  const suffix = engine === 'whisper-cli' ? 'GGML' : 'PyTorch';
  return `${base || path.basename(filePath)} (${suffix})`;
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
      try {
        if (fs.statSync(name).isFile()) return name;
      } catch {
        // Ignore inaccessible path
      }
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
  if (envCli) {
    const checked = validateWhisperCliPath(envCli);
    if (checked.valid) return checked.resolved;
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

let activePartialController = null;
let activePartialPromise = null;

function execFileAsync(file, args, options) {
  return new Promise((resolve, reject) => {
    if (options && options.signal && options.signal.aborted) {
      const abortErr = new Error('Transcription aborted.');
      abortErr.name = 'AbortError';
      reject(abortErr);
      return;
    }
    execFile(file, args, options, (err, stdout, stderr) => {
      if (err) {
        if (err.name === 'AbortError' || (options && options.signal && options.signal.aborted)) {
          const abortErr = new Error('Transcription aborted.');
          abortErr.name = 'AbortError';
          reject(abortErr);
          return;
        }
        const detail = String(stderr || err.message || err).trim();
        reject(new Error(detail || `Process ${file} failed`));
        return;
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function getDefaultWhisperThreads() {
  try {
    const cpuCount = (os.cpus() || []).length || 4;
    return Math.min(8, Math.max(4, Math.floor(cpuCount / 2)));
  } catch {
    return 4;
  }
}

function buildWhisperCliArgs({ binModelPath, wavPath, language, fast = true }) {
  const shortLang = language ? language.split('-')[0].toLowerCase() : '';
  const args = ['-m', binModelPath, '-f', wavPath, '-nt', '-np'];
  if (fast) {
    // Greedy single-beam decoding without temperature fallback cuts latency ~40% on whisper-cli
    // while keeping strong accuracy on turbo/small models.
    args.push('-bo', '1', '-bs', '1', '-nf', '-sns', '-t', String(getDefaultWhisperThreads()));
  }
  if (shortLang) {
    args.push('-l', shortLang);
  }
  return args;
}

async function transcribeWithWhisperCli(wavPath, { binModelPath, cliPath, language, timeoutMs, signal }) {
  const args = buildWhisperCliArgs({ binModelPath, wavPath, language, fast: true });
  const { stdout } = await execFileAsync(cliPath, args, {
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
    ...(signal ? { signal } : {}),
  });
  return {
    text: stdout.replace(/\s+/g, ' ').trim(),
    engine: 'whisper-cli',
  };
}

async function transcribeWithWhisperPython(wavPath, { ptModelPath, language, timeoutMs }) {
  const candidates = [];
  const configuredPython = getOptionalConfiguredPython();
  if (configuredPython) {
    candidates.push(configuredPython);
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
  const configuredPython = getOptionalConfiguredPython();
  if (configuredPython) {
    candidates.push(configuredPython);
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

function resolveVoiceDiscovery(optionsOrHomeDir = {}) {
  const opts =
    typeof optionsOrHomeDir === 'string'
      ? { homeDir: optionsOrHomeDir }
      : optionsOrHomeDir && typeof optionsOrHomeDir === 'object'
        ? optionsOrHomeDir
        : {};
  const homeDir = opts.homeDir || os.homedir();
  const { cacheDir, ptModels, binModels } = findCachedWhisperModels(homeDir);
  const fasterWhisperModels = findCachedFasterWhisperModels(homeDir);

  const customCli = validateWhisperCliPath(opts.whisperCliPath);
  const detectedCli = findWhisperCliBinary(homeDir);
  const cliPath = customCli.provided ? (customCli.valid ? customCli.resolved : null) : detectedCli;
  const cliValid = Boolean(cliPath);
  const cliError = customCli.provided && !customCli.valid ? customCli.error : null;

  const customModel = validateWhisperModelPath(opts.whisperModelPath);
  const modelError = customModel.provided && !customModel.valid ? customModel.error : null;

  const models = [];
  const seenPaths = new Set();

  const pushModel = (filePath, engine, sizeBytes, isCustom = false) => {
    const normalized = path.resolve(filePath);
    if (seenPaths.has(normalized)) return;
    seenPaths.add(normalized);
    const ready = engine !== 'whisper-cli' || Boolean(cliPath);
    models.push({
      id: normalized,
      label: formatWhisperModelLabel(normalized, engine),
      engine,
      path: normalized,
      sizeBytes,
      ready,
      ...(isCustom ? { custom: true } : {}),
    });
  };

  if (customModel.provided && customModel.valid && customModel.resolved && customModel.engine) {
    pushModel(customModel.resolved, customModel.engine, customModel.sizeBytes, true);
  }
  for (const binFile of binModels) {
    pushModel(binFile, 'whisper-cli', safeFileSize(binFile));
  }
  for (const snapDir of fasterWhisperModels) {
    pushModel(snapDir, 'faster-whisper', safeFileSize(path.join(snapDir, 'model.bin')));
  }
  for (const ptFile of ptModels) {
    pushModel(ptFile, 'whisper-python', safeFileSize(ptFile));
  }

  const readyModels = models.filter((m) => m.ready);
  const engines = [];
  if (readyModels.some((m) => m.engine === 'whisper-cli')) engines.push('whisper-cli');
  if (readyModels.some((m) => m.engine === 'faster-whisper')) engines.push('faster-whisper');
  if (readyModels.some((m) => m.engine === 'whisper-python')) engines.push('whisper-python');
  if (process.platform === 'win32') engines.push('windows-speech');

  const requestedModelId =
    typeof opts.selectedLocalModel === 'string' ? opts.selectedLocalModel.trim() : '';
  const selectedModel =
    (requestedModelId &&
      readyModels.find((m) => m.id === requestedModelId || m.path === requestedModelId)) ||
    readyModels[0] ||
    null;

  return {
    homeDir,
    cacheDir,
    cliPath,
    cliValid,
    cliError,
    modelError,
    customCli,
    customModel,
    models,
    readyModels,
    selectedModel,
    engines,
  };
}

function getVoiceEngineStatus(optionsOrHomeDir = {}) {
  const discovery = resolveVoiceDiscovery(optionsOrHomeDir);
  const hasWhisper = discovery.readyModels.length > 0;
  return {
    available: discovery.engines.length > 0,
    hasWhisper,
    engines: discovery.engines,
    preferredEngine: discovery.engines[0] || null,
    selectedModelId: discovery.selectedModel ? discovery.selectedModel.id : null,
    selectedModelLabel: discovery.selectedModel ? discovery.selectedModel.label : null,
    cliPath: discovery.cliPath,
    cliValid: discovery.cliValid,
    cliError: discovery.cliError,
    modelError: discovery.modelError,
    models: discovery.models,
    cacheDir: discovery.cacheDir,
    platform: process.platform,
  };
}

/**
 * Transcribes a PCM WAV Buffer 100% offline:
 * 1. User-selected or custom Whisper model (whisper-cli / faster-whisper / whisper-python)
 * 2. Cached local whisper-cli + .bin model (never downloads)
 * 3. Cached local faster-whisper snapshot in ~/.cache/huggingface/hub (strictly offline)
 * 4. Local Python whisper ONLY when a cached ~/.cache/whisper/*.pt model already exists
 * 5. Zero-install Windows offline System.Speech.Recognition.SpeechRecognitionEngine (skipped if whisperOnly=true)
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
  const whisperOnly = options.whisperOnly === true;
  const isPartial = options.partial === true;
  const externalSignal = options.signal || null;

  if (externalSignal && externalSignal.aborted) {
    return { ok: false, aborted: true, error: 'Transcription aborted.' };
  }

  // Cancel any in-flight partial poll so stale whisper-cli processes never pile up
  // or fight a final Stop/Send transcription on the GPU.
  if (activePartialController) {
    const prevPartial = activePartialController;
    const prevPromise = activePartialPromise;
    activePartialController = null;
    activePartialPromise = null;
    try {
      prevPartial.abort();
    } catch {
      // Ignore abort errors
    }
    if (!isPartial && prevPromise) {
      await Promise.race([
        prevPromise.catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 400)),
      ]);
    }
  }

  if (externalSignal && externalSignal.aborted) {
    return { ok: false, aborted: true, error: 'Transcription aborted.' };
  }

  const runController = new AbortController();
  const onExternalAbort = () => runController.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const discovery = resolveVoiceDiscovery({
    homeDir: options.homeDir,
    whisperCliPath: options.whisperCliPath,
    whisperModelPath: options.whisperModelPath,
    selectedLocalModel: options.selectedLocalModel,
  });

  if (discovery.cliError) {
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    return { ok: false, error: discovery.cliError };
  }
  if (discovery.modelError) {
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    return { ok: false, error: discovery.modelError };
  }

  const tempWavPath = path.join(
    os.tmpdir(),
    `lowcon-voice-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`,
  );

  const runWork = async () => {
    try {
      fs.writeFileSync(tempWavPath, wavBuffer);

      // Order candidate Whisper models so the user's selected/custom model runs first
      const orderedModels = [];
      if (discovery.selectedModel) {
        orderedModels.push(discovery.selectedModel);
      }
      for (const model of discovery.readyModels) {
        if (!orderedModels.some((m) => m.id === model.id)) {
          orderedModels.push(model);
        }
      }

      const errors = [];

      for (const model of orderedModels) {
        if (runController.signal.aborted) {
          return { ok: false, aborted: true, error: 'Transcription aborted.' };
        }
        try {
          if (model.engine === 'whisper-cli' && discovery.cliPath) {
            const res = await transcribeWithWhisperCli(tempWavPath, {
              binModelPath: model.path,
              cliPath: discovery.cliPath,
              language,
              timeoutMs,
              signal: runController.signal,
            });
            return { ok: true, text: res.text, engine: res.engine, modelLabel: model.label };
          }
          if (model.engine === 'faster-whisper') {
            const res = await transcribeWithFasterWhisperPython(tempWavPath, {
              modelDir: model.path,
              language,
              timeoutMs,
            });
            return { ok: true, text: res.text, engine: res.engine, modelLabel: model.label };
          }
          if (model.engine === 'whisper-python') {
            const res = await transcribeWithWhisperPython(tempWavPath, {
              ptModelPath: model.path,
              language,
              timeoutMs,
            });
            return { ok: true, text: res.text, engine: res.engine, modelLabel: model.label };
          }
        } catch (err) {
          if (runController.signal.aborted || (err && err.name === 'AbortError')) {
            return { ok: false, aborted: true, error: 'Transcription aborted.' };
          }
          errors.push(`${model.engine}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      if (runController.signal.aborted) {
        return { ok: false, aborted: true, error: 'Transcription aborted.' };
      }

      if (!whisperOnly && process.platform === 'win32') {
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
      if (whisperOnly) {
        return {
          ok: false,
          error: `No local Whisper model is ready${detail}. Open Settings → Inference → Voice Dictation to point to whisper-cli and a .bin model (e.g., ggml-base.en.bin).`,
        };
      }
      return {
        ok: false,
        error: `Offline speech transcription unavailable${detail}. Cache a local Whisper model in ~/.cache/whisper or use Windows Speech Recognition.`,
      };
    } finally {
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
      if (activePartialController === runController) {
        activePartialController = null;
        activePartialPromise = null;
      }
      try {
        if (fs.existsSync(tempWavPath)) {
          fs.unlinkSync(tempWavPath);
        }
      } catch {
        // Best-effort temp cleanup
      }
    }
  };

  const workPromise = runWork();
  if (isPartial) {
    activePartialController = runController;
    activePartialPromise = workPromise;
  }
  return workPromise;
}

module.exports = {
  MAX_VOICE_WAV_BYTES,
  ALLOWED_WHISPER_CLI_BASENAME,
  isValidWavBuffer,
  normalizeLanguageCode,
  validateWhisperCliPath,
  validateWhisperModelPath,
  formatWhisperModelLabel,
  findCachedWhisperModels,
  findCachedFasterWhisperModels,
  findWhisperCliBinary,
  buildWhisperCliArgs,
  buildWindowsSpeechPsScript,
  getDefaultWhisperThreads,
  getVoiceEngineStatus,
  transcribeWavBuffer,
};
