# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [0.2.0] - 2026-12-07

### Added

- Automatic updates: NoryxGUI checks for new versions, verifies the download's signature and installs it.
- Usage dashboard: conversations, messages, tokens, cost, streak, daily activity and usage per model.
- Commands and skills: type / in the message box to run OpenCode commands or attach skills.
- Skills & plugins settings: plugin updates and MCP servers on/off.
- Custom keyboard shortcuts: change any shortcut in Settings by pressing the keys you want.
- Discord Rich Presence with editable text and placeholders.
- Accent colors, searchable settings dropdowns, model logos, agent icons, more icons and animations.

### Fixed

- A settings file saved with a BOM (for example by Notepad) no longer resets all settings.
- Cleaner wording across the app.

## [0.1.0] - 2026-12-07

### Added

- Initial NoryxGUI desktop client for OpenCode 2.x (Tauri 2, React, TypeScript).
- OpenCode detection, verified installation from the official npm distribution, and management of a
  private localhost server.
- Setup wizard: provider connection, model selection, project folder and connection test.
- Streaming chat with Markdown, code highlighting, reasoning, tool activity, permissions and agent questions.
- Image, PDF and text attachments via picker, drag-and-drop and clipboard.
- Cancel, retry, and edit and resend.
- Projects, favorites, archive, search, and conversation restore.
- English, Arabic (RTL) and Japanese localization.
- Light, dark and system themes. Keyboard shortcuts.
- CI and release workflows.
