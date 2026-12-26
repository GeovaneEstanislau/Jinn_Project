# JINN-AH-RECOVERY-003 — Integração do Recovery Step ao AgentOrchestrator

**Projeto:** Jinn AI Agent Hub  
**Branch:** `wip/responsible-alpha-distribution`  
**Estado:** `IMPLEMENTED` / `VERIFIED` (compilação `tsc -p ./` + 11 testes unitários com `--pool=forks`)

## 1. Arquivos Modificados
- `extensions/jinn-ai-agent-hub/src/orchestrator/agentOrchestrator.ts`:
  - Importação de `buildRecoveryPrompt`, `parseAndValidateRecoveryDecision`, `RECOVERY_FAILURE_THRESHOLD` e `RECOVERY_MAX_OUTPUT_TOKENS` de `./recoveryStep`.
  - Novos campos `recoveryAttempted` e `recoveryInFlight`, reinicializados **apenas** em `startTask()` (preservados em `sendUserMessage` e failover).
  - Ponto exato de integração: ramo `fails === 2` de `replace_in_file` aciona `runRecoveryStep(filePath, preview.message, snippet)` quando `!this.recoveryAttempted && !this.recoveryInFlight`.
  - Execução controlada das ações:
    - `re_read`: invalida cache do arquivo e força releitura.
    - `rewrite_section`: valida resposta JSON com allowlist de campos e caminho autorizado.
    - `abort`: altera estado para `FAILED`, preserva histórico e registra `RECOVERY_ABORTED`.
    - Fallback determinístico caso o roteador não exponha `generate(...)`.
  - Eventos registrados em `currentTask.evidences`: `RECOVERY_TRIGGERED`, `RECOVERY_DECISION`, `RECOVERY_SUCCEEDED`, `RECOVERY_FAILED`, `RECOVERY_ABORTED`.

## 2. Restrições Respeitadas
- Nenhum commit, push, merge ou rebase realizado.
- Nenhuma licença, remote ou branch alterados.
- `Jinn-PRO` não modificado.
