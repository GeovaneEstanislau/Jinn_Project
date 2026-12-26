# JINN-SUPERVISOR-LOCAL-007
## Fase 7 — Integracao deterministica no handoff

## Arquivos
- `src/orchestrator/agentOrchestrator.ts`: integra `LocalSupervisor` sem alterar `AgentRouter`, `IntelligentRouter` ou `localOnly`.
- `src/orchestrator/localSupervisor.ts`: remove explicacoes vazias/whitespace e exige opt-in de explicacao do modelo.
- `tests/localSupervisorPhase7.test.ts`: cobertura de integracao deterministica.
- `tests/maxOutputTokensAndEditorTracker.test.ts`: corrigida a importacao de `vi`.

## Comportamento
`AgentOrchestrator.evaluateSupervisorHandoff()` usa o checkpoint atual e `ContextEngine` para construir o briefing. A lista de entregaveis e passada apenas quando existe no checkpoint. A decisao deterministica fica em `OrchestratorTask.supervisorResult.decision`; explicacoes do modelo ficam somente em `modelExplanation`, com `source: "MODEL"` e `verified: false`.

O modelo permanece desligado por padrao. Falha ou ausencia do Ollama nao impede a decisao. Resposta vazia ou whitespace nao gera `modelExplanation`. Nenhuma explicacao de modelo altera `action` ou estado canonico.

## Fase 8 — Lifecycle e FIX-005
`evaluateSupervisorHandoff()` e invocado somente sob demanda/explicitamente. Ele nao e chamado dentro de `continueRun()` ou `completeTask()`, portanto nao altera automaticamente o estado canonico nem a conclusao da tarefa.

`FIX-005` esta coberto no `LlamaCppAdapter`: `GET /health` controla prontidao; porta ocupada e rejeitada; chamadas concorrentes compartilham `start()`; `stop()` aguarda saida com fallback controlado de kill.
