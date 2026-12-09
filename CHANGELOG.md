# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [0.4.0] - 2026-12-09 (long-term support)

0.4.0 is a long-term support release. It gets security and bug fixes for an extended
period, so it's the version to stay on if you want stability.

### Security

- Anything that can run code or change files now asks in a native system dialog that a web page can't draw or fake: installing or removing a plugin, installing or removing a skill, and using a different OpenCode program. The dialog's text and details (package name, repository, target folder, program path) come from the app itself, not from the page.
- OpenCode is only started from a standard install location or a program you chose or approved yourself. Approvals are stored where the page can't change them.
- Files are chosen in native dialogs opened by the app (backgrounds, fonts, OpenCode program, exports), so the page never gets to name a file on disk. Exports can only be written as .md or .html.
- Link safety: links in chats show where they really go before opening. Links whose text names a different site, and look-alike (punycode) addresses, are flagged and can never be trusted with one click. Trusted sites can be managed in Settings.
- Exports hide API keys, tokens, passwords, private keys and credentials in URLs by default.
- The OpenCode server log hides API keys and bearer tokens, in addition to the server password.
- Stricter Content Security Policy (no plugins/objects, forms, base-URL changes or framing) and frozen JavaScript prototypes.
- Confirmation dialogs for risky actions focus Cancel, so pressing Enter can't approve them by accident.
- Updated `serde_json` to 1.0.157 (RUSTSEC-2026-0650: stack overflow on deeply nested input). `cargo audit` and `npm audit` report no known vulnerabilities.

### Added

- Settings → Privacy & security: a check of how the app is protected (local-only server, random password, signed updates, approvals, plugins that can run code), link checking and trusted sites, hiding secrets in exports, where your data is stored, and a button to remove all NoryxGUI data from the computer (conversations stay in OpenCode).
- Local models that work without internet (Settings → OpenCode → Local models): see whether Ollama and LM Studio are installed and running, start Ollama with one click, download recommended coding models with a progress bar (or any Ollama model by name), delete models, and see which ones can use tools (needed to edit files), images or thinking. OpenCode picks them up without an account, and prompts and code never leave the computer.
- Context window for Ollama: Ollama's default 4K window cuts off OpenCode's instructions (about 8K tokens, much more with many skills), which made local replies come back empty or wrong. The Local models page shows the current window, recommends one based on your skills, and applies it (saved as OLLAMA_CONTEXT_LENGTH and Ollama restarted) after a system confirmation. Starting Ollama from NoryxGUI also passes the saved window.
- A new startup screen that shows the real steps (settings, finding OpenCode, starting it, loading models) with a progress ring, the time spent on the current step, and a short tip. If OpenCode takes long it explains why, and after 30 seconds it can show OpenCode's log.
- "What's new" window: after an update, the app shows once what changed in that version, with a button to open each feature. Reopen it any time from Settings → About.
- Skills for local models: hide skills from local models without uninstalling them, and pick the few to keep. Local models then use a light version of the Build agent (a NoryxGUI-managed OpenCode agent file), so each message carries only the kept skills. In testing this cut OpenCode's prompt from about 53,000 to about 5,000 tokens with one skill kept. Cloud models still get every skill, and NoryxGUI switches between the two automatically when you change models. On by default.
- Warning on the Local models page when local models are set to receive every skill and that makes every message very long, with a one-click button to hide them.
- While a local model is still reading its instructions, a note explains that the first reply can take a few minutes without a graphics card, so the app doesn't look frozen.
- Offline mode: when there's no internet, the model picker lists models on this computer first and marks the rest "Needs internet", and a bar above the message box offers to switch to a local model in one click.
- Lite mode in Settings → Performance for slow computers: no animations or blur, and replies are redrawn less often while they stream. "Auto" turns it on for computers with 2 or fewer CPU cores or 4 GB of memory or less.

- Export a conversation as Markdown, a web page or PDF (through the print dialog), or copy it as Markdown. Thinking and tool calls can be included. Find it in the chat header or the conversation's menu in the sidebar. The whole conversation is exported, not only the part loaded on screen.
- Spending alerts in Settings → Usage: set a limit per conversation and per day, and get a warning at 80% and when it's passed. Shows what you spent today. The cost in the chat header turns yellow or red near the limit.
- 14 new languages: Spanish, Portuguese (Brazil), French, German, Italian, Polish, Turkish, Indonesian, Vietnamese, Russian, Ukrainian, Hindi, Simplified Chinese and Korean, alongside English, Arabic and Japanese. NoryxGUI picks your system language the first time it starts. Languages are loaded only when chosen, so the app doesn't get bigger.
- Customize tab: background image (fill, fit or repeat, with blur), an overlay with your own color and strength, and your own fonts for the app and for code. Pick a preset, type any installed font name, list the installed fonts, or load a font file.
- Claude limit badge next to the model picker ("62% left") while a Claude model from the Anthropic provider is selected. Click it to open Settings → Usage.
- Claude limits refresh every 5 minutes while the app is open, with a warning when 90% of a limit is used.
- Keyboard shortcut to switch the model variant (Ctrl+Shift+E by default).
- Install skills from the app: search skills.sh, or paste a GitHub link (`owner/repo`, a repository link or a link to one skill's folder). Install for all projects or only the open one, install every skill in a repository at once, and remove skills you installed.
- Install plugins from the app: popular OpenCode plugins from npm are listed, or search or type any package name or Git link. Installed plugins can be removed.
- Suggested skills and plugins. NoryxGUI looks at what the open project is built with (for example React, Rust, Python or Docker) and suggests popular skills for it, plus a hand-picked list that helps everyone: code review, frontend design, browser testing, PDF, Word, Excel and PowerPoint. Recommended plugins save tokens, run background commands and let you review plans. Suggestions you already installed are hidden.

### Changed

- The new chat screen is different every time: a random headline (with a morning or evening greeting at the right time) and 4 random ideas from more than 35, including ideas for what the open project is built with. "Other ideas" shows a new set.
- Settings → Skills & plugins has separate tabs for Skills, Plugins, MCP and Commands. The installed skills list can be filtered and shows 40 at a time.
- Updates are required. If a newer version exists when NoryxGUI starts, it shows an update screen and can't be used until the update is installed. If the update server can't be reached, the app opens as usual. The "check for updates automatically" switch is gone.
- Theme and accent color moved to the Customize tab.
- Smaller JavaScript bundle: the largest file went from 1.1 MB to 262 KB, and unused icon styles are left out.
- Faster on long replies: while a reply streams in, it's formatted at most every 80 ms (300 ms in lite mode) instead of on every word, and very large code blocks skip syntax coloring.
- Installing every skill from a repository asks once instead of once per skill.
- "Start Ollama" opens the Ollama app, so Ollama's own settings (such as a custom models folder) apply. If the app is open but its server has stopped, NoryxGUI starts the server itself with the same models folder.

### Fixed

- Searching skills or plugins no longer repeats endlessly until the service rate-limits it (the search re-ran on every screen update). A real rate limit now says "Too many searches", not "GitHub". Results are remembered for 10 minutes.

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
