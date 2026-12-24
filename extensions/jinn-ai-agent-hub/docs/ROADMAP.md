# Development Roadmap

Status markers represent implemented and tested repository behavior, not planned architecture.

## M0 — Foundation

- [x] TypeScript extension scaffold.
- [x] Activity Bar sidebar.
- [x] Provider-neutral contract baseline.
- [x] Project Bible initializer.
- [ ] Extension Development Host smoke test recorded as release evidence.

## M1 — Developer Agent Foundation

- [x] Canonical provider request/response, health, model, and tool-call contract extensions.
- [x] Initial OpenAI-compatible adapter seam using VS Code SecretStorage.
- [x] Mock provider adapter and basic router/orchestrator tests.
- [x] Basic task states and evidence-required task completion guard.
- [x] Basic sensitive-file-path protection and terminal destructive-command blocking.
- [x] Bounded workspace tree/text search, write previews, and explicit approval/rejection state for writes.
- [x] Terminal risk classification, bounded output for model context, and approval-required build/network/dependency commands.
- [x] Persisted canonical task checkpoints with idempotency keys and simulated provider transfer.
- [ ] Configurable provider configuration UI and model discovery against live providers.
- [x] OpenAI-compatible timeout/cancellation seam, streaming response normalization, and structured `Retry-After` error metadata.
- [ ] Backoff and safe automatic fallback policy.
- [x] Human approval flow for proposed writes; terminal approval is represented by policy but not yet exposed through a complete UI.
- [x] Workspace tree/text search with exclusions; symbol/reference retrieval and indexing remain pending.
- [x] Reviewable write preview and diff application after approval; delete/rename workflows remain pending.
- [x] Tool-call handling for bounded reads, searches, writes, and terminal commands with canonical operation records.
- [x] Durable local state, operation IDs, unknown-result reconciliation marker, and duplicate prevention for idempotency keys.
- [ ] Integrated self-targeting acceptance demonstration in an Extension Development Host.

## M2 — Approval and evidence interface

- [x] CSP-protected Activity Bar Webview with typed, defensively validated messages.
- [x] Sanitized task state, approval card, evidence list, and native password-only API-key configuration command.
- [x] Native virtual-document diff preview for pending file writes.
- [x] Commands for approval and rejection of a pending action.
- [ ] Provider/model selection UI and live model discovery.
- [ ] Full terminal-output timeline, terminal approval UI, task start/cancel UI with active AbortController, and Extension Development Host acceptance recording.

## M2 — Provider routing policy

- [ ] Provider capability matching.
- [ ] Rate-limit classification (`429`, `Retry-After`).
- [ ] Backoff and cooldown.
- [ ] User-configurable provider priority.
- [ ] Safe fallback only before a non-idempotent tool action.
- [ ] Request and usage ledger.

## M3 — Continuity and memory

- [ ] Persistent task checkpoint schema and migrations.
- [ ] Context selection and token budgeting.
- [ ] Project Bible indexing.
- [ ] Recovery after interruption.

## M4 — Controlled execution

- [ ] Read-only workspace analysis.
- [ ] Proposed patch and diff review.
- [ ] Explicit approval before writes.
- [ ] Terminal command allowlist/confirmation.
- [ ] Git state checks and recovery checkpoints.

## Distribution readiness

- [x] Initial compliance, privacy, release-process, and distribution planning documents.
- [x] Validation-only GitHub Actions workflow and local VSIX packaging plan.
- [x] Final license selection and `LICENSE` file (`GPL-3.0-or-later`).
- [ ] Approved publisher/namespace, repository metadata, PNG icon, screenshots, and asset provenance.
- [ ] Public repository, registry publication, and website deployment authorization.