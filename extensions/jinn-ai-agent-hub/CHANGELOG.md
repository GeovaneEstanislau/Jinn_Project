# Changelog

All notable changes to Jinn AI Agent Hub will be documented in this file.

The project intends to follow [Semantic Versioning](https://semver.org/). Versions are not considered released until a maintainer explicitly approves a release and publishes it through the selected distribution channels.

## [Unreleased]

### Added
- Initial M1 foundation work: provider-neutral request and response contracts, an OpenAI-compatible adapter seam, mock providers, basic agent state, workspace safeguards, terminal safeguards, and in-memory continuity checkpoints.

### Security
- Provider credentials are designed to be read from VS Code SecretStorage.
- Sensitive workspace paths are denied by the current workspace-service safeguard.

### Known limitations
- The M1 foundation is not yet a complete autonomous developer-agent workflow. Approval handling, durable task persistence, complete workspace search, robust tool reconciliation, and extension UI integration remain pending.

## [0.1.0] - Unreleased scaffold

### Added
- TypeScript VS Code extension scaffold.
- Activity Bar view, Project Bible initializer, provider registry, router boundary, memory interface, and baseline tests.