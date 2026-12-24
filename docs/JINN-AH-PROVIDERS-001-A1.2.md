# JINN-AH-PROVIDERS-001-A1.2 — Correção dos Testes e Integração Definitiva do Roteamento Manual

**Projeto:** Jinn AI Agent Hub  
**Branch:** `wip/responsible-alpha-distribution`  
**HEAD:** `e591cd7753173c4b222c1ae1e053cc31f210bdb8`  
**Estado:** `VERIFIED` (22/22 testes nos 3 arquivos afetados; compile e bundle via `task-393`).

## 1. Correções Realizadas
- **`src/orchestrator/agentOrchestrator.ts`:**
  - Importado `RoutingMode` de `../router/routingMode`.
  - Adicionado `routingMode?: RoutingMode` em `OrchestratorTask` e `ActiveRun`.
  - Transmitido explicitamente `this.activeRun.routingMode ?? this.currentTask.routingMode ?? "automatic"` nas **duas** chamadas a `this.router.complete(...)`:
    - `continueRun()` (execução normal).
    - `runRecoveryStep()` (recuperação).
- **`tests/manualRoutingIntegration.test.ts`:**
  - Corrigido o construtor de `AgentRouter(registry, 0, undefined, quotaConfig)` e a assinatura do mock `AIProvider` (`complete(request, signal)`), sem alterar código de produção para acomodar mocks.
  - Expandido de 3 para **6 testes de integração** validando o `providerId` efetivamente acionado.

## 2. Resultados dos Testes
- `tests/manualRoutingIntegration.test.ts`: **6/6 passed**
- `tests/credentialManagerAndRouting.test.ts`: **5/5 passed**
- `tests/recoveryStep.test.ts`: **11/11 passed**
- **Total:** **22/22 passed** (`--pool=forks`).

## 3. Restrições Respeitadas
- `A2` não iniciada.
- Nenhum VSIX, commit, push, merge ou rebase realizado.
- `gguf/` e licenças preservados.
