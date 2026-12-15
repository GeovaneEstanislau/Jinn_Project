# Jinn AI Agent Hub

Jinn AI Agent Hub is a work-in-progress Visual Studio Code extension for AI-assisted software development.

It is intended to help developers investigate projects, plan changes, work with local project context, and validate results. The product is **local-first**: it does not require a central Jinn server, and users choose and configure their own AI providers.

## Current status

The base version is `0.1.0`. The M1 foundation includes provider-neutral contracts, an initial OpenAI-compatible adapter, mock providers for tests, basic task states, initial sensitive-file safeguards, and a terminal executor with basic blocking.

This is **not** yet a complete developer agent. Integrated human approval, durable persistence, full workspace search/indexing, robust operation reconciliation, and an execution UI remain under development.

## Development installation

```bash
npm ci
npm run compile
npm test
npm run bundle
```

Open the extension folder in VS Code and press `F5` to start an Extension Development Host.

## Providers and data

Provider credentials must be stored only in VS Code SecretStorage. When an AI operation is requested, Jinn may transmit the messages, prompts, and selected context needed for that operation to the configured provider. Do not send secrets, and review the provider configuration before use.

See also:

- [Privacy](PRIVACY.md)
- [Security](SECURITY.md)
- [Roadmap](ROADMAP.md)
- [Distribution plan](DISTRIBUTION_PLAN.md)