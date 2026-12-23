<p align="center">
  <img src="public/icon.svg" alt="LowCon logo" width="76" height="76" />
</p>

<h1 align="center">LowCon</h1>

<p align="center">
  <strong>Big workflows for small-context models.</strong><br />
  A calm, private AI workbench that keeps local models sharp—without cloud APIs, telemetry, or mystery truncation.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/100%25-local--only-596FB1?style=flat-square" alt="100% local-only" />
  <img src="https://img.shields.io/badge/node-22%2B-339933?style=flat-square" alt="Node 22+" />
  <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" />
</p>

---

Most AI chat apps assume you have a million tokens to burn. **LowCon** assumes you're running a real model on your own hardware—where every token counts and one messy prompt makes it forget your rules, your files, and what you asked two minutes ago.

LowCon packs every turn like a carry-on: it **reserves space for the reply first**, keeps your **pinned rules locked in**, and shows you **exactly what fits** before you hit send. When you need more firepower, it hands focused subtasks to a smaller local subagent, previews web apps live, transcribes your voice offline, and never sends a single byte off your machine.

---

## Why people use LowCon

| Feature | What it does for you |
| :--- | :--- |
| **Visual Context Budget** | See exactly where every token goes—instructions, pinned rules, memory, chat history, reply space, and safety margin—with zero silent clipping. |
| **Chat, Agent & Local Swarm** | Move seamlessly from chat to scoped coding tasks with approval tiers (`Ask`, `Default`, `Auto`, `Turbo`), persistent memory, and sequential local **Swarm** subagents (with `Auto` model picking). |
| **Built-in GGUF Runner** | Load local `.gguf` models directly via `llama-server` with saved per-model settings (context, GPU layers, KV cache, Flash Attention, drafters) and pre-load VRAM estimates—or connect **LM Studio**, **Ollama**, **llama.cpp**, **KoboldCpp**, and **Jan**. |
| **Live WebApp Preview** | Spin up static or backend apps on `127.0.0.1` inside a sleek tabbed sidebar with navigation controls, server logs, and automatic cleanup on close. |
| **Offline Voice Dictation** | Talk instead of typing using local `whisper-cli`, Windows `System.Speech`, or Web Speech with a live waveform timeline. |
| **Private by Design** | Loopback-only networking (`127.0.0.1`), AES-256-GCM encrypted vault, multi-account isolation, zero cloud endpoints, zero CDN requests, zero telemetry. |
| **Made for Daily Use** | Themes (Codex, Claude Code, GitHub Dark, Tokyo Night, Catppuccin, Dracula, Nord, and more), bundled offline fonts, KaTeX math, image paste/zoom, message branching, **Command Palette** (`Ctrl/Cmd+K`), and lifetime token stats. |

---

## Quick Start

Requires **Node.js 22+**.

### Web App
```bash
npm install
npm run dev
```
Open **http://127.0.0.1:3000** in your browser.

For a production build:
```bash
npm run build
npm start
```

### Desktop App (macOS, Windows & Linux)
Run the hardened Electron desktop shell during development (in a second terminal while `npm run dev` is running):
```bash
npm run desktop:dev
```

Or package a standalone executable / installer into `release/`:
```bash
npm run desktop:build   # Full installer (.dmg / .exe / .AppImage)
npm run desktop:pack    # Fast unpacked build
```

---

## Connect a Model

You have two easy options:

- **LowCon Runner (built-in):** Open **Models**, point LowCon at your local `.gguf` folder, check the VRAM estimate, and load directly over `127.0.0.1`.
- **Bring your own server:** Start **LM Studio** (`http://127.0.0.1:1234/v1`), **Ollama**, **llama.cpp**, **KoboldCpp**, or **Jan**, open **Servers** (or **Settings → Inference**), and click **Test Connection & Fetch Models**.

> Optional: turn on **Sequential Local Swarm** in **Settings → Files & Tools** to let your main model delegate repetitive subtasks to a fast local worker (or set it to **Auto** and let the planner choose).

---

## Helpful Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl/Cmd + K` | Command Palette |
| `Ctrl/Cmd + N` | New session |
| `Ctrl/Cmd + B` | Toggle left sidebar |
| `Ctrl/Cmd + ,` | Open Settings |

---

<details>
<summary><strong>Development, Testing & Project Structure</strong></summary>

### Verification
```bash
npm run build   # TypeScript type-check + Vite production bundle
npm run lint    # ESLint (0 errors)
npm test        # Node test runner (340+ unit & HTTP integration tests)
```
CI runs `build`, `lint`, and `test` on both `ubuntu-latest` and `windows-latest` via `.github/workflows/ci.yml`.

### Layout
```text
lowcon/
├── server.ts                 # Express entry point (dev Vite + prod dist/)
├── server/                   # Loopback-only LLM/GGUF/MCP proxy & project tool routes
├── desktop/                  # Hardened Electron shell, llama-server runner, sync & offline voice
├── src/
│   ├── core/                 # Context packer, agent tools, swarm, vault, IndexedDB & themes
│   └── components/           # Layout, chat, webapp preview, agent explorer, views & modals
├── tests/                    # Unit & integration tests (Node test runner via tsx)
└── public/icon.svg           # LowCon logo
```

</details>

---

## License

MIT
