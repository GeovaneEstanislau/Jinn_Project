# JINN-AH-PROVIDERS-001-A1 — Integração de RoutingMode no AgentRouter

**Projeto:** Jinn AI Agent Hub  
**Branch:** `wip/responsible-alpha-distribution`  
**HEAD:** `e591cd7753173c4b222c1ae1e053cc31f210bdb8`  
**Estado:** `IMPLEMENTED` / `VERIFIED` (compilação `tsc`, bundle `esbuild` e testes unitários `--pool=forks`).

## 1. Alteração em `src/router/agentRouter.ts`
- `AgentRouter.complete(...)` agora aceita o parâmetro opcional `routingMode: RoutingMode = "automatic"` (retrocompatível com todos os chamadores existentes).
- Quando `routingMode === "manual"`:
  - `effectiveFallbacks = []`
  - `mergedFallbacks = [providerId]`
  - Nenhum fallback silencioso para `gemini` (ou qualquer outro provedor de `fallbackOrder` / `fallbackProviderIds`) é permitido.

## 2. Restrições Respeitadas
- Nenhum novo provedor implementado.
- `CredentialManager` não alterado.
- Nenhum VSIX, commit ou push realizado.
