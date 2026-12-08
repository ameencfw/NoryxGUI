# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [0.3.0] - 2026-12-08

### Added

- Model variants: pick a model's reasoning level (for example low, medium or high) next to the model picker. Level icons show 1 to 4 bars.
- Default variant for new conversations in Settings → General.
- Claude plan limits in Settings → Usage: how much of the 5 hour session and the weekly Pro or Max allowance is left, and when it resets. Read from the Claude Code sign-in on this computer (or OpenCode's Anthropic sign-in). The token is only sent to api.anthropic.com and is never stored or refreshed.
- Reset all settings button. Projects and conversations are kept.

### Changed

- Settings tabs are grouped into App, OpenCode and More.
- The settings sidebar and page scroll separately.
- Every settings page shows its title. Tabs that need OpenCode running explain why they are greyed out.
- Help links moved to About, and "Shortcuts & help" is now "Shortcuts".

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
