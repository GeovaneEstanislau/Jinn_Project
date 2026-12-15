# Contributing to Jinn AI Agent Hub

Thank you for considering a contribution.

## Before contributing

- Do not commit provider API keys, tokens, workspace secrets, or private source code.
- Keep provider-specific API formats inside provider adapters; use the canonical Jinn contracts elsewhere.
- Preserve local-first behavior: do not add mandatory Jinn-hosted services or telemetry without an explicit architecture decision.
- Do not bypass provider limits, terms of service, or user approval boundaries.

## Development setup

```bash
npm ci
npm run compile
npm test
npm run bundle
```

Open the extension folder in VS Code and press `F5` to use an Extension Development Host.

## Change expectations

1. Explain the user-facing or architectural problem being solved.
2. Add or update tests for behavior changes.
3. Do not remove tests merely to make validation pass.
4. Preserve explicit approval requirements for writes, terminal commands, and Git-affecting operations.
5. Update `CHANGELOG.md`, relevant documentation, and the roadmap when appropriate.

## Reporting security issues

Please follow the process in `docs/SECURITY.md`. Do not include secrets in public reports.

## License status

Contributions are accepted under GPL-3.0-or-later. See `LICENSE` for the complete terms.