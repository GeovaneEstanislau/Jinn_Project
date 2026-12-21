# JINN-EXECUTION-CONTROL-001 — Fase 0: Investigação da Causa Raiz

**Projeto:** Jinn AI Agent Hub (`extensions/jinn-ai-agent-hub`)  
**Status:** FASE 0 CONCLUÍDA (Auditoria Documental)  
**Data:** 2026-12-18

---

## 1. Resumo da Causa Raiz Identificada

O ciclo inspecionado (`AgentOrchestrator → AgentRouter → Provider → Tool Calls → Tool Execution → Tool Results → Conversation History → Next Model Turn`) revelou três pontos estruturais que explicavam os loops improdutivos originais:

1. **Deduplicação opaca antes do `ReadCache`:** `ContinuityManager.registerOperation` usa `idempotencyKey = sha256(taskId:name:JSON.stringify(args))`. Quando o modelo repetia uma leitura, `registerOperation` retornava a operação com `status === "COMPLETED"` e o orquestrador respondia apenas `"Skipped duplicate operation"` sem devolver o conteúdo, levando o modelo a repetir a chamada até esgotar `maxTurns`.
2. **Falhas de `replace_in_file` sem diagnóstico nem normalização CRLF:** `WorkspaceService.prepareReplaceInFile` fazia `indexOf` literal; em arquivos Windows (`\r\n`) com anchors LF (`\n`), falhava com `"SEARCH block was not found"` sem informar linhas próximas ou causa provável.
3. **Ausência de controle de progresso global:** O controle dependia apenas de `maxTurns` e `duplicateOpStreak` consecutivo, sem detectar estagnação por buscas vazias (`emptySearchCount`) ou repetições alternadas (`totalDuplicateOps`).

*(Nota: Mitigações parciais para os três pontos já foram aplicadas em `agentOrchestrator.ts` e `workspaceService.ts` e cobertas por 54 testes em 17 suítes Vitest.)*

---

## 2. Respostas Documentais às 12 Perguntas da Fase 0

1. **A ferramenta devolve seu resultado completo ao modelo?**  
   Sim, em `AgentOrchestrator.executeOperation` e no caminho de `read_file` com `ReadCache`, o resultado (`output`) é inserido em `this.currentTask.messages` com `role: "tool"`. Em `list_tree`, a saída é limitada a 120 entradas com `{ entries, truncated }`.
2. **O resultado é persistido no histórico?**  
   Sim, em `this.currentTask.messages` (memória da tarefa) e em `ContinuityManager.updateOperation` (`operation.result`), que persiste o checkpoint JSON quando `storageDirectory` está configurado.
3. **A resposta da ferramenta mantém a identificação correta da chamada?**  
   Sim, `toolCallId: operation.toolCallId` (ou `call.id`) é preservado em `AgentMessage`.
4. **O histórico contém mensagens correspondentes às chamadas de ferramentas?**  
   Sim, `continueRun()` adiciona a mensagem `assistant` com `toolCalls` antes de iterar e adicionar as mensagens `tool` correspondentes.
5. **O modelo recebe os erros de forma estruturada?**  
   Parcialmente: `read_file` com alvo ambíguo/inexistente retorna JSON `{ error, requestedPath, candidates }`; `prepareReplaceInFile` agora retorna causa provável e linhas próximas (`L<num>: ...`); outros erros ainda retornam strings simples.
6. **Uma operação duplicada retorna resultado anterior ou apenas uma mensagem de bloqueio?**  
   Para `read_file` com hash SHA-256 inalterado, retorna `{ fromCache: true, path, hash, content }`. Para `list_tree` e `search_text` repetidos, retorna resumo compacto `{ fromCache: true, operation, summary }`. Para outras operações `COMPLETED` no `ContinuityManager`, retorna mensagem de bloqueio/aviso.
7. **O conteúdo de uma leitura permanece acessível?**  
   Sim, no `this.readCache` (em memória da tarefa) e nas mensagens `role: "tool"` de `this.currentTask.messages`.
8. **O cache é invalidado quando o arquivo muda?**  
   Sim: `read_file` recalcula o SHA-256 do conteúdo atual e só usa o cache se `cached.hash === hash`; além disso, a 1ª falha de `replace_in_file` invalida `readCache` para aquele caminho.
9. **O modelo recebe informação de que uma etapa já foi concluída?**  
   Sim, via `tool_result` de `readCache`/`listSearchCache` e via `[AGENT HANDOFF]` quando ocorre troca de provedor.
10. **Existe controle de progresso além do limite de tentativas?**  
    Parcialmente: há `totalDuplicateOps >= 5`, `emptySearchCount >= 4` (sem `hasAppliedWrite`) e `replaceFailureByPath`, mas ainda não há um `ProgressGuard` formal com snapshots de estado do workspace.
11. **Como operações parcialmente concluídas são tratadas?**  
    Em `ContinuityManager.reconcileAndTransfer`, operações `IN_PROGRESS` são marcadas como `UNKNOWN` durante reconciliação.
12. **Há diferenças entre o comportamento dos diversos provedores?**  
    Sim: `GeminiAdapter` envia `functionResponse` usando `message.toolCallId ?? "tool"`, enquanto `OpenAIAdapter` usa o formato `tool_call_id` padrão da API OpenAI.
