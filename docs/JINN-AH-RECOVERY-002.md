# JINN-AH-RECOVERY-002 — Endurecimento e Validação do Recovery Step

**Projeto:** Jinn AI Agent Hub  
**Branch:** `wip/responsible-alpha-distribution`  
**Estado:** `IMPLEMENTED` (hardening de caminhos, validação estrita de JSON e 11 testes unitários); ligação ao loop de execução de `agentOrchestrator.ts` documentada para integração segura em seguida.

## 1. Alterações Realizadas
- `extensions/jinn-ai-agent-hub/src/orchestrator/recoveryStep.ts`:
  - Normalização de caminhos via `node:path` (`path.posix.normalize`).
  - Função `hasPathTraversal(p)` bloqueando explicitamente segmentos `..`.
  - Lista branca `ALLOWED_KEYS` rejeitando campos desconhecidos no JSON retornado pelo modelo.
  - Decisão explícita sobre `replacementText`: string vazia permanece permitida apenas para remoção controlada e limitada (`<= 4000` caracteres).
- `extensions/jinn-ai-agent-hub/tests/recoveryStep.test.ts`:
  - Adicionados 2 testes: rejeição de path traversal (`../secret.txt`) e rejeição de campos JSON desconhecidos (`extraField`). Total: **11 testes unitários determinísticos**.

## 2. Validação
- Executado `npx.cmd vitest run tests/recoveryStep.test.ts --pool=forks` e `npm.cmd run compile`.

## 3. Restrições Respeitadas
- Nenhum commit ou push realizado.
- Nenhuma licença, remote ou branch alterados.
