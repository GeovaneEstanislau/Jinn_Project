# JINN-SUPERVISOR-AUDIT-001
## Auditoria Arquitetural Read-Only — `jinn-ai-agent-hub`

**Status:** COMPLETED (Somente leitura — nenhuma alteração em código ou dependências)  
**Referência:** `docs/JINN-SUPERVISOR-ARCH-001.md` e `docs/JINN-CONTINUITY-ARCH-001.md`  
**Alvo:** `D:\Projetos\Jinn\extensions\jinn-ai-agent-hub`  
**Licença:** `GPL-3.0-or-later`  
**Versão:** `0.1.0` (`package.json`)

---

## A. Estado Atual

### A.1. Git
- **Branch:** `wip/responsible-alpha-distribution` (commit `d042e8d`)
- **Arquivos staged na raiz:** 0 no momento da leitura (`git diff --cached --name-status` vazio).
- **Modificados (unstaged) em `extensions/jinn-ai-agent-hub/` (9):**
  - `src/extension.ts`
  - `src/orchestrator/agentOrchestrator.ts`
  - `src/router/agentRouter.ts`
  - `src/tools/toolTypes.ts`
  - `src/ui/hubViewProvider.ts`
  - `src/workspace/workspaceService.ts`
  - `tests/duplicateLoop.test.ts`
  - `tests/maxOutputTokensAndEditorTracker.test.ts`
  - `tests/resilience503AndDuplicateRead.test.ts`
- **Untracked em `extensions/jinn-ai-agent-hub/`:** `src/orchestrator/auditEvents.ts`, `src/orchestrator/taskLedger.ts`, `src/providers/catalog.ts`, `src/providers/opencodeAdapter.ts`, `src/providers/vscodeLmAdapter.ts`, `src/router/agentProfiles.ts` e ~20 arquivos de teste.

### A.2. Estrutura e Módulos Existentes (`src/` — 33 arquivos)
- **Orquestração:** `agentOrchestrator.ts` (41,8 KB), `auditEvents.ts` (1,5 KB), `systemPrompt.ts` (2,3 KB), `taskLedger.ts` (4,0 KB).
- **Roteamento e continuidade:** `agentRouter.ts` (10,9 KB), `continuityManager.ts` (3,9 KB), `intelligentRouter.ts` (5,6 KB), `agentProfiles.ts` (1,9 KB).
- **Provedores:** `anthropicAdapter.ts`, `geminiAdapter.ts`, `openaiAdapter.ts`, `ollamaAdapter.ts`, `opencodeAdapter.ts`, `vscodeLmAdapter.ts`, `mockAdapter.ts`, `catalog.ts`, `providerRegistry.ts`, `providerErrorDetail.ts`, `providerTypes.ts`.
- **Workspace / ferramentas / UI:** `workspaceService.ts` (24,1 KB), `terminalExecutor.ts`, `toolTypes.ts`, `hubViewProvider.ts`, `uiProtocol.ts`, `diffContentProvider.ts`, `projectBibleService.ts`, `memoryStore.ts`, `core/{logger,result,risk}.ts`.
- **Duplicação detectada:** existem dois arquivos `editorTracker.ts`: `src/extension/editorTracker.ts` (1,7 KB) e `src/workspace/editorTracker.ts` (3,8 KB).

### A.3. Testes e Build
- **Framework:** `vitest` (`^2.1.8`), `typescript` (`^5.7.2`), `esbuild` (`^0.24.0`), `@vscode/vsce` (`^4.1.1`).
- **Suíte:** 33 arquivos `*.test.ts` + 4 fixtures de trace (`tests/fixtures/traces/01..04*.json`).
- **Zero dependências de runtime (`dependencies`):** tudo está em `devDependencies`; o bundle é gerado por `esbuild.js`.

---

## B. Matriz de Implementação (vs. `JINN-SUPERVISOR-ARCH-001`)

| Componente previsto | Status | Evidência real |
|---|---|---|
| `Jinn State Engine` (checkpoint versionado + atômico) | **PARTIAL** | `ContinuityManager` salva JSON com `fs.writeFile` direto (não atômico), sem `schema_version`, sem `git_state`, sem entregáveis ponderados. |
| `Event Journal` (*write-ahead*, durável) | **PARTIAL** | `auditEvents.ts` define `AuditEvent` e sanitização (`sanitizeAuditMeta`), mas não há gravação *append-only* persistente nem reconciliação `PREPARED` → `COMPLETED` em disco. |
| `Development Timeline` (mtime + size + SHA-256) | **MISSING** | `TaskLedger` guarda apenas `hash.slice(0, 8)` em memória para leituras, sem timeline persistente nem detector de alteração externa. |
| `Context Engine` (orçamento + compactação determinística) | **PARTIAL** | `TaskLedger.render()`, `estimateMessageTokens()` e `pruneHistorySafe()` já existem, mas não são persistidos nem integram índice arquitetural. |
| `Knowledge Base` | **PARTIAL** | `projectBibleService.ts` e `memoryStore.ts` existem como base mínima. |
| `Local Inference Runtime` (`ILocalInference` + `llama.cpp`) | **MISSING** | Existe apenas `ollamaAdapter.ts` (849 B) para Ollama externo. |
| `Local Supervisor` (SmolLM + JSON estrito + `UNCERTAIN`) | **MISSING** | Não implementado. |
| `Execution Gateway` (pré/pós-validação contra contrato) | **PARTIAL** | `risk.ts`, comandos `approvePendingAction`/`rejectPendingAction` e sanitização existem, sem validação formal contra `RequirementContract`. |
| `Evaluation` (`JINN-SUPERVISOR-EVAL-001`) | **MISSING** | Sem runner de 500 cenários ou avaliador semântico. |

---

## C. Matriz de Reaproveitamento

| Módulo existente | Decisão | Ação recomendada |
|---|---|---|
| `src/router/continuityManager.ts` | **ESTENDER** | Evoluir para gravação atômica (`.tmp` + `rename`), `schema_version`, `git_state` e entregáveis. |
| `src/orchestrator/taskLedger.ts` | **ESTENDER** | Tornar persistível e integrar como base do `ContextEngine` + `DeterministicCompactor`. |
| `src/orchestrator/auditEvents.ts` | **ESTENDER** | Reutilizar `sanitizeAuditMeta` / `sanitizePath` como camada de sanitização do `EventJournal`. |
| `src/orchestrator/agentOrchestrator.ts` | **ESTENDER** | Plugar eventos *write-ahead* e checkpoints nos hooks de `tool_call` e erro/cota. |
| `src/router/agentRouter.ts` & `intelligentRouter.ts` | **REUTILIZAR** | Manter como roteador de provedores; alimentar com briefing compacto no handoff. |
| `src/projectBible/projectBibleService.ts` | **ESTENDER** | Servir de semente para `ProjectKnowledgeBase`. |
| `src/providers/*` | **REUTILIZAR** | Preservar todos os adaptadores existentes (incluindo `ollamaAdapter.ts` como opcional). |
| `src/extension/editorTracker.ts` vs `src/workspace/editorTracker.ts` | **CONSOLIDAR** | Verificar qual está em uso ativo e remover duplicação apenas em fase específica aprovada. |

---

## D. Análise de Riscos

1. **Persistência não atômica:** `ContinuityManager.persist()` usa `fs.writeFile` direto; um crash no meio da escrita pode corromper o checkpoint.
2. **Sem detecção de alteração externa:** `ContinuityManager` não armazena `mtime`, `size_bytes` nem `sha256` completo dos arquivos modificados.
3. **Progresso não verificável:** não há `RequirementContract` nem pesos de entregáveis para impedir declaração prematura de conclusão.
4. **Risco de duplicação:** criar um novo `StateEngine` em paralelo ao `ContinuityManager` ou um novo `ContextEngine` em paralelo ao `TaskLedger` duplicaria lógica já testada.
5. **Segredos em logs/checkpoints:** `auditEvents.ts` já sanitiza chaves conhecidas, mas a sanitização precisa ser aplicada obrigatoriamente antes de gravar qualquer evento no `EventJournal`.
6. **Memória em máquina de 8 GB RAM:** não carregar `SmolLM3-3B` como padrão; manter `ON_DEMAND` ou `ADAPTIVE` ao avaliar `llama.cpp`.

---

## E. Plano Executivo Revisado (Ordem Exata)

1. **Fase 2 (P0 — State Engine):** estender `continuityManager.ts` com escrita atômica (`.tmp` + `rename`), `schema_version: "1.0.0"`, `git_state`, `modified_files` (`mtime`, `size_bytes`, `sha256`) e `deliverables`.
2. **Fase 3 (P0 — Event Journal + Timeline):** adicionar módulo de journal *append-only* JSONL reutilizando `sanitizeAuditMeta` de `auditEvents.ts`, com protocolo `TOOL_CALL_PREPARED` → `TOOL_CALL_COMPLETED` e reconciliação de pendentes.
3. **Fase 4 (P1 — Context Engine):** evoluir `taskLedger.ts` (`pruneHistorySafe` + `render`) para gerar o briefing compacto determinístico de handoff a partir do checkpoint + journal.
4. **Fase 5 (P1 — Local Inference Runtime):** criar `ILocalInference` + `LlamaCppAdapter` (processo local `127.0.0.1`, GGUF sob demanda, políticas `PINNED`/`ADAPTIVE`/`ON_DEMAND`).
5. **Fase 6 (P1 — Local Supervisor):** implementar schema JSON estrito + `UNCERTAIN` + `ComplianceChecker` + `RecoveryPlanner`.
6. **Fase 7 (P2 — Execution Gateway):** conectar validação pré/pós-execução ao `RequirementContract`.
7. **Fase 8 & 9:** suíte E2E de resiliência (429, crash, alteração externa, troca de provedor) e empacotamento VSIX.

---

## F. Plano Experimental de Benchmark de Inferência (Não executado nesta fase)

Comparação futura (sem download de modelos nesta auditoria) via `llama.cpp` com quantização Q4:
- **Candidatos:** `SmolLM2-360M-Instruct`, `SmolLM2-1.7B-Instruct`, `SmolLM3-3B` (referência PT).
- **Métricas obrigatórias:** RSS em idle e pico (MB), tempo de carga (ms), tokens/s em CPU, aderência ao schema JSON estrito (%), taxa de `UNCERTAIN` correta, detecção de violações em cenários em português.
- **Critério:** nenhum modelo é aprovado como padrão antes de medir RSS real e acerto em um subconjunto de teste congelado.

---

**Encerramento da Fase 1:** auditoria read-only concluída. Aguardando aprovação explícita para iniciar a Fase 2.
