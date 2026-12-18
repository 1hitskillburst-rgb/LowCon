# LowCon

**A calm, private workbench for local AI models with small context windows.**

Small and medium local models (2K–128K configurable context) silently lose track of your rules and earlier decisions when chat histories grow. **LowCon** fixes that by showing you *exactly* what fits in every prompt—reserving space for the reply first, keeping pinned project rules locked in on every turn, and letting you inspect the exact prompt before and after every message.

Everything stays on your device. LowCon runs in your browser or as a standalone desktop app (macOS, Windows, and Linux), works 100% offline with zero cloud APIs or telemetry, and connects strictly over local loopback (`127.0.0.1` / `localhost` / `::1`) to **LM Studio** or compatible local model servers.

---

## Key Features

- **Visual Context Budget (No Silent Clipping)** — Reserves your reply space and safety margin up front. Watch every token bucket update live (`Core instructions`, `Pinned rules`, `Retrieved memory`, `Recent turns`, `Chat template`, `Free`, `Reply space`, and `Safety margin`), configure working context caps from 2K up to 128K tokens, and toggle the inline per-reply context bar on or off in Settings.
- **Chat Mode & Scoped Coding Agent Mode** — Built-in tool runtime supporting math/stats/unit/base calculations (`calculate`), persistent local memory notes (`save_memory_note`, `search_memory`, `update_memory_note`, `delete_memory_note`), workspace file artifacts (`create_file`, `edit_file`, `save_workspace_file`, `list_workspace_files`, `delete_file`), scoped directory explorer & coding tools (`list_files`, `find_files`, `file_outline`, `read_file_lines`, `read_files_batch`, `search_in_files`, `create_directory`, `write_project_file`, `edit_project_file`, `copy_project_file`, `move_project_file`, `delete_project_file`, `delete_directory`, `git_status`, `git_diff`, `git_log`, `inspect_media`, `run_check`, `revert_project_changes`), plus local loopback MCP servers and configurable approval tiers (`Ask`, `Default`, `Auto`, `Turbo`).
- **Model Selector Management & Embedding Filtering** — Automatically hides non-chat embedding/reranker utility models (`text-embedding-*`, `nomic-embed*`, etc.), lets you hide or restore individual models, pin favorite models to the top, sort by **Default Order**, **Best Fit**, **Provider**, **Size**, or **Name**, and edit/shorten display names and icons cleanly.
- **Image Uploads & Clipboard Paste** — Attach, drag-and-drop, or paste (`Ctrl+V`) local PNG/JPEG/WebP/GIF images right in the chat composer (auto-resized offline on-device) with thumbnail previews and click-to-zoom lightbox inspection.
- **Offline Typography, Themes & LaTeX** — Switch between **White**, **Gray**, and **Black** presets (or custom theme colors), customize chat reading width, pick from bundled 100% offline font families (**System Default**, **Comfortaa**, **Cormorant Garamond**, **Inter**, **Plus Jakarta Sans**, **DM Sans**, **Lora**, **Merriweather**, **JetBrains Mono**) and font sizes (`12px–22px`), and render inline/display KaTeX math.
- **Exact Prompt Inspector & Markdown Export** — Inspect the exact prompt (`ChatML`, `Llama3`, `Llama2`, `Mistral`, `Gemma`, `Raw`) or structured `messages[]` array sent for every turn, rename sessions in the sidebar, and export conversations as `.md`.
- **Pinned Project Rules & Local Memory** — Pin important constraints so they are *always* included on every turn regardless of phrasing. Search your note library with BM25 + recency scoring, edit notes in place, and save useful replies to Memory.
- **In-App GGUF File Inspector** — Drop any `.gguf` file (v1, v2, or v3) into the Models tab to inspect its architecture, quantization, native context length, tensor count, and chat template directly from the binary header without loading weights into RAM.
- **Encrypted Local Storage Vault** — Lock your workspace (sessions, memory, files, models, settings) with a passphrase using AES-256-GCM + PBKDF2-SHA256.
- **Strict Local-Only Privacy Boundary** — Zero cloud endpoints, zero CDN font/asset requests, and zero telemetry. Requests are restricted strictly to loopback addresses (`127.0.0.1`, `localhost`, `::1`), with redacted local diagnostics.

---

## Quick Start (Web App)

### Prerequisites
- **Node.js 22+** (`node -v`)

### Run Locally
```bash
npm install
npm run dev
```
Open **http://localhost:3000** in your browser.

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
2. In LowCon, go to **Settings → Inference** (or click **Connect Local Model** in an empty chat).
3. Click **Test Connection & Fetch Models**.
4. Pick your loaded model from **Chat** (and pin or rename it if desired).

> LowCon sends structured OpenAI `messages[]` arrays so your local server never double-wraps chat templates, while enforcing your configured `Output Reply Reserve` as `max_tokens`.

---

## Project Structure

```text
lowcon/
├── server.ts                  # Unified Express entry point (dev Vite middleware + prod dist/ static)
├── server/
│   ├── localLlmProxy.ts       # Strict loopback-only proxy for /api/local-llm/models, /chat, /mcp
│   └── projectToolsRouter.ts  # Scoped local directory & project tool routes
├── desktop/
│   ├── main.cjs               # Hardened Electron window & lifecycle manager
│   ├── preload.cjs            # Minimal read-only desktop bridge
│   ├── server.cjs             # Zero-dependency 127.0.0.1 loopback server for packaged binaries
│   ├── lmStudioContext.cjs    # Local context sizing & stall recovery helpers
│   └── electron-builder.json  # Cross-platform desktop packaging config (.dmg, .exe, .AppImage)
├── src/
│   ├── main.tsx               # React entry point & offline @fontsource bundles
│   ├── App.tsx                # Application shell, state persistence, & inference lifecycle
│   ├── core/                  # Pure domain logic (context packer, agent tools, BM25 memory, vault, themes)
│   └── components/
│       ├── layout/            # Workspace sidebar navigation
│       ├── chat/              # Chat transcript, composer, previews, & context visualizations
│       ├── agent/             # Scoped project directory explorer
│       ├── views/             # Models, Memory, Profile, & Settings views
│       └── modals/            # Prompt Inspector, Diff Review, Sources, & Vault Lock screen
├── tests/                     # Unit & HTTP integration tests (Node test runner via tsx)
└── public/
    └── icon.svg               # LowCon vector icon
```

---

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start the development server on `http://localhost:3000` |
| `npm run build` | Type-check (`tsc --noEmit`) and create the production web bundle in `dist/` |
| `npm start` | Serve the production web bundle and local loopback proxy |
| `npm run desktop:dev` | Launch the Electron desktop window connected to the local dev server |
| `npm run desktop:pack` | Build an unpacked runnable desktop binary into `release/` |
| `npm run desktop:build` | Build platform desktop installers/executables into `release/` |
| `npm test` | Run all tests in `tests/` |
| `npm run lint` | Run ESLint across `src/`, `server/`, and `server.ts` |
