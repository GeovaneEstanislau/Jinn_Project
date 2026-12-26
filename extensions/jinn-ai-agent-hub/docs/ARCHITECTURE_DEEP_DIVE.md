# Jinn AI Agent Hub — Architecture Deep Dive

This document details the internal architecture, security boundaries, and multi-turn orchestration design of the **Jinn AI Agent Hub (v0.1.0 Public Preview)**.

## 1. Overview & Core Philosophy

The Jinn AI Agent Hub is a deterministic, local-first software engineering agent operating inside VS Code. It bridges the gap between raw LLM intelligence and disciplined local execution by enforcing strict token management, surgical code modifications, and mandatory human approval for all side effects.

### Key Tenets:
- **Zero-Idle:** No background CPU or network consumption while idle. Activation is strictly on-demand (`onView` / `onCommand`), and UI updates pause when the webview is hidden.
- **Surgical Patching:** Eliminates full-file rewrites in favor of precise `SEARCH` -> `REPLACE` blocks (`replace_in_file`), minimizing output token consumption and eliminating unintended regressions.
- **Multi-Provider Resilience:** Native support for local Ollama, OpenAI-compatible endpoints, Anthropic Claude, and Google Gemini with automatic exponential backoff and ordered fallback upon rate limits (`429`) or quota exhaustion (`402`).

---

## 2. Orchestration & State Machine (`AgentOrchestrator`)

The orchestrator governs task lifecycles through an explicit state machine:
`IDLE` -> `INVESTIGATING` -> `PLANNING` -> `WAITING_FOR_APPROVAL` -> `COMPLETED` / `FAILED`.

### System Prompt Enforcement (`buildJinnSystemPrompt`):
Injected at the start of every session, the system prompt strictly instructs the model to:
1. Inspect target files with `read_file`, `search_text`, or `list_tree` before proposing modifications.
2. Use `replace_in_file` for existing files and reserve `write_file` strictly for brand-new files.
3. Avoid reading or leaking sensitive files (e.g. `.env`, private keys).
4. Follow a strict *Investigate -> Patch -> Verify -> Report* loop.

### Automatic Post-Approval Continuity:
Upon user approval (`resolveApproval(true)`), the orchestrator immediately executes the pending operation, injects the sanitized tool result into the canonical history, and automatically resumes the multi-turn loop until task completion (`COMPLETED`) or user cancellation.

---

## 3. Security, CSP, and Sanitization

### Strict Content Security Policy (CSP):
The webview initialization injects a cryptographic `nonce` via `<meta http-equiv="Content-Security-Policy">`, completely blocking unauthorized inline scripts and eliminating VS Code Extension Host warnings.

### Secret Isolation (`SecretStorage`):
API keys are stored exclusively in VS Code’s encrypted `SecretStorage` and never exposed in webview DOMs or log outputs.

### HTTP Error Sanitization (`providerErrorDetail.ts`):
When upstream APIs return `401`, `402`, `404`, or `429`, the error handler extracts short diagnostic messages (truncated to ~180 characters) while stripping sensitive query parameters (`key=`, `token=`), authorization headers (`Bearer`, `x-api-key`), and API key patterns (`AIza...`).

---

## 4. Testing & Verification

The extension is backed by 21 automated tests implemented via Vitest covering:
- Exact and unique block matching for `replace_in_file`.
- Rejection of ambiguous or non-existent `SEARCH` blocks.
- Automatic retry and fallback on `429` / `402` responses.
- Zero-idle initialization behavior.
