# JINN-AH-PROVIDERS-001-A1.3 — Auditoria do Ciclo de Vida da Seleção de Provedores

**Projeto:** Jinn AI Agent Hub  
**Branch:** `wip/responsible-alpha-distribution`  
**HEAD:** `e591cd7753173c4b222c1ae1e053cc31f210bdb8`  
**Estado:** `VERIFIED` (todos os 3 pontos de criação de `ActiveRun` corrigidos; 22/22 testes, compile e bundle aprovados).

## 1. Pontos de Criação de `ActiveRun` Encontrados e Corrigidos
Em `src/orchestrator/agentOrchestrator.ts`, os 3 pontos que construíam `this.activeRun` **não** copiavam `routingMode`:
1. **`startTask()` (linha 219):** agora aceita `routingMode?: RoutingMode` e grava tanto em `this.activeRun.routingMode` quanto em `this.currentTask.routingMode`.
2. **`sendUserMessage()` (linha 260):** agora aceita `routingMode?: RoutingMode`, repassa para `startTask()` ao criar nova tarefa e preserva `routingMode ?? this.activeRun?.routingMode ?? this.currentTask.routingMode` em follow-ups.
3. **`restoreTaskSnapshot()` (linha 332):** agora restaura `routingMode: snapshot.routingMode` em `this.activeRun`.

## 2. Lacunas Remanescentes Documentadas
- A ligação do seletor UI (`hubViewProvider.ts`) passando explicitamente `routingMode: "manual"` / `"automatic"` para `startTask`/`sendUserMessage` fica para a etapa de integração da interface junto com `A2`.

## 3. Restrições Respeitadas
- `A2` não iniciada.
- Nenhum VSIX, commit, push, merge ou rebase realizado.
- `gguf/` e licenças preservados.
