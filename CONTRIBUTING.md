# Contributing to NoryxGUI

Thanks for helping. This guide keeps contributions smooth for everyone.

## Getting started

1. Fork and clone the repository.
2. Install the prerequisites listed in the [README](README.md#development).
3. Run `npm install`, then `npm run tauri dev`.

## Before opening a pull request

Run the same checks as CI:

```bash
npm run typecheck && npm run lint && npm test && npm run check:i18n
cd src-tauri && cargo fmt --check && cargo clippy -- -D warnings && cargo test
```

## Guidelines

- **Keep it light.** Performance and install size are core goals. Discuss new dependencies in an
  issue first.
- **Use the real API.** Integrations must use OpenCode's documented HTTP API (see
  `docs/ARCHITECTURE.md`). Don't fake responses or statuses.
- **Translate everything.** Every user-visible string goes through `t()` and must exist in
  `locales/en`, `locales/ar` and `locales/ja`. `npm run check:i18n` enforces this. Use logical CSS
  properties (`ms-`, `pe-`, `start-`) so right-to-left layouts work.
- **Accessibility.** Interactive elements need labels and keyboard support.
- **Security.** Never log or persist credentials. Never pass user input to a shell.
- Use small, focused commits with clear messages (Conventional Commits are welcome).

## Reporting bugs

Use the issue templates. Include your OS, the NoryxGUI version, the OpenCode version
(**Settings → OpenCode**) and the relevant part of the server log.
