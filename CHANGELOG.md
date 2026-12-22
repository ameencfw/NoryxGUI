# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.6.0] - 2026-12-22 (long-term support)

### Added

- Checkpoints in the chat. A message after which the AI changed files shows a "Checkpoint" chip with the number of files. Restore takes the conversation back to before that message and undoes the AI's file changes since then.
- @ mentions in the message box. Type @ (or press the @ button) to attach a project file, a folder's file list, or the uncommitted git changes.
- Saved prompts (Settings → Chat). Use them from the "/" menu in the chat or the command palette in the IDE. Blanks like {{file}}, {{selection}}, {{project}} and {{date}} are filled in, and Tab jumps to the ones left.
- Replace in files (the arrow next to the search box in the IDE). Every match shows the old and new text, matches can be unticked, and files open in the editor show the change to keep or undo.
- Split editor in the IDE: Ctrl+\, the split button, Alt+click on a tab, or "Open to the side" in the file tree.
- Tasks (Source Control in the IDE): start a task on its own git branch in its own folder, then merge it into the main branch or throw it away.
- Monthly spending limit, and an option to ask before sending once the daily or monthly limit is used up.
- "Open in browser" in the export dialog, and a share button in the chat header.
- Account (Settings → Account): sign in with Discord. Keep one cloud backup of your settings, saved prompts, profiles, skills and conversations, and restore it on another computer. A backup password encrypts it on your computer before upload; on the server every backup is encrypted too. To make a new backup, delete the old one first.
- Backups to Google Drive (your own Drive; NoryxGUI only sees the file it creates) or to a file on your PC, for everyone. NoryxGUI cloud backup is for members with the Essential role in the NoryxGUI Discord server. If the role ends, the cloud backup is kept for 7 days, with a notice in the app and a Discord message, then deleted.
- Push and Pull in Source Control: ahead/behind counts, "Publish" for a new branch, and Commit & Push (Ctrl+Shift+Enter). Git errors like a failed sign-in or a remote that's ahead are explained.
- Git history in Source Control: your commits, the files each one changed, and a diff per file. The status bar shows the current branch (click to switch or create one, remote branches included) and who last changed the line under the cursor.
- Click a change mark next to the line numbers to see what the lines were before and revert just that change. Alt+F5 and Shift+Alt+F5 go to the next and previous change.
- Merge conflicts: each conflict in the editor gets Keep current, Keep incoming and Keep both buttons. Source Control lists conflicted files on their own, can keep one side of a whole file, and shows Finish merge (or Continue rebase) and Abort while a merge, rebase, cherry-pick or revert is in progress.
- Stash in Source Control: put your changes aside (new files included), then apply, pop or delete them from the Stashes section, with a diff per file. Switching to a branch that would overwrite your changes offers to stash them first.
- Automatic Google Drive backups, every day or every week, keeping the newest 3 to 20. Each one can be restored from the list.
- Usage tab: a chart of cost or tokens per day (per week for all time), split by model.
- AI review before committing: the shield button next to Commit asks the AI to look over the changes for bugs, leftover debug code and secrets.
- AI suggestions while typing in the code editor (Settings → Code editor, off by default): gray text after a short pause, Tab accepts, Alt+\ asks right away.
- "Fix with AI" at the end of a line with an error or warning (or Ctrl+.), and in the hover on a squiggle.
- Find in the conversation (Ctrl+F), and Ctrl+K search now looks inside the messages of recent conversations too.
- Pinned context (the bookmark button in the message box): files and a note sent with the first message of every new conversation in that project.
- The message you're typing is kept per conversation, across switching chats, closing the app or a crash.
- Settings sync for Essential members: settings and saved prompts stay the same on every computer you sign in on. Changes on two computers are merged, and the later one wins for the same setting.
- Signing in needs a verified email on the Discord account. It's saved with the account, encrypted, and shown in Settings → Account.
- Zoom like VS Code: Ctrl+= or Ctrl++ zooms in, Ctrl+- zooms out, Ctrl+0 resets. The app and the code editor each remember their own zoom.
- Usage stats (opt-in, signed-in users only): tokens and cost per model and feature use, shown in Settings → Account. Only counts are sent, never messages, code or file names.

### Fixed

- "Write the message with AI" in Source Control works again: it uses your chosen model, says when the AI answers with nothing, and includes new files that aren't staged yet.
- History now shows merge commits when the project is the whole repository.

- In Arabic, code in the IDE now reads left to right.

## [0.5.1] - 2026-12-13 (long-term support)

A fix release for 0.5.0. Everyone on 0.5.0 gets it automatically.

### Fixed

- Renaming a file in the IDE (for example index.js to index.ts) lost the code typed since the last tab switch if it wasn't saved yet. The text now moves with the file, and the colors switch to the new file type.
- 0.5.0 is labeled as a long-term support version in the What's new tour.

### Changed

- A fix release keeps the release notes and "New" badges of the release it fixes, and continues its 7 days instead of starting over.

## [0.5.0] - 2026-12-13 (long-term support)

0.5.0 adds a code editor (IDE) in its own window and lets you see and approve every change
the AI makes. Like every release, it's a long-term support version: it keeps getting
security and bug fixes.

### Added

- Built-in code editor (IDE) in its own window. Open it with the code button at the top of the sidebar or Ctrl+E. It edits the project open in the main window, follows it when you switch projects, and uses VS Code's default colors (Dark Modern or Light Modern with Dark+ / Light+ syntax colors, following the app's light or dark theme). File and folder icons come from the BeSimple CodeEditor icon theme. It is laid out like VS Code: an activity bar on the left (files, go to file, chat, settings), the Explorer with indent guides, tabs, breadcrumbs above the code, indent guides and colored bracket pairs in the code, and a status bar with line and column, indent, encoding, line endings and language.
  - File tree: open, create, rename (F2), delete to the Recycle Bin (Del), move by dragging, copy path, show in folder, and send a file to the chat. Large folders are virtualized. Ctrl+B hides it; drag its edge to resize.
  - Tabs with unsaved markers, Ctrl+S to save, Ctrl+Alt+S to save all, Ctrl+W to close, Ctrl+Tab to switch, Ctrl+P to go to a file (add `:12` to jump to a line).
  - CodeMirror 6 editor with syntax highlighting for over 100 languages (each loaded only when a file needs it), search and replace, multiple cursors, bracket matching, folding and autocomplete.
  - Ctrl+L sends the selected lines (with file name and line numbers) to the chat in the main window and brings it forward.
  - Files the AI or another program changes reload by themselves. If you have unsaved edits, the editor asks whether to reload or keep yours, and saving never overwrites a newer version without asking.
  - Image preview, read-only mode for files that aren't valid UTF-8, and line endings (LF or CRLF) and byte order marks are kept as they were.
  - Asks before closing with unsaved files. Closing the main window closes the IDE first, and cancelling keeps both open.
  - Settings → Editor, grouped like VS Code:
    - Text: font size, line height, font ligatures, word wrap, cursor style (line, block or underline) and blinking.
    - Display: line numbers, current line highlight, indent guides, colored bracket pairs, folding arrows and visible whitespace.
    - Editing: indent size, spaces or tabs, detect the indent from each file, auto close brackets and quotes, and suggestions while typing.
    - Files: auto save (off, after a delay of 0.5 to 5 seconds, or when switching files or windows), trim trailing spaces and add a final newline on save (Markdown is left alone), show hidden files, and ask before deleting.
    - Display also has the minimap, sticky scroll and git colors, each with its own switch.
    - AI and code help: show changes made outside the editor, and language servers (with a list of which ones are installed and the command to install the others).
    - Terminal: the shell for new terminals and the terminal font size.
  - Search in files (Ctrl+Shift+F) in the side bar: match case, whole word and regular expressions, files to include or exclude (`src/**, *.ts`), results grouped by file. Clicking a result opens the file with the match selected. The search runs in Rust and skips heavy folders, binary files and files over 1 MB.
  - Changes made by the AI (or any other program) to an open file show as a diff in the editor, with Keep and Undo on each change and for the whole file, instead of the file silently reloading.
  - Git colors: modified, added, untracked, deleted and conflicted files are colored in the Explorer with a letter (folders get a dot), and marks next to the line numbers show added, changed and deleted lines since the last commit. Without git, nothing changes.
  - Language servers for errors and warnings, hover info, go to definition (F12 or Ctrl+click) and completions: TypeScript and JavaScript, Rust, Python, Go, C/C++, CSS, HTML and JSON, whichever are installed (in the project's node_modules or on PATH). The status bar shows the error and warning count and the server's state. Alt+click now adds a cursor, as in VS Code.
  - Minimap and sticky scroll, like VS Code, each can be turned off.
  - Markdown preview beside the file (Ctrl+Shift+V or the eye button), using the same safe renderer as the chat.
  - Problems panel (Ctrl+Shift+M, or click the error count in the status bar) next to the terminal: every error and warning in open files, grouped by file. Click one to go there, or use the sparkle button to send it (with the code around it) to the AI to fix.
  - Source control view (Ctrl+Shift+G) with the number of changed files on its icon: staged and unstaged changes, stage, unstage and discard (new files go to the Recycle Bin, and it asks first), a side-by-side diff of any file, and commit with Ctrl+Enter. The sparkle button asks the AI to write the commit message from the diff, in a short session that's deleted afterwards and uses the read-only plan agent when there is one.
  - Run section at the bottom of the Explorer: the project's package.json scripts (with npm, pnpm, yarn or bun, from the lock file) and cargo run, build, test and check for Rust projects. Clicking one runs it in a new terminal named after it.
  - Uses less memory and CPU: minimized windows ask WebView2 to free memory, a language server with no open files stops after 90 seconds, git status is checked only when git's own files change (instead of every 5 seconds), and terminals keep 1000 lines of history like VS Code.
  - Ctrl+J shows or hides the bottom panel, like VS Code.
  - Edit with AI in place (Ctrl+K): select code (or place the cursor), describe the change, and the AI's code replaces it, shown as a diff with Keep and Undo for each change. It uses a short, read-only AI session that's deleted afterwards.
  - Command palette (Ctrl+Shift+P or F1): every IDE action with its shortcut, editor settings to turn on and off (word wrap, minimap, sticky scroll, theme and more), restarting or installing the language server, and the project's scripts. Recently used commands come first.
  - Remote projects over SSH: connect to a server (a VPS) from the new Remote view and its files open in the IDE. The file tree, tabs, saving (with the same "changed meanwhile" check), search in files, quick open, rename, delete and drag to move all work on the server, and the terminal is a shell there, so the project's scripts run on it too. Right-click to upload files from this computer or download a file. Ctrl+K, Ctrl+L and "Fix with AI" work on server files as on local ones. Sign in with a password or an SSH key (passwords and key passphrases are never saved). The first time, the server's key fingerprint is shown to check and trust; after that a different key is refused, like ssh. Uses russh (pure Rust).
  - Files the AI mentions in the chat, like `src/App.tsx:42`, are links that open the file at that line in the IDE (opening the IDE first if needed). Every file diff in the chat has an Open button that jumps to the first change. Paths outside the project are refused.
  - The IDE status bar shows today's AI spending, yellow near the daily limit from Settings > Usage and red past it. Click it to open Usage; turn it off in Settings > Editor.
  - A background for the IDE (Settings > Editor > Background): none, the same image as the chat, or one just for the IDE, with how much the editor covers it and blur. Sticky scroll stays solid over it.
  - The What's new tour is animated: each change slides in from the side you moved toward, its drawing builds up line by line (the Ctrl+K request types itself out), and the text rises in steps. It also no longer jumps back to the first page when the model list refreshes.
  - Fixed: the IDE minimap drew everything in one plain color as blocks; it now shows small characters in the code's syntax colors.
  - Fixed: jumping to a line in a file that wasn't open yet (search results, go to definition) opened the file but didn't scroll to the line.
  - Settings backup and profiles (Settings, General): export your preferences to a file and import them on another computer, or save named profiles such as Work and Light and switch between them. Projects, chats, the OpenCode path and imported background or font files stay on this computer and are never in a backup or profile. Imported files are checked like the settings file, so bad values fall back to defaults.
  - A new What's new screen: a full-window tour of each release with a drawing of every change, its shortcut, and a Try it button that takes you there. Arrow keys move through it. It opens by itself once a day for 7 days after an update, with a "Don't show this again" box and a setting in General to turn it off. The notes can be read in any of the 17 languages from a picker in the tour, without changing the app's language. Things added in 0.5.0 also carry a small New badge (the IDE button, the Editor settings tab, Backup and profiles, the Open IDE shortcut and the IDE's Search, Source control, Remote and Terminal buttons) for 7 days after the update, or until the next update.
  - One-click language server install: click the server's name in the status bar (or Install in Settings → Editor) to run its install command in a terminal; the server starts by itself once it's installed. The command always comes from the app's own list of servers.
  - Edits the AI wants to make show above the editor, like Antigravity: each file's change as a diff (removed lines red with "-", added lines green with "+"), with Allow, Always allow and Reject. The answer goes to the chat's OpenCode session, and a change approved here isn't shown again for review once it lands.
- File changes in the chat: edit tool calls show what they changed as a diff with line numbers, removed lines in red and added lines in green, and permission requests for edits show the exact change above Allow once, Always allow and Deny.
- Settings → Editor → "Ask before the AI edits files" (on by default): OpenCode asks before each file edit. It's passed to OpenCode when the app starts it, so your OpenCode config files aren't changed.
  - Select text in the terminal and press Ctrl+L (or the sparkle button) to send it to the chat, handy for build errors.
    - Changes show in the IDE right away.
  - Terminal panel under the editor, like VS Code's (Ctrl+` to show or hide, Ctrl+Shift+` for a new one, or the terminal button in the activity bar). Shells run in a real pseudo console (ConPTY) in the project folder: PowerShell, PowerShell 7, Command Prompt, Git Bash or WSL, whichever are installed. Several terminals at once, VS Code's terminal colors, Ctrl+C copies a selection, right click copies or pastes, Ctrl+click opens links, and the panel can be resized or maximized. Hiding the panel keeps the shells running; closing the IDE ends them. The IDE window only reads settings, so the two windows never overwrite each other's changes.
- File access for the editor runs in Rust and is limited to the open project folder: paths that leave it (`..`, links pointing elsewhere), drive roots and the Windows folder are refused. Saves are written to a temporary file first so a crash can't leave a half-written file.

### Changed

- Ctrl+S, Ctrl+P, Ctrl+L and Ctrl+F can no longer be used for custom shortcuts, because the editor uses them.
- Smoother start: windows open only once their first frame is ready (no white flash), a new startup screen: the logo stays exactly where the first frame draws it, with a progress ring, a slow orbit and pulses around it, the name appearing letter by letter over a fading dot grid, and the steps as a small boot log with the real time each one took. It fades into the app instead of cutting, and Lite mode keeps only the progress. The IDE shows an outline of its layout with a soft shimmer while it loads, and the editor fades in over it.
- The built-in browser's own shortcuts are turned off in both windows, so keys like Ctrl+J no longer open Edge's Downloads panel (and Ctrl+H, Ctrl+R, F5 and Ctrl+Shift+I no longer open history, reload the page or open developer tools). Copy, paste and undo work as before.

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
