# JINN-AH-RECOVERY-008 — Router Resilience & Continuity Fixes

**Projeto:** Jinn AI Agent Hub  
**Branch:** `wip/responsible-alpha-distribution`  
**Estado:** `IMPLEMENTED` / `VERIFIED` (compilação `tsc -p ./` + 11 testes unitários em `tests/recoveryStep.test.ts --pool=forks`).

## 1. Correções em `src/router/agentRouter.ts`
- **Failover HTTP 503:** removido o `throw this.formatFinalError(error)` prematuro após esgotar tentativas do provedor, permitindo que o roteador faça `break` e tente o próximo provedor elegível.
- **Cancelamento antes de `checkHealth()`:** adicionado `if (signal?.aborted) throw createAbortError(signal);` antes de verificar saúde de cada provedor.
- **Evidência de quota configurável:** substituído `remaining <= 10%` fixo por `remaining <= ${thresholdPercent}%` nas duas mensagens de `quota_switch`.

## 2. Correção em `src/orchestrator/agentOrchestrator.ts`
- **`executeOperation()`:** `this.continuity.updateOperation(...)` agora registra `"FAILED"` (e não mais `"COMPLETED"`) quando a saída indica `blocked` ou `missing approved`.

## 3. Restrições Respeitadas
- Nenhum commit, push, merge ou rebase realizado.
- Nenhuma licença, remote ou branch alterados.
