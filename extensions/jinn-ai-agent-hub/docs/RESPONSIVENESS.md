# Arquitetura de Responsividade — Jinn AI Agent Hub

**Subsistema:** `extensions/jinn-ai-agent-hub`  

---

## 1. Princípios Aplicados na Extensão

- **Reconhecimento Imediato:** Comandos de abertura, inicialização de projeto e início de tarefas respondem instantaneamente na interface Webview e Extension Host.
- **Execução Progressiva:** Atualizações de estado por turno, tempo decorrido e checkpointing assíncrono via `ContinuityManager`. Streaming token a token na Webview está planejado para uma próxima rodada.
- **Timeout Configurável:** `jinnAgentHub.requestTimeoutMs` (padrão 60s) evita espera indefinida e exibe erro retentável sem acionar fallback indevido em caso de cancelamento manual.
- **Cancelamento Assíncrono:** Botão Stop aciona `AbortController` cancelando chamadas de rede e backoffs de retry em andamento.
- **Transparência de Estado:** Estados claros (`PLANNING`, `INVESTIGATING`, `EXECUTING`, `WAITING_FOR_APPROVAL`, `COMPLETED`, `CANCELLED`, `FAILED`) sem percentuais fictícios.
