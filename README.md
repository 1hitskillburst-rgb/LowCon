# LowCon

**A calm, private workbench for local AI models with small context windows.**

Small and medium local models (2K–128K configurable context) silently lose track of your rules and earlier decisions when chat histories grow. **LowCon** fixes that by showing you *exactly* what fits in every prompt—reserving space for the reply first, keeping pinned project rules locked in on every turn, and letting you inspect the exact prompt before and after every message.

Everything stays on your device. LowCon runs in your browser or as a standalone desktop app (macOS, Windows, and Linux), works 100% offline with zero cloud APIs or telemetry, and connects strictly over local loopback (`127.0.0.1` / `localhost` / `::1`) to **LM Studio**, **Ollama**, **llama.cpp**, **KoboldCpp**, **Jan**, or LowCon's managed local GGUF runner.

---

## Key Features

- **Visual Context Budget (No Silent Clipping)** — Reserves reply space and safety margin up front. Watch every token bucket update live (`Core instructions`, `Pinned rules`, `Retrieved memory`, `Recent turns`, `Chat template`, `Free`, `Reply space`, and `Safety margin`), configure working context caps from 2K up to 128K tokens, and toggle the inline per-reply context bar in Settings.
- **Chat Mode, Scoped Coding Agent Mode & Swarm** — Built-in tool runtime supporting math/stats/unit/base calculations (`calculate`), persistent local memory notes, workspace file artifacts, scoped directory explorer & coding tools (`list_files`, `find_files`, `file_outline`, `read_file_lines`, `read_files_batch`, `search_in_files`, `create_directory`, `write_project_file`, `edit_project_file`, `copy_project_file`, `move_project_file`, `delete_project_file`, `delete_directory`, `git_status`, `git_diff`, `git_log`, `inspect_media`, `run_check`, `revert_project_changes`), sequential local Swarm delegation with a split-pane inspector, loopback MCP servers, and configurable approval tiers (`Ask`, `Default`, `Auto`, `Turbo`).
- **Live Localhost WebApp Preview** — Agents (or the **Localhost** button on HTML previews) can launch static or backend web apps on `127.0.0.1` right in a dedicated full-height Chrome-style sidebar with smooth curved tabs, a pill omnibox showing the full `host:port/path`, Back/Forward/Reload navigation, server logs, hide-vs-close lifecycle, and automatic server cleanup on close/exit.
- **Offline Voice Dictation** — Live mic dictation with a scrolling waveform timeline using local `whisper-cli` / Whisper models (with strict path allowlists), Windows `System.Speech` offline fallback, or browser Web Speech API when available.
- **Built-in LowCon GGUF Runner & Model Management** — Scan local `.gguf` folders (v1–v3 header inspection with architecture, quantization, native context, and chat template), auto-load via `llama-server`, hide embedding/reranker utility models, pin favorites, customize display names/icons, and configure per-model effort overrides.
- **Session Productivity & Backups** — Search sessions by title or message content, pin important conversations to the top, rename inline, edit & resend past user messages, branch/fork from any turn, use the **Command Palette** (`Ctrl/Cmd+K`) and shortcuts (`Ctrl/Cmd+N` new session, `Ctrl/Cmd+,` settings, `Ctrl/Cmd+B` left sidebar), export individual chats as `.md`, or **Export / Import full workspace JSON backups** (merge or replace).
- **Rich Offline Themes, Typography & LaTeX** — Presets including **White**, **Gray**, **Black**, **Codex**, **Claude Code**, **GitHub Dark**, **Tokyo Night**, **Catppuccin Mocha**, **Dracula**, **Nord**, and custom palettes; bundled offline fonts (`Inter`, `Comfortaa`, `Cormorant Garamond`, `Plus Jakarta Sans`, `DM Sans`, `Lora`, `Merriweather`, `JetBrains Mono`); adjustable chat width and compact floating sidebar; inline/display KaTeX math; image paste/drag-and-drop with click-to-zoom lightbox.
- **Encrypted Vault, Multi-Account & IndexedDB Overflow** — Seal workspaces with AES-256-GCM + PBKDF2-SHA256, isolate personal vs test/secondary accounts, mirror workspaces into IndexedDB (transparently handling payloads larger than `localStorage`'s 5–10 MB limit), and sync atomically across web & desktop builds with rolling backups.
- **Strict Local-Only Privacy Boundary** — Zero cloud endpoints, zero CDN requests, zero telemetry. Default loopback-only binding (`127.0.0.1`), origin validation and `X-Content-Type-Options: nosniff` across API routes, hardened Electron sandbox (`contextIsolation`, `sandbox`, non-loopback `webRequest` blocking), and redacted diagnostic logs.

---

## Quick Start (Web App)

### Prerequisites
- **Node.js 22+** (`node -v`)

### Run Locally
```bash
npm install
npm run dev
```
Open **http://127.0.0.1:3000** in your browser.

### Production Web Build
```bash
npm run build
npm start
```
LowCon serves the compiled app and local LLM proxy on `http://127.0.0.1:3000` (override with `PORT` or `HOST` in your environment—see `.env.example`).

---

## Desktop App (macOS, Windows & Linux)

LowCon ships with a hardened Electron desktop shell that starts an isolated local loopback server on an ephemeral `127.0.0.1` port and loads the compiled app in a native window.

### Run Desktop Mode During Development
1. Start the dev server in one terminal:
   ```bash
   npm run dev
   ```
2. Launch the desktop window in a second terminal:
   ```bash
   npm run desktop:dev
   ```

### Build a Standalone Desktop Executable
```bash
# Build installers / executables for your current OS into release/
npm run desktop:build
```
Outputs are written to `release/`:
- **macOS**: `.dmg` disk image & `.zip` app bundle
- **Windows**: NSIS installer (`.exe`) & portable `.exe`
- **Linux**: `.AppImage` & `.tar.gz`

To build an unpacked desktop binary quickly without generating an installer archive:
```bash
npm run desktop:pack
```
The runnable binary is placed inside `release/<platform>-unpacked/`.

---

## Connecting to LM Studio (or Local Loopback Runner)

1. Open **LM Studio** (with its **Local Server** running on `http://127.0.0.1:1234/v1`) or another local loopback runner on `127.0.0.1`.
2. In LowCon, go to **Servers** (or **Settings → Inference**).
3. Click **Test Connection & Fetch Models**.
4. Pick your loaded model from **Chat** or **Agent** (and pin, rename, or customize effort levels as desired).

> LowCon sends structured OpenAI `messages[]` arrays so your local server never double-wraps chat templates, while enforcing your configured `Output Reply Reserve` as `max_tokens`.

---

## Verification & CI

```bash
npm run build   # TypeScript type-check + Vite production bundle
npm run lint    # ESLint (0 errors, 0 warnings)
npm test        # Node test runner (300+ unit & HTTP integration tests)
```

GitHub Actions (`.github/workflows/ci.yml`) runs `npm run build`, `npm run lint`, and `npm test` on both `ubuntu-latest` and `windows-latest` with Node 22.

---

## Project Structure

```text
lowcon/
├── server.ts                  # Unified Express entry point (dev Vite middleware + prod dist/ static)
├── server/
│   ├── localLlmProxy.ts       # Strict loopback-only proxy for /api/local-llm/*, /api/local-gguf/*, /mcp
│   └── projectToolsRouter.ts  # Scoped local directory, git, check, and webapp preview routes
├── desktop/
│   ├── main.cjs               # Hardened Electron window & lifecycle manager
│   ├── preload.cjs            # Minimal read-only desktop bridge
│   ├── server.cjs             # Zero-dependency 127.0.0.1 loopback server for packaged binaries
│   ├── projectTools.cjs       # Sandboxed file/git/check execution & localhost webapp server manager
│   ├── localGgufRunner.cjs    # Managed local llama-server GGUF runner
│   ├── ggufScanner.cjs        # Local GGUF model discovery & header scanner
│   ├── voiceTranscribe.cjs    # Offline Whisper CLI / Windows System.Speech transcription
│   ├── workspaceSync.cjs      # Atomic multi-account disk sync with overwrite guard & backups
│   ├── lmStudioContext.cjs    # Local context sizing & stall recovery helpers
│   └── electron-builder.json  # Cross-platform desktop packaging config (.dmg, .exe, .AppImage)
├── src/
│   ├── main.tsx               # React entry point & offline @fontsource bundles
│   ├── App.tsx                # Application shell, state persistence, shortcuts & inference lifecycle
│   ├── core/                  # Pure domain logic (context packer, agent tools, IndexedDB, vault, swarm, themes)
│   └── components/
│       ├── layout/            # Sidebar navigation, resize handles, ErrorBoundary
│       ├── chat/              # Chat transcript, composer, Chrome-tab webapp preview, artifacts & context viz
│       ├── agent/             # Scoped project directory explorer
│       ├── views/             # Servers, Memory, Profile, & Settings views
│       └── modals/            # Command Palette, Prompt Inspector, Diff Review, Sources & Vault Lock
├── tests/                     # Unit & HTTP integration tests (Node test runner via tsx)
└── public/
    └── icon.svg               # LowCon vector icon
```

---

## License

MIT
