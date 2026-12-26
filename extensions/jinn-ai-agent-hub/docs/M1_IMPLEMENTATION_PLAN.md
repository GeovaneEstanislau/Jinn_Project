# M1 Technical Implementation Plan — Developer Agent Foundation

**Project:** Jinn AI Agent Hub  
**Milestone:** M1 — Developer Agent Foundation (Bloco 1)  
**Target Directory:** `D:\Projetos\Jinn\extensions\jinn-ai-agent-hub`  

---

## 1. Architecture & Design Principles

1. **Agent-Centric Programming:** Jinn is an AI-assisted programming environment, not a generic chatbot. It investigates codebases, plans changes, edits files with diffs, and validates via terminal execution and tests.
2. **Local-First & Secure:** No mandatory central servers. Credentials stored securely in VS Code `SecretStorage`.
3. **Canonical State & Provider Continuity (M1.5):** Provider-specific message formats and tool call IDs are strictly encapsulated inside adapter layers. The orchestrator maintains a canonical state representation (`CanonicalTaskState`, normalized messages, tool call history, applied diffs) enabling seamless provider switching without execution duplication.

---

## 2. Module Breakdown

### M1.1 — Universal Provider Adapter
- **Contracts:** `AIProvider`, `AgentRequest`, `AgentResponse`, `ProviderModel`, `ProviderHealth`.
- **Implementations:** `OpenAIAdapter` (live API integration) and `MockAdapter` (deterministic stubs for testing & continuity).
- **Features:** Authentication via `SecretStorage`, rate-limit handling (`retryAfterMs`), timeouts, `AbortSignal`, streaming, and tool call normalization.

### M1.2 — Developer Agent Orchestrator
- **State Machine:** `IDLE`, `PLANNING`, `INVESTIGATING`, `EXECUTING`, `WAITING_FOR_APPROVAL`, `VALIDATING`, `COMPLETED`, `BLOCKED`, `FAILED`.
- **Reasoning Loop:** Context assembly -> Provider invocation -> Tool call extraction -> Human approval check -> Execution -> Evidence validation.

### M1.3 — Workspace Intelligence
- File reading, directory tree inspection, text search, and safe file editing with pre-action diff generation and user confirmation. Exclusion of sensitive files (`.env`, secrets).

### M1.4 — Controlled Tool Execution
- Controlled terminal execution (`npm run compile`, `npm test`) with risk classification, user approval workflow, stdout/stderr capture, and exit code validation.

### M1.5 — Provider Continuity & Canonical State
- Canonical task state management (`CanonicalTaskState`) tracking pending, in-progress, and completed operations across provider switches. Reconciles state to prevent duplicate tool execution.

### M1.6 — Integrated Validation
- Self-targeting validation flow where the agent analyzes the extension repository itself, proposes improvements, executes tests, and presents evidence.

