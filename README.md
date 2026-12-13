<p align="center">
  <img src="assets/logo.png" width="112" alt="NoryxGUI logo" />
</p>

<h1 align="center">NoryxGUI</h1>

<p align="center">
  A lightweight, beginner-friendly desktop app for <a href="https://opencode.ai">OpenCode</a>, with no terminal required.
</p>

<p align="center">
  <a href="LICENSE">MIT License</a> ·
  <a href="https://github.com/ameencfw">GitHub</a> ·
  <a href="https://amtixdev.xyz">Website</a> ·
  <a href="https://discord.gg/ru53rm6GyW">Discord</a>
</p>

<p align="center">
  <img alt="Rust" src="https://img.shields.io/badge/Rust-backend-B7410E?logo=rust&logoColor=white" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-frontend-3178C6?logo=typescript&logoColor=white" />
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white" />
  <img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" />
  <img alt="Tailwind CSS" src="https://img.shields.io/badge/Tailwind_CSS-4-38BDF8?logo=tailwindcss&logoColor=white" />
  <img alt="License" src="https://img.shields.io/badge/license-MIT-7C3AED" />
</p>

---

NoryxGUI is a native desktop client for OpenCode, the open-source AI coding engine. It doesn't
reimplement any AI: it starts and talks to the **real OpenCode server** on your computer, and gives
you a clean chat interface, a setup wizard, project management and provider sign-in.

## Built with

| Part | Language | Main tools |
| --- | --- | --- |
| Desktop core (`src-tauri/`) | **Rust** | [Tauri 2](https://tauri.app), Tokio, reqwest |
| Interface (`src/`) | **TypeScript** | [React 19](https://react.dev), [Vite](https://vite.dev), [Tailwind CSS 4](https://tailwindcss.com), Zustand |
| AI engine | runs separately | [OpenCode](https://opencode.ai) |

It is **not** an Electron app. Tauri uses the web view already built into the operating system
(WebView2 on Windows) instead of bundling a browser, so the installer is under 5 MB and the
app itself uses only a few megabytes of memory.

## Screenshots

> Screenshots will be added with the first public release (`docs/screenshots/`).

## Features

- **Guided setup.** Finds OpenCode automatically or installs it for you, then walks you through
  connecting an AI provider, choosing a model and picking a project folder.
- **Real-time chat.** Streams responses token by token over OpenCode's event stream. Includes
  Markdown, syntax-highlighted code with copy buttons, model "thinking", and live tool activity
  (file edits, commands, searches).
- **Attachments.** Add images (PNG, JPEG, GIF, WebP), PDFs, text and source files by picker,
  drag-and-drop or clipboard paste. They are sent to OpenCode as real attachments. Each model's
  image and PDF support is checked before anything is attached.
- **Control.** Stop a generation, retry, edit and resend (optionally undoing the file changes made
  since), and approve or deny tool permissions.
- **Projects.** Switch between project folders, mark favorites and keep the last project open. Removing
  a project from the list never touches its files.
- **Conversations.** Search them, mark favorites, archive, delete, and reopen the last one at startup.
- **Providers and models.** Uses OpenCode's real provider catalog with API-key, OAuth and external
  sign-in. You can pick the model and agent for each conversation.
- **Languages.** English (default), Arabic with full right-to-left layout, and Japanese. Switching is instant.
- **Themes.** Light, dark, or follow the system setting.
- **Keyboard shortcuts.** <kbd>Ctrl/⌘ N</kbd> new chat, <kbd>Ctrl/⌘ K</kbd> search, <kbd>Ctrl/⌘ Enter</kbd> send,
  <kbd>Ctrl/⌘ ,</kbd> settings, <kbd>Esc</kbd> close or stop.
- **Local-first and private.** No telemetry. The OpenCode server is bound to `127.0.0.1` and protected
  by a random per-launch password.

## Requirements

- **OpenCode 2.0 or newer.** NoryxGUI can install it for you.
- An AI provider account or API key, depending on the provider. OpenCode itself is free, but model
  providers may require accounts and may charge for usage.
- Windows 10/11, macOS 11+, or a recent Linux desktop with WebKitGTK 4.1.

## Installation

**[Download NoryxGUI for Windows](https://amtixdev.xyz/NoryxGUI/download)** (about 4.5 MB).
Full docs: **[amtixdev.xyz/NoryxGUI/docs](https://amtixdev.xyz/NoryxGUI/docs)**

| Platform | Format | Status |
| --- | --- | --- |
| Windows 10/11 | `.exe` setup | Available |
| macOS | `.dmg` | Coming soon (build from source) |
| Linux | `.AppImage`, `.deb`, `.rpm` | Coming soon (build from source) |

On first launch NoryxGUI looks for OpenCode. If OpenCode isn't installed, click **Install OpenCode**. The app
asks for permission first, downloads the official package for your platform from the npm registry
(`@opencode/cli-<os>-<arch>`), verifies its SHA-512 checksum, and puts it in the app's data folder.
No scripts are run and no system settings are changed. You can also point NoryxGUI at an existing
installation.

## Development

Prerequisites: [Node.js](https://nodejs.org) 20+, [Rust](https://rustup.rs) (stable), and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS. On Windows that means
the Microsoft C++ Build Tools and WebView2.

```bash
npm install
npm run tauri dev       # run the desktop app with hot reload
```

Other scripts:

```bash
npm run typecheck       # TypeScript
npm run lint            # ESLint
npm test                # frontend unit tests (Vitest)
npm run check:i18n      # every locale defines every key
cd src-tauri && cargo test   # Rust unit tests
```

### UI-only development

You can work on the interface in a normal browser, connected to an OpenCode server you start yourself:

```bash
OPENCODE_SERVER_PASSWORD=dev opencode serve --port 4096
# .env.development.local
VITE_OPENCODE_URL=http://127.0.0.1:4096
VITE_OPENCODE_PASSWORD=dev
npm run dev
```

Installing OpenCode and managing the server only work in the desktop app.

## Building

```bash
npm run tauri build
```

The installers are written to `src-tauri/target/release/bundle/`. Tagged releases are built for all
three platforms by [`.github/workflows/release.yml`](.github/workflows/release.yml).

## Configuration

- **Discord invite.** Defaults to the official community, https://discord.gg/ru53rm6GyW. Forks can override it
  with `VITE_DISCORD_URL` at build time.
- **Branding.** The name, links and author are in [`src/config/brand.ts`](src/config/brand.ts).

## Troubleshooting

| Problem | What to try |
| --- | --- |
| "Could not connect to OpenCode" | Open **Settings → OpenCode → Server log** to see the reason. |
| Server stops right away | Antivirus software may have quarantined the OpenCode binary. Allow it and restart. |
| No models in the picker | Connect a provider in **Settings → Providers**. |
| An image isn't attached | The selected model doesn't accept images. Pick a model with the 👁 icon. |
| Old OpenCode version | NoryxGUI needs OpenCode 2.x. Use **Settings → OpenCode → Install latest**. |

More detail is in [`docs/`](docs/).

## Architecture

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). In short:

- **Rust (`src-tauri/`)** finds OpenCode, starts and stops a private `opencode serve` process,
  installs verified releases, and stores the app's (non-sensitive) settings.
- **Frontend (`src/`)** talks directly to OpenCode's v2 HTTP API (`/api/*`) and its server-sent event
  stream (`/api/event`). Streaming tokens are batched per animation frame, and long conversations
  are virtualized.

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md). Report security issues privately as described in
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © 2026 ameencfw

## Credits

- Created and maintained by **[ameencfw](https://github.com/ameencfw)**: [amtixdev.xyz](https://amtixdev.xyz)
- Powered by **[OpenCode](https://opencode.ai)**, an independent open-source project by its own
  authors and community (MIT). NoryxGUI is not affiliated with or endorsed by the OpenCode project.
- Built with Tauri, React, Vite, Tailwind CSS, Zustand, marked, DOMPurify, highlight.js,
  TanStack Virtual and Iconsax icons. See **Settings → About** for their licenses.
