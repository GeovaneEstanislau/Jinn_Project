# Jinn AI Agent Hub

Jinn AI Agent Hub is a work-in-progress Visual Studio Code extension for **AI-assisted software development**. Its long-term goal is to help developers investigate projects, plan changes, use controlled tools, validate results, and preserve project context across independently configured AI providers.

Jinn is designed as **local-first** infrastructure, not as a generic hosted chatbot: a central Jinn server is not required, and users choose their own providers.

> **Development status:** version `0.1.0` is an alpha engineering build. It is not yet published to a registry.

## Current capabilities

- TypeScript VS Code extension entry point and Activity Bar sidebar.
- Project Bible initializer that creates `.jinn/` Markdown files without overwriting existing files.
- Provider-neutral request, response, model, health, and tool-call contracts.
- OpenAI-compatible, Ollama Local, Anthropic Claude, and Google Gemini adapter seams using VS Code `SecretStorage` where a credential is required.
- Optional future-cloud-ready quota/error contract, without a Jinn backend, account requirement, telemetry, or gateway dependency in this extension.
- Controlled multi-turn orchestration, human approval gates, `jinn-diff:` previews, and canonical task continuity.
- Surgical `replace_in_file` edits with unique SEARCH/REPLACE validation.
- Sensitive-path blocking, terminal safeguards, retries, and ordered provider fallback.

## Not yet implemented

- Durable checkpoint persistence via `ContinuityManager` (in `globalStorageUri`).
- Symbol/reference retrieval, selective indexing, and configurable context budgeting.
- Token-by-token streaming in the Webview and live provider-model discovery.
- Registry publication and production release assets/screenshots.
- Public Marketplace, Open VSX, GitHub, or website publication.

## Requirements

- Node.js 20+
- npm
- Visual Studio Code 1.95+

## Development setup

```bash
npm ci
npm run compile
npm test
npm run bundle
```

Open this folder in VS Code and press `F5` to launch an Extension Development Host. In the new window, open a project folder and run **Jinn Agent Hub: Initialize Project Bible** from the Command Palette.

## Providers, privacy, and permissions

- Store provider credentials only in VS Code `SecretStorage`.
- Do not place tokens, keys, or secrets in settings JSON, Markdown, source code, logs, or test fixtures.
- A remote AI request can transmit selected prompts, code, task context, tool results, diagnostics, and diffs to the provider configured by the user.
- Local-first does not mean that remote provider calls are private by default; review each provider's terms and privacy policy before using it with confidential code.
- Provider output is untrusted input and never substitutes for user approval or execution evidence.
- Local/BYOK requests go directly from the extension to the endpoint selected by the user. A future Jinn Cloud Managed provider would be opt-in and must disclose gateway transit and quota metering before use.

See the local documentation files `docs/PRIVACY.md`, `docs/SECURITY.md`, and `docs/ROADMAP.md` in the source repository.

## Documentation

- Portuguese overview: `docs/README.pt-BR.md`
- English overview: `docs/README.en.md`
- Contribution guide: `CONTRIBUTING.md`
- Distribution preparation: `docs/DISTRIBUTION_PLAN.md`
- Release process: `docs/RELEASE_PROCESS.md`
- GPL review: `docs/LICENSING_REVIEW.md`

## License status

Jinn AI Agent Hub is licensed under **GPL-3.0-or-later**. See `LICENSE` for the complete GNU General Public License v3 text. The VS Code Marketplace/Open VSX publisher identifier is `jinn-os`; source and issue tracking are hosted at `https://github.com/GeovaneEstanislau/jinn-ai-agent-hub`.