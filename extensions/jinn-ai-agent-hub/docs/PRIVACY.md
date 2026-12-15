# Privacy and Local-First Architecture

**Project:** Jinn AI Agent Hub  
**Status:** architecture and product-intent document. Implementation capabilities may be narrower than the intended design; see the roadmap.

## 1. Local-first baseline

Jinn AI Agent Hub is designed to operate without a mandatory Jinn-operated backend. Workspace operations, Project Bible content, local task state, and validation evidence are intended to remain on the developer's machine by default.

The extension is not designed to collect mandatory source-code telemetry or upload an entire workspace automatically. A future public build must disclose any optional telemetry separately, default it off unless a clear user decision says otherwise, and avoid collecting source code, prompts, API credentials, or command output unnecessarily.

## 2. Credentials

Provider API credentials must be stored only through VS Code `SecretStorage`. They must not be written to settings JSON, Markdown files, source code, terminal logs, test fixtures, screenshots, or Git history.

Current source code contains an OpenAI-compatible adapter seam that reads its key from `SecretStorage`. Users remain responsible for configuring a provider endpoint and account that they are authorized to use.

## 3. Local/BYOK versus optional future Jinn Cloud

The currently implemented extension does **not** require a Jinn account, a Jinn gateway, or a Jinn-operated backend. In Local/BYOK mode, selected context leaves the developer machine only for the provider endpoint selected by that developer; Ollama Local requests target the configured local endpoint.

The provider-neutral contract reserves error and quota fields for a future, opt-in `Jinn Cloud Managed` adapter. That adapter is not registered or implemented in this milestone. If implemented later, its UI must explicitly identify that prompts and selected context transit a Jinn gateway for routing and quota metering, explain the data handling policy, and preserve a fully functional Local/BYOK path.

## 4. External AI-provider requests

Local-first does not mean that all AI processing stays local. When a user requests an AI-assisted operation and configures a remote provider, Jinn may transmit the information needed for that request to the selected external provider, including prompts, task descriptions, selected code snippets, relevant project context, tool results, diagnostics, test output, and diffs.

The exact data, retention, geographic processing, training, and security practices of a provider are governed by that provider's terms and privacy policy. Users should review those policies before configuring a provider and should avoid sending secrets or confidential material unless authorized.

## 5. Context minimization and sensitive data

The intended architecture uses selective context retrieval rather than sending a full workspace. The current workspace-service safeguard denies access to paths matching common sensitive-file patterns such as `.env`, `secret`, `credentials`, `id_rsa`, and `.pem`.

This is a defense-in-depth control, not a guarantee that all sensitive content is detected. Future versions must provide configurable exclusions, explicit confirmation for exceptional access, size limits, and clear previews of data selected for provider requests.

## 6. Human control and local execution

The intended execution model requires human approval for file writes, terminal commands, destructive Git actions, and transfers that may create side effects. The current M1 implementation includes basic safeguards but does not yet provide the complete approval and audit UI described by that architecture.

No provider response is itself user authorization. A provider's text response is untrusted input and must not be treated as proof that a command, edit, test, or task completed.

## 7. Data lifecycle and user controls

Before a public release, Jinn must document where task checkpoints, Project Bible records, and logs are stored; how a user can inspect/export/delete local data; which provider receives configured requests; whether diagnostics are enabled; and the retention behavior of each supported provider integration.

Until those controls are implemented, users should treat the extension as a development-stage project and avoid using it with production secrets or confidential code.