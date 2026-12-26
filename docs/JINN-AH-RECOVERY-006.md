# JINN-AH-RECOVERY-006 — Consolidação de re_read, Cache e Snapshot

**Projeto:** Jinn AI Agent Hub  
**Branch:** `wip/responsible-alpha-distribution`  
**Estado:** `IMPLEMENTED` / `VERIFIED` (compilação `tsc -p ./` e 11 testes unitários em `tests/recoveryStep.test.ts --pool=forks`).

## 1. Correções Aplicadas em `src/orchestrator/agentOrchestrator.ts`
- **`re_read` no histórico do modelo:** além de atualizar `readCache`, o conteúdo lido (limitado a 4000 chars) agora é inserido em `this.currentTask.messages` como mensagem de contexto `[RECOVERY re_read: <filePath>]`.
- **Chaves de cache consistentes:** `re_read` invalida e atualiza tanto `filePath` quanto `${normalizedPath}::`.
- **Snapshot:** adicionado `recoveryAttempted?: boolean` em `OrchestratorTask` e persistido quando `runRecoveryStep` é acionado.

## 2. Restrições Respeitadas
- Nenhum commit, push, merge ou rebase realizado.
- Nenhuma licença, remote ou branch alterados.
