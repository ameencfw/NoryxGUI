# Security Policy

## Supported versions

Security fixes are made for the latest released version of NoryxGUI.

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Report them privately through
[GitHub Security Advisories](https://github.com/ameencfw/NoryxGUI/security/advisories/new), or via
the contact details on [amtixdev.xyz](https://amtixdev.xyz).

Include a description, the steps to reproduce, the affected versions and the impact. You should get
an acknowledgement within 7 days.

Vulnerabilities in OpenCode itself should be reported to the
[OpenCode project](https://github.com/anomalyco/opencode).

## Design summary

See the "Security model" section of [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). In short: the
local server is bound to localhost with a random per-launch password, credentials are never stored
by NoryxGUI, downloads are checksum-verified, and model output is sanitized before rendering.
