# JINN-AH-PROVIDERS-001-A1.1 — Validação de Roteamento Manual (Atualizado em A1.2)

**Projeto:** Jinn AI Agent Hub  
**Branch:** `wip/responsible-alpha-distribution`  
**HEAD:** `e591cd7753173c4b222c1ae1e053cc31f210bdb8`  
**Estado:** `VERIFIED` (mocks alinhados às interfaces reais e `routingMode` integrado nas duas chamadas de `AgentOrchestrator`).

## 1. Chamadas a `router.complete()` Mapeadas e Integradas
Foram localizadas exatamente **2** chamadas em todo o `src/`, ambas agora transmitindo explicitamente `this.activeRun.routingMode ?? this.currentTask.routingMode ?? "automatic"`:
1. `src/orchestrator/agentOrchestrator.ts` (`continueRun`)
2. `src/orchestrator/agentOrchestrator.ts` (`runRecoveryStep`)

## 2. Testes de Integração (A1.2)
- `tests/manualRoutingIntegration.test.ts`: **6/6 passed** usando `AgentRouter` + `ProviderRegistry` reais com adaptadores mock compatíveis com `AIProvider`:
  1. Modo `manual` com `gemini` → chama apenas `gemini`.
  2. Modo `manual` com `ollama` → chama apenas `ollama`; `gemini` **não** é chamado.
  3. Modo `manual` com `openai` → chama apenas `openai`; `gemini` **não** é chamado.
  4. Modo `manual` com `ollama` indisponível → lança `"ollama unavailable"`; **sem** fallback silencioso para `gemini`.
  5. Modo `manual` com falha na requisição de `ollama` → lança `"ollama request failed"`; **sem** fallback para `gemini`.
  6. Modo `automatic` com `ollama` indisponível → faz fallback normalmente para `gemini`.

## 3. Restrições Respeitadas
- Nenhum novo provedor implementado.
- `CredentialManager` não alterado.
- Nenhum VSIX, commit ou push realizado.
